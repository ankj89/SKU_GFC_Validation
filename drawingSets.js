/* Multi-document drawing sets, room mapping, annotation persistence and PDF export.
   v13 extension. Existing GFC queue/BOQ validation remains the source of truth. */
(() => {
  "use strict";
  const DB_NAME = "gfc-validation-drawing-store-v1";
  const DB_VERSION = 1;
  let dbPromise;
  let drawingDocs = [];
  let drawingMappings = {};
  let activeMappingDocId = "";
  let activeGfcDocId = "";
  let activeModularDocId = "";
  let activeGfcPage = 1;
  let activeModularPage = 1;
  let annotationRecords = {};
  let activeAnnotationTarget = "GFC";
  let activeAnnotationCanvas = null;
  let activeAnnotationDocId = "";
  let activeAnnotationPage = 1;
  let drawState = null;
  let undoStack = [];

  const $ = id => document.getElementById(id);
  const projectKey = () => ($("gfcIdInput")?.value || "unsaved-project").trim() || "unsaved-project";
  const mappingKey = () => `gfc-drawing-set-map::${projectKey()}`;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("documents")) db.createObjectStore("documents", { keyPath: "id" });
        if (!db.objectStoreNames.contains("annotations")) db.createObjectStore("annotations", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }
  async function storeRecord(store, record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  async function getAllRecords(store) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store, "readonly").objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
  async function deleteRecords(store, predicate) {
    const db=await openDB();
    const records=await getAllRecords(store);
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,"readwrite");
      const os=tx.objectStore(store);
      records.filter(predicate).forEach(r=>os.delete(r.key || r.id));
      tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error);
    });
  }
  async function buildPageIndex(doc) {
    if(doc.pageIndex?.length===doc.pageCount && doc.pageIndex.every(p=>Array.isArray(p.items))) return doc;
    const pdf=await pdfjsLib.getDocument({data:new Uint8Array(doc.bytes.slice(0))}).promise;
    const pageIndex=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n);
      const content=await page.getTextContent();
      const items=(content.items||[]).map(x=>({str:x.str||"",transform:Array.isArray(x.transform)?x.transform.slice():[],width:Number(x.width)||0,height:Number(x.height)||0}));
      let text=items.map(x=>x.str).join(" ");
      if(!extractVisibleGfcRooms(text).length){
        try { const ocr=await ocrPdfPage(page); if(ocr)text += "\n"+ocr; } catch(error){ console.warn("Optional drawing OCR unavailable",error); }
      }
      pageIndex.push({page:n,text,items});
    }
    doc.pageIndex=pageIndex;
    await storeRecord("documents",doc);
    return doc;
  }
  async function ocrPdfPage(page) {
    if(!window.Tesseract?.recognize) return "";
    const viewport=page.getViewport({scale:2.2}), canvas=document.createElement("canvas");
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
    const result=await window.Tesseract.recognize(canvas,"eng",{logger:()=>{}});
    return result?.data?.text||"";
  }
  const metadataOverrideKey = (docId,pageNo) => `${docId}::${Number(pageNo)}`;
  function getPageMetadataOverrides() {
    try { return JSON.parse(localStorage.getItem(`gfc-page-metadata-overrides::${projectKey()}`) || "{}"); }
    catch (_) { return {}; }
  }
  function savePageMetadataOverride(docId,pageNo,field,value) {
    const overrides=getPageMetadataOverrides(), key=metadataOverrideKey(docId,pageNo);
    if(!overrides[key]) overrides[key]={};
    overrides[key][field]=String(value||"").trim();
    localStorage.setItem(`gfc-page-metadata-overrides::${projectKey()}`,JSON.stringify(overrides));
  }
  function extractVisibleGfcRooms(text) {
    const source=String(text||"").replace(/[\u00a0\t]+/g," ").replace(/\s+/g," ").trim();
    const upper=source.toUpperCase();
    const found=[];
    const add=value=>{
      const clean=String(value||"").replace(/\s+/g," ").replace(/^[\s:;,.-]+|[\s:;,.-]+$/g,"").trim();
      if(!clean || clean.length<2 || clean.length>48) return;
      const key=normalize(clean).replace(/\b0+(\d+)\b/g,"$1");
      if(!found.some(x=>normalize(x).replace(/\b0+(\d+)\b/g,"$1")===key)) found.push(clean);
    };
    // Capture explicit room fields, including non-standard title-block formats.
    const labelRe=/\b(?:ROOM\s*NAME|ROOM)\s*[:：]\s*([^|;]{2,55}?)(?=\s+(?:CATEGORY|TRADE|DISCIPLINE|DRAWING\s*(?:TITLE|NAME|NO)|DATE|SCALE|SKU|DESCRIPTION)\s*[:：-]|[|;]|$)/gi;
    for(const m of source.matchAll(labelRe)) add(m[1]);

    // Prefer the longest composite labels first. A combined label is one room,
    // not separate Living and Dining rooms.
    const composites=[
      ["Living & Dining",/\bLIVING\s*(?:&|AND|\+)\s*DINING\b/gi],
      ["Living / Dining",/\bLIVING\s*[/]\s*DINING\b/gi],
      ["Kitchen & Dining",/\bKITCHEN\s*(?:&|AND)\s*DINING\b/gi],
      ["Bed Room & Study",/\bBED\s*ROOM\s*(?:&|AND)\s*STUDY\b/gi]
    ];
    const compositeFound=new Set();
    for(const [name,pattern] of composites){if(pattern.test(source)){add(name);compositeFound.add(name);}}

    // Numbered/typed spaces. Preserve the drawing's own numbered room labels.
    for(const m of upper.matchAll(/\bROOM\s*[-–:#]?\s*0*(\d{1,2})\b/g)) add(`ROOM-${Number(m[1])}`);
    for(const m of upper.matchAll(/\b(?:TOILET|BATHROOM|BATH|POWDER\s*ROOM)\s*[-–:#]?\s*0*(\d{1,2})\b/g)) add(m[0].replace(/\s+/g,"-").replace(/--+/g,"-").replace(/-0+(\d+)/,"-$1"));

    const aliases=[
      ["Master Bedroom",/\bMASTER\s*BED(?:\s*ROOM)?\b/g],
      ["Guest Bedroom",/\bGUEST\s*BED(?:\s*ROOM)?\b/g],
      ["Bedroom-1",/\b(?:BEDROOM|BED\s*ROOM|BED|BR)\s*0?1\b/g],
      ["Bedroom-2",/\b(?:BEDROOM|BED\s*ROOM|BED|BR)\s*0?2\b/g],
      ["Bedroom-3",/\b(?:BEDROOM|BED\s*ROOM|BED|BR)\s*0?3\b/g],
      ["Living",/\bLIVING(?:\s+ROOM)?\b/g], ["Dining",/\bDINING(?:\s+ROOM)?\b/g],
      ["Kitchen",/\bKITCHEN\b/g], ["Common Bath",/\bCOMMON\s*BATH(?:ROOM)?\b/g],
      ["Guest Toilet",/\bGUEST\s*TOILET\b/g], ["Toilet",/\bTOILET(?:\s*[-–:]?\s*\d+)?\b/g],
      ["Bathroom",/\bBATHROOM(?:\s*[-–:]?\s*\d+)?\b/g], ["Balcony",/\bBALCONY\b/g],
      ["Passage",/\bPASSAGE|CORRIDOR\b/g], ["Foyer",/\bFOYER\b/g],
      ["Utility",/\bUTILITY\b/g], ["Study",/\bSTUDY(?:\s+ROOM)?\b/g],
      ["Pooja",/\bPOOJA(?:\s+ROOM)?\b/g], ["Store",/\bSTORE(?:\s+ROOM)?\b/g],
      ["Laundry",/\bLAUNDRY\b/g], ["Servant Room",/\bSERVANT\s*ROOM\b/g]
    ];
    for(const [name,pattern] of aliases){
      // Do not split a composite label into its component rooms.
      if((name==="Living" && (compositeFound.has("Living & Dining")||compositeFound.has("Living / Dining"))) ||
         (name==="Dining" && (compositeFound.has("Living & Dining")||compositeFound.has("Living / Dining")||compositeFound.has("Kitchen & Dining"))) ||
         (name==="Toilet" && /\bTOILET\s*[-–:#]?\s*\d+\b/i.test(source)) ||
         (name==="Bathroom" && /\bBATHROOM\s*[-–:#]?\s*\d+\b/i.test(source))) continue;
      if(pattern.test(upper)) add(name);
    }
    return found;
  }
  function isPrimaryRoomName(name) {
    return !/^(balcony|toilet(?:[- ]?\d+)?|bathroom(?:[- ]?\d+)?|common bath|guest toilet|passage|foyer|utility|store|laundry)$/i.test(String(name||"").trim());
  }
  function countDistinctElevations(text) {
    const source=String(text||"").toUpperCase();
    const values=new Set();
    const patterns=[
      /\bELEVATION\s*(?:NO\.?\s*)?[-:#]?\s*([A-Z]{1,3}\s*[-/]\s*[A-Z0-9]{1,3}|[A-Z0-9]{1,3})\b/g,
      /\bELEV\.?\s*[-:#]?\s*([A-Z]{1,3}\s*[-/]\s*[A-Z0-9]{1,3}|[A-Z0-9]{1,3})\b/g
    ];
    for(const pattern of patterns) for(const match of source.matchAll(pattern)) values.add(match[1].replace(/\s+/g,"").replace(/[-/]$/,""));
    return values.size;
  }
  function classifyGfcDrawing(text,rooms) {
    const distinct=(rooms||[]).filter(isPrimaryRoomName).map(x=>normalize(x)).filter(Boolean);
    if(new Set(distinct).size>=3) return "Full home dwg";
    return countDistinctElevations(text)>1 ? "Room dwg - Plan" : "Room dwg - Elevation";
  }
  function pageMetadata(doc,pageNo) {
    const text=pageText(doc,pageNo).replace(/\s+/g," ").trim();
    const clean=value=>String(value||"").replace(/\s+/g," ").replace(/^[\s:;,-]+|[\s:;,-]+$/g,"").trim();
    const aliases=[
      ["False Ceiling",/\b(?:FALSE\s*CEILING|POP\s*CEILING|GYPSUM\s*CEILING|CEILING\s*PLAN|CEILING\s*LAYOUT|RCP)\b/i],
      ["Flooring",/\b(?:FLOORING|FLOOR\s*PLAN|FLOOR\s*TILE|VITRIFIED|SKIRTING|MARBLE\s*FLOOR|INSTALLATION\s+OF\s+FLOOR\s+TILE)\b/i],
      ["Electrical",/\b(?:ELECTRICAL|SWITCH\s*BOARD|POWER\s*POINT|SOCKET|WIRING|CONDUIT|DB\s*BOX)\b/i],
      ["Lighting",/\b(?:LIGHTING\s*PLAN|LIGHT\s*POINT|DOWNLIGHT|SPOTLIGHT|TRACK\s*LIGHT|COVE\s*LIGHT)\b/i],
      ["Plumbing",/\b(?:PLUMBING|WATER\s*SUPPLY|DRAINAGE|SANITARY|FAUCET|SHOWER|WASH\s*BASIN|WC\b)\b/i],
      ["Carpentry",/\b(?:CARPENTRY|WARDROBE|SHUTTER|PLYWOOD|HDHMR|MODULAR\s*KITCHEN|CABINET)\b/i],
      ["Painting",/\b(?:PAINTING|EMULSION|TEXTURE\s*PAINT|PUTTY|PRIMER|WALL\s*PAINT)\b/i],
      ["Civil",/\b(?:CIVIL|DEMOLITION|BRICK\s*WALL|BLOCK\s*WALL|PLASTER|PUNNING|MASONRY|WATERPROOFING|WALL\s*NICHE)\b/i],
      ["Glass & Mirror",/\b(?:MIRROR|GLASS\s*PARTITION|TOUGHENED\s*GLASS|GLASS\s*DOOR)\b/i],
      ["HVAC",/\b(?:HVAC|VRV|VRF|SPLIT\s*AC|AIR\s*CONDITIONING)\b/i]
    ];
    const explicit=text.match(/\b(?:SUPER\s+CATEGORY|CATEGORY|TRADE|DISCIPLINE|DRAWING\s*TYPE)\s*[:：-]\s*([^|;]{2,80}?)(?=\s+(?:SUB\s+SUPER\s+CATEGORY|SKU|DESCRIPTION|DRAWING\s+NO|DRAWING\s+NAME|DATE|SCALE)\s*[:：-]|[|;]|$)/i);
    let category="";
    if(explicit){const raw=clean(explicit[1]);category=aliases.find(([name,pattern])=>normalize(raw)===normalize(name)||pattern.test(raw))?.[0]||"";}
    if(!category){
      const title=text.match(/\b(?:DRAWING\s*TITLE|DRG\.?\s*TITLE|DRAWING\s*NAME)\s*[:：-]\s*([^|;]{2,110})/i)?.[1]||"";
      const scored=aliases.map(([name,pattern])=>({name,score:(title.match(new RegExp(pattern.source,"gi"))||[]).length*8+(text.match(new RegExp(pattern.source,"gi"))||[]).length})).sort((a,b)=>b.score-a.score);
      if(scored[0]?.score>0 && scored[0].score>(scored[1]?.score||0)) category=scored[0].name;
    }
    const extractedRooms=extractVisibleGfcRooms(text);
    const overrides=getPageMetadataOverrides()[metadataOverrideKey(doc.id,pageNo)]||{};
    const roomValue=overrides.room!==undefined?String(overrides.room):extractedRooms.join(", ");
    const rooms=/^room not identified$/i.test(roomValue.trim())?[]:roomValue.split(",").map(clean).filter(x=>x&&!/^room not identified$/i.test(x));
    return {room:roomValue||"Room not identified",rooms,category:overrides.category!==undefined?String(overrides.category):(category||"Category not identified"),drawingType:classifyGfcDrawing(text,rooms)};
  }
  function getGfcRoomNames() {
    const names=new Map();
    docsForType("GFC").forEach(doc=>Array.from({length:doc.pageCount},(_,i)=>i+1).forEach(n=>{
      pageMetadata(doc,n).rooms.forEach(room=>{const key=normalize(room);if(key&&!names.has(key))names.set(key,room);});
    }));
    return [...names.values()].sort((a,b)=>a.localeCompare(b));
  }
  const roomPairMapKey=()=>`gfc-boq-to-drawing-room::${projectKey()}`;
  function getRoomPairMap(){try{return JSON.parse(localStorage.getItem(roomPairMapKey())||"{}");}catch(_){return {};}}
  function populateGfcRoomSelect(){
    const select=$("gfcRoomMappingSelect");if(!select)return;
    const previous=select.value, map=getRoomPairMap(), boqRoom=$("roomMappingSelect")?.value||"";
    const names=getGfcRoomNames();select.innerHTML='<option value="">Select GFC room name</option>';
    names.forEach(name=>{const opt=document.createElement("option");opt.value=name;opt.textContent=name;select.appendChild(opt);});
    const saved=map[normalize(boqRoom)]||previous;
    if(saved&&names.some(n=>normalize(n)===normalize(saved)))select.value=names.find(n=>normalize(n)===normalize(saved));
  }
  function suggestPagesForMappedGfcRoom(){
    const boqRoom=$("roomMappingSelect")?.value||"",gfcRoom=$("gfcRoomMappingSelect")?.value||"";
    if(!boqRoom){alert("Select a BOQ room first.");return;}
    if(!gfcRoom){alert("Select the matching GFC room name first.");return;}
    const map=getRoomPairMap();map[normalize(boqRoom)]=gfcRoom;localStorage.setItem(roomPairMapKey(),JSON.stringify(map));
    const target=normalize(gfcRoom),hits=[];
    docsForType("GFC").forEach(doc=>Array.from({length:doc.pageCount},(_,i)=>i+1).forEach(n=>{
      const meta=pageMetadata(doc,n);if(meta.rooms.some(name=>normalize(name)===target))hits.push({doc,n});
    }));
    if(!drawingMappings[normalize(boqRoom)])drawingMappings[normalize(boqRoom)]={};
    hits.forEach(({doc,n})=>{const pages=new Set(drawingMappings[normalize(boqRoom)][doc.id]||[]);pages.add(n);drawingMappings[normalize(boqRoom)][doc.id]=[...pages].sort((a,b)=>a-b);});
    saveMappings();renderDrawingSetRoomCards();renderDrawingMappingSummary();
    const msg=$("roomMappingSaveMsg");if(msg)msg.textContent=`${hits.length} page(s) containing GFC room “${gfcRoom}” suggested and mapped to BOQ room “${boqRoom}”.`;
  }
  const uid = () => `doc_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
  const mapKey = (docId, page) => `${docId}::${Number(page)}`;

  async function persistDocument(file, type) {
    const bytes = await file.arrayBuffer();
    const loading = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
    const doc = {
      id: uid(), projectId: projectKey(), type, name: file.name, size: file.size, pageCount: loading.numPages,
      bytes, addedAt: new Date().toISOString()
    };
    // Store binary PDF in IndexedDB, not localStorage (which has a small quota).
    await storeRecord("documents", doc);
    const textPages = [];
    for (let n = 1; n <= loading.numPages; n++) {
      const page = await loading.getPage(n);
      const content = await page.getTextContent();
      const items=(content.items||[]).map(x=>({str:x.str||"",transform:Array.isArray(x.transform)?x.transform.slice():[],width:Number(x.width)||0,height:Number(x.height)||0}));
      let text=items.map(x=>x.str).join(" ");
      if(extractVisibleGfcRooms(text).length===0){
        try { const ocr=await ocrPdfPage(page); if(ocr)text += "\n"+ocr; } catch(error){console.warn("Optional drawing OCR unavailable",error);}
      }
      textPages.push({ page: n, text, items });
    }
    doc.pageIndex = textPages;
    await storeRecord("documents", doc);
    drawingDocs.push(doc);
    return doc;
  }
  async function loadStoredState() {
    const all=await getAllRecords("documents");
    const current=all.filter(d=>d.projectId===projectKey());
    const dedup=new Map();
    current.forEach(doc=>{
      const key=[doc.type,doc.name,doc.size,doc.roomName||""].join("::");
      const old=dedup.get(key);
      if(!old || String(doc.addedAt||"")>String(old.addedAt||"")) dedup.set(key,doc);
    });
    // Retain only the latest upload batch for each docket type / room. This removes stale
    // docket copies from earlier sessions while preserving PDFs selected together.
    const candidates=[...dedup.values()];
    const latestByGroup={};
    candidates.forEach(d=>{
      const group=d.type==="GFC"?"GFC":`MODULAR::${normalize(d.roomName)}`;
      const time=Date.parse(d.addedAt||0)||0;
      latestByGroup[group]=Math.max(latestByGroup[group]||0,time);
    });
    drawingDocs=candidates.filter(d=>{
      const group=d.type==="GFC"?"GFC":`MODULAR::${normalize(d.roomName)}`;
      const time=Date.parse(d.addedAt||0)||0;
      return latestByGroup[group]-time<=10*60*1000;
    });
    const keep=new Set(drawingDocs.map(d=>d.id));
    if(drawingDocs.length!==current.length)
      await deleteRecords("documents",d=>d.projectId===projectKey()&&!keep.has(d.id));
    for(const doc of drawingDocs) await buildPageIndex(doc);
    try { drawingMappings=JSON.parse(localStorage.getItem(mappingKey())||"{}"); }
    catch { drawingMappings={}; }
    // Modular PDFs are assigned by selected room at upload; old manual mappings are discarded.
    Object.keys(drawingMappings).forEach(room=>{
      drawingDocs.filter(d=>d.type==="MODULAR").forEach(d=>{if(drawingMappings[room])delete drawingMappings[room][d.id];});
    });
    saveMappings();
    const anns=await getAllRecords("annotations");
    annotationRecords={};
    anns.filter(a=>a.projectId===projectKey()).forEach(a=>annotationRecords[a.key]=a);
  }
  function saveMappings() {
    localStorage.setItem(mappingKey(), JSON.stringify(drawingMappings));
    if (typeof saveRoomMappings === "function") {
      // Legacy GFC page mapping is intentionally left intact.
    }
    const msg = $("roomMappingSaveMsg");
    if (msg) msg.textContent = "GFC room page mappings saved in this browser.";
  }
  function mappedPages(room, docId) {
    const roomKey = normalize(room);
    const direct = drawingMappings[roomKey] || {};
    const full = drawingMappings["full home"] || {};
    return [...new Set([...(direct[docId] || []), ...(full[docId] || [])].map(Number))].sort((a,b)=>a-b);
  }
  const normalize = value => String(value || "").trim().toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," ");
  function docsForType(type) { return drawingDocs.filter(d => d.type === type); }
  function selectedDoc() { return drawingDocs.find(d => d.id === activeMappingDocId); }
  function renderDocSelectors() {
    const type = "GFC";
    const select = $("drawingDocumentSelect");
    if (!select) return;
    const docs = docsForType(type);
    select.innerHTML = "";
    docs.forEach(d => {
      const opt = document.createElement("option");
      opt.value = d.id;
      opt.textContent = `${d.name} (${d.pageCount} pages)`;
      select.appendChild(opt);
    });
    if (!docs.some(d=>d.id===activeMappingDocId)) activeMappingDocId = docs[0]?.id || "";
    select.value = activeMappingDocId;
    renderDrawingSetRoomCards();
  }
  // Serialize PDF.js renders per canvas. Room preview hover events and validation
  // navigation can otherwise start overlapping render() calls on the same canvas.
  const canvasRenderQueues = new WeakMap();
  const canvasRenderVersions = new WeakMap();
  async function renderDocPage(doc, pageNo, canvas, scale = 1.8) {
    if (!doc || !canvas) return;
    const version = (canvasRenderVersions.get(canvas) || 0) + 1;
    canvasRenderVersions.set(canvas, version);
    const previous = canvasRenderQueues.get(canvas) || Promise.resolve();
    const job = previous.catch(() => {}).then(async () => {
      // Skip queued renders that have already been superseded.
      if (canvasRenderVersions.get(canvas) !== version) return;
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(doc.bytes.slice(0)) }).promise;
      const page = await pdf.getPage(Number(pageNo));
      if (canvasRenderVersions.get(canvas) !== version) return;
      const viewport = page.getViewport({ scale });
      const ctx = canvas.getContext("2d", { alpha: false });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const task = page.render({ canvasContext: ctx, viewport });
      await task.promise;
    });
    canvasRenderQueues.set(canvas, job);
    return job;
  }
  function pageText(doc, n) { return doc?.pageIndex?.find(p=>p.page===n)?.text || ""; }
  async function renderDrawingSetRoomCards() {
    const container = $("roomPageCards");
    const room = $("roomMappingSelect")?.value || "";
    const doc = selectedDoc();
    const type = $("drawingSetTypeSelect")?.value || "GFC";
    if (!container) return;
    const title = $("roomPageMappingTitle");
    if (title) title.textContent = `${type === "GFC" ? "GFC" : "Modular"} pages for ${room || "selected room"}`;
    if (!doc) {
      container.innerHTML = `<div class="empty-state">Upload GFC drawing PDFs in Project Setup.</div>`;
      $("roomPageFilterCount") && ($("roomPageFilterCount").textContent = "0 pages");
      return;
    }
    const search = ($("roomPageSearch")?.value || "").toLowerCase().trim();
    const filtered = Array.from({length:doc.pageCount},(_,i)=>i+1).filter(n => {
      const meta=pageMetadata(doc,n), text=pageText(doc,n).toLowerCase();
      return !search || `page ${n} ${doc.name} ${text} ${meta.room} ${meta.category}`.toLowerCase().includes(search);
    });
    $("roomPageFilterCount") && ($("roomPageFilterCount").textContent = `${filtered.length} of ${doc.pageCount} pages`);
    container.innerHTML = `
      <table class="gfc-page-mapping-table">
        <thead><tr><th>Page No.</th><th>Room(s) visible in GFC</th><th>Category</th><th>Drawing type</th><th>Map</th></tr></thead>
        <tbody>${filtered.map(n=>{
          const meta=pageMetadata(doc,n), mapped=mappedPages(room,doc.id).includes(n);
          return `<tr class="${mapped?"mapped":""}">
            <td><button type="button" class="gfc-page-open-link" data-open-drawing-page="${n}">Page ${n} ↗</button></td>
            <td><input class="gfc-metadata-edit" type="text" aria-label="GFC room names for page ${n}" data-edit-room="${n}" value="${escapeHtml(meta.room)}"></td>
            <td><input class="gfc-metadata-edit" type="text" aria-label="Category for page ${n}" data-edit-category="${n}" value="${escapeHtml(meta.category)}"></td>
            <td><span class="gfc-drawing-type-label">${escapeHtml(meta.drawingType)}</span></td>
            <td><label class="gfc-map-checkbox"><input type="checkbox" data-map-drawing-page="${n}" ${mapped?"checked":""}> Yes</label></td>
          </tr>`;
        }).join("") || '<tr><td colspan="5">No pages match this search.</td></tr>'}</tbody>
      </table>`;
    container.querySelectorAll("[data-edit-room]").forEach(input=>input.addEventListener("change",()=>{savePageMetadataOverride(doc.id,Number(input.dataset.editRoom),"room",input.value);populateGfcRoomSelect();renderDrawingSetRoomCards();}));
    container.querySelectorAll("[data-edit-category]").forEach(input=>input.addEventListener("change",()=>{savePageMetadataOverride(doc.id,Number(input.dataset.editCategory),"category",input.value);renderDrawingSetRoomCards();}));
    container.querySelectorAll("[data-map-drawing-page]").forEach(input=>input.addEventListener("change",()=>{
      const n=Number(input.dataset.mapDrawingPage), key=normalize(room);
      if(!drawingMappings[key])drawingMappings[key]={};
      const pages=new Set(drawingMappings[key][doc.id]||[]);
      input.checked?pages.add(n):pages.delete(n);
      drawingMappings[key][doc.id]=[...pages].sort((a,b)=>a-b);
      saveMappings();renderDrawingSetRoomCards();renderDrawingMappingSummary();
    }));
    container.querySelectorAll("[data-open-drawing-page]").forEach(button=>button.addEventListener("click",async()=>{
      const modal=$("gfcPageModal"), canvas=$("gfcPageModalCanvas"), modalTitle=$("gfcPageModalTitle");
      if(!modal||!canvas)return;
      const n=Number(button.dataset.openDrawingPage);
      if(modalTitle)modalTitle.textContent=`${doc.name} · Page ${n}`;
      modal.classList.remove("hidden");
      try{await renderDocPage(doc,n,canvas,2.2);}catch(error){console.error("GFC page preview failed",error);}
    }));
  }
  function renderDrawingMappingSummary() {
    const rooms=typeof getProjectRoomNames==="function"?getProjectRoomNames():[];
    const docs=docsForType("GFC");
    const mappedRoomCount=rooms.filter(r=>docs.some(d=>mappedPages(r,d.id).length)).length;
    const pageCount=docs.reduce((sum,d)=>sum+mappedPages($("roomMappingSelect")?.value,d.id).length,0);
    const el=$("roomMappingSummary");
    if(el)el.textContent=`${mappedRoomCount} of ${rooms.length} rooms mapped · ${pageCount} GFC page(s) for selected room`;
    const tags=$("roomMappedTags");
    if(tags)tags.innerHTML=docs.map(d=>mappedPages($("roomMappingSelect")?.value,d.id).map(n=>`<span class="mapping-tag">GFC · ${escapeHtml(d.name)} · p.${n}</span>`).join("")).join("")||'<span class="muted-note">No GFC pages mapped yet.</span>';
  }
  function escapeHtml(s) { return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  const modularRoomMapKey=()=>`gfc-modular-room-map::${projectKey()}`;
  function getModularRoomMap(){try{return JSON.parse(localStorage.getItem(modularRoomMapKey())||"{}");}catch(_){return {};}}
  function saveModularRoomMap(map){localStorage.setItem(modularRoomMapKey(),JSON.stringify(map));}
  function getModularRoomSummary(){
    const summary=new Map();
    docsForType("MODULAR").forEach(doc=>Array.from({length:doc.pageCount},(_,i)=>i+1).forEach(page=>{
      const meta=pageMetadata(doc,page),names=meta.rooms.length?meta.rooms:["Room not identified"];
      names.forEach(name=>{const key=normalize(name);if(!summary.has(key))summary.set(key,{name,pages:0,docs:new Set()});const item=summary.get(key);item.pages++;item.docs.add(doc.id);});
    }));
    return [...summary.values()].sort((a,b)=>a.name.localeCompare(b.name));
  }
  function roomDocs(type, room=currentSKU?.room) {
    const docs=docsForType(type);
    if(type==="MODULAR"){
      const map=getModularRoomMap();
      return docs.map(doc=>({doc,pages:Array.from({length:doc.pageCount},(_,i)=>i+1).filter(page=>{
        const names=pageMetadata(doc,page).rooms;
        return names.some(name=>normalize(map[normalize(name)]||"")===normalize(room));
      })})).filter(x=>x.pages.length);
    }
    return docs.map(d=>({doc:d,pages:mappedPages(room,d.id)})).filter(x=>x.pages.length);
  }

  function roomIsQueueComplete(room) {
    const rows = (validationQueue || []).filter(x => x.room === room);
    return rows.length > 0 && rows.every(x => x.status === "Completed");
  }
  function renderRoomCompletionSummary(room) {
    const section=$("roomCompletionSummary");
    if(!section)return;
    const rows=(validationQueue||[]).filter(x=>x.room===room);
    const records=rows.map(q=>({q,record:typeof getValidation==="function"?getValidation(q.id):null}));
    $("roomCompletionTitle").textContent=`${room} · Validation Summary`;
    const missing=[];
    records.forEach(({q,record})=>{
      const qty=record?.gfcQty ?? "";
      const status=record?.drawingStatus==="NOT_FOUND"?"Drawing Not Found":(record?.drawingStatus==="FOUND"?"Found":"Pending");
      const absent=(record?.checklist||[]).filter(x=>x.status==="Absent");
      const unanswered=(record?.checklist||[]).filter(x=>!x.status);
      if(!record || !record.drawingStatus) missing.push({sku:q.item,boq:q.qty,gfc:qty,issue:"Drawing status not recorded"});
      if(record?.drawingStatus==="NOT_FOUND") missing.push({sku:q.item,boq:q.qty,gfc:qty,issue:"Drawing Not Found"});
      absent.forEach(x=>missing.push({sku:q.item,boq:q.qty,gfc:qty,issue:`${x.section==="coordination"?"Coordination: ":""}${x.title}`}));
      unanswered.forEach(x=>missing.push({sku:q.item,boq:q.qty,gfc:qty,issue:`Pending: ${x.title}`}));
      if(record?.qtyValidation && !/match|ok|equal/i.test(record.qtyValidation)) missing.push({sku:q.item,boq:q.qty,gfc:qty,issue:`Quantity: ${record.qtyValidation}`});
    });
    const htmlRows=missing.map(x=>`<tr><td>${escapeHtml(x.sku)}</td><td>${escapeHtml(x.boq)}</td><td>${escapeHtml(x.gfc)}</td><td>${escapeHtml(x.issue)}</td></tr>`).join("");
    $("roomCompletionSummaryContent").innerHTML=`
      <div class="room-summary-kpis"><span><b>${rows.length}</b> SKUs reviewed</span><span><b>${missing.length}</b> outstanding item(s)</span></div>
      <table class="room-summary-table"><thead><tr><th>SKU</th><th>BOQ Qty</th><th>GFC Visible Qty</th><th>Missing / Outstanding Item</th></tr></thead>
      <tbody>${htmlRows||'<tr><td colspan="4">No missing checklist items recorded for this room.</td></tr>'}</tbody></table>`;
    $("validationDetailsRow")?.classList.add("hidden");
    document.querySelector(".validation-details-row")?.classList.add("hidden");
    document.querySelector(".category-panel")?.classList.add("hidden");
    document.querySelector(".sku-navigation")?.classList.add("hidden");
    section.classList.remove("hidden");
    $("editRoomValidationBtn").onclick=async()=>{
      section.classList.add("hidden");
      document.querySelector(".validation-details-row")?.classList.remove("hidden");
      document.querySelector(".category-panel")?.classList.remove("hidden");
      document.querySelector(".sku-navigation")?.classList.remove("hidden");
      const indexes=getActiveRoomQueueIndexes(room);
      if(indexes.length) await loadQueueItem(indexes[0]);
    };
  }
  function hideRoomCompletionSummary() {
    $("roomCompletionSummary")?.classList.add("hidden");
    document.querySelector(".validation-details-row")?.classList.remove("hidden");
    document.querySelector(".category-panel")?.classList.remove("hidden");
    document.querySelector(".sku-navigation")?.classList.remove("hidden");
  }
  async function renderValidationDrawings() {
    // Remove the legacy injected docket selector if a prior render created it.
    $("gfcValidationDocSelect")?.remove();
    if(!currentSKU) return;
    const legacyEmpty=$("roomPageFilterEmpty"); if(legacyEmpty) legacyEmpty.remove();
    if($("pdfCanvas")) $("pdfCanvas").style.display="";
    const gfc=roomDocs("GFC"), mod=roomDocs("MODULAR");
    const gfcPick=gfc.find(x=>x.doc.id===activeGfcDocId)||gfc[0];
    const modPick=mod.find(x=>x.doc.id===activeModularDocId)||mod[0];
    activeGfcDocId=gfcPick?.doc.id||"";
    activeModularDocId=modPick?.doc.id||"";
    if(gfcPick) {
      const pages=gfcPick.pages; if(!pages.includes(activeGfcPage)) activeGfcPage=pages[0];
      await renderDocPage(gfcPick.doc,activeGfcPage,$("pdfCanvas"),1.8);
      const pageLabel=$("currentPage"); if(pageLabel) pageLabel.textContent=`${activeGfcPage}`;
      if (typeof currentPageNumber !== "undefined") currentPageNumber = Number(activeGfcPage);
      const total=$("totalPages"); if(total) total.textContent=`${pages.length} mapped`;
      const ann=$("gfcAnnotationCanvas"); setupAnnotationCanvas(ann,gfcPick.doc.id,activeGfcPage);
      const mapped=mappedPages(currentSKU?.room,gfcPick.doc.id);
      const idx=mapped.indexOf(Number(activeGfcPage));
      const prev=$("prevPageBtn"),next=$("nextPageBtn");
      if(prev)prev.disabled=idx<=0;
      if(next)next.disabled=idx<0||idx>=mapped.length-1;
    } else {
      const c=$("pdfCanvas"); if(c){const ctx=c.getContext("2d");ctx.clearRect(0,0,c.width,c.height);}
    }
    await renderModularValidationTiles(mod);
    renderModularPageLinks(mod);
    // GFC docket selection is driven by the active room mapping; do not inject
    // a second file dropdown into the drawing canvas.

  }
  function getModularEntries(modDocs) {
    const entries=[];
    modDocs.forEach(({doc,pages})=>pages.forEach(page=>entries.push({doc,page})));
    return entries;
  }
  async function renderModularValidationTiles(modDocs) {
    const canvas=$("modularValidationCanvas"),label=$("modularValidationPageLabel");
    const counter=$("modularPageCounter");
    if(!canvas||!label)return;
    const entries=getModularEntries(modDocs);
    if(!entries.length){
      label.textContent="No pages uploaded for this room";
      if(counter)counter.textContent="Page 0 / 0";
      canvas.width=1;canvas.height=1;
      const ann=$("modularAnnotationCanvas");if(ann){ann.width=1;ann.height=1;}
      $("modularPrevPageBtn")?.setAttribute("disabled","disabled");
      $("modularNextPageBtn")?.setAttribute("disabled","disabled");
      return;
    }
    let index=entries.findIndex(x=>x.doc.id===activeModularDocId&&x.page===activeModularPage);
    if(index<0)index=0;
    const active=entries[index];
    activeModularDocId=active.doc.id;activeModularPage=active.page;
    label.textContent=`${active.doc.name} · Page ${active.page}`;
    if(counter)counter.textContent=`Page ${index+1} / ${entries.length}`;
    const prev=$("modularPrevPageBtn"),next=$("modularNextPageBtn");
    if(prev)prev.disabled=index===0;
    if(next)next.disabled=index===entries.length-1;
    await renderDocPage(active.doc,active.page,canvas,1.8);
    setupAnnotationCanvas($("modularAnnotationCanvas"),active.doc.id,active.page);
  }
  function renderModularPageLinks(modDocs) {
    const host = $("validationModularPageLinks");
    if (!host) return;
    const entries = getModularEntries(modDocs);
    if (!entries.length) {
      host.innerHTML = '<span class="muted-note">No Modular pages uploaded for this room.</span>';
      return;
    }
    host.innerHTML = entries.map((entry, index) =>
      `<button type="button" class="modular-page-link${entry.doc.id===activeModularDocId && entry.page===activeModularPage ? ' active' : ''}" data-modular-index="${index}">Page ${index + 1}</button>`
    ).join("");
    host.querySelectorAll("[data-modular-index]").forEach(button => {
      button.addEventListener("click", async () => {
        const selected = entries[Number(button.dataset.modularIndex)];
        if (!selected) return;
        activeModularDocId = selected.doc.id;
        activeModularPage = selected.page;
        await renderModularValidationTiles(roomDocs("MODULAR"));
        const gfcCanvas=$("pdfCanvas"),gfcImage=$("modularSideBySideGfcImage");
        if(gfcCanvas&&gfcImage){try{gfcImage.src=gfcCanvas.toDataURL("image/png");}catch(_){gfcImage.removeAttribute("src");}}
        $("modularValidationViewer")?.classList.add("is-open");
        renderModularPageLinks(roomDocs("MODULAR"));
      });
    });
  }

  function renderDocSelectForValidation(type, list) {
    const id=type==="GFC"?"gfcValidationDocSelect":"modularValidationDocSelect";
    let select=$(id);
    if(!select) {
      const host=type==="GFC"?$("gfcDrawingCanvasWrap")?.parentElement:$("modularValidationCanvas")?.parentElement?.parentElement;
      if(!host)return;
      select=document.createElement("select"); select.id=id; select.className="room-select validation-doc-select";
      host.insertBefore(select,host.firstChild);
      select.addEventListener("change",()=>{if(type==="GFC"){activeGfcDocId=select.value;activeGfcPage=1;}else{activeModularDocId=select.value;activeModularPage=1;}renderValidationDrawings();});
    }
    select.innerHTML="";
    list.forEach(x=>{const o=document.createElement("option");o.value=x.doc.id;o.textContent=x.doc.name;select.appendChild(o);});
    select.value=type==="GFC"?activeGfcDocId:activeModularDocId;
  }

  async function persistAnnotation(key, shapes) {
    const record={key,projectId:projectKey(),docId:activeAnnotationDocId,page:activeAnnotationPage,shapes,updatedAt:new Date().toISOString()};
    annotationRecords[key]=record; await storeRecord("annotations",record);
    if($("annotationStatus")) $("annotationStatus").textContent="Annotations saved with this project.";
  }
  function annotationKey(docId,page){return `${projectKey()}::${docId}::${page}`;}
  function getShapes(docId,page){return annotationRecords[annotationKey(docId,page)]?.shapes||[];}
  function paintShapes(canvas,shapes) {
    if(!canvas)return;
    const ctx=canvas.getContext("2d");ctx.clearRect(0,0,canvas.width,canvas.height);
    shapes.forEach(s=>{
      ctx.strokeStyle=s.color||"#e11d48";ctx.fillStyle=s.color||"#e11d48";ctx.lineWidth=3;
      const x=s.x*canvas.width,y=s.y*canvas.height,x2=s.x2*canvas.width,y2=s.y2*canvas.height;
      if(s.tool==="pen"){ctx.beginPath();s.points.forEach((pt,i)=>i?ctx.lineTo(pt.x*canvas.width,pt.y*canvas.height):ctx.moveTo(pt.x*canvas.width,pt.y*canvas.height));ctx.stroke();}
      if(s.tool==="rectangle"){ctx.strokeRect(x,y,x2-x,y2-y);}
      if(s.tool==="arrow"){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();const a=Math.atan2(y2-y,x2-x),h=14;ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-h*Math.cos(a-.45),y2-h*Math.sin(a-.45));ctx.moveTo(x2,y2);ctx.lineTo(x2-h*Math.cos(a+.45),y2-h*Math.sin(a+.45));ctx.stroke();}
      if(s.tool==="text"){ctx.font="bold 18px Arial";ctx.fillText(s.text||"Note",x,y);}
    });
  }
  function setupAnnotationCanvas(canvas,docId,page) {
    if(!canvas)return;
    const key=annotationKey(docId,page);
    if(canvas.dataset.boundKey !== key) {
      const replacement=canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas=replacement;
      canvas.dataset.boundKey=key;
    }
    const target=activeAnnotationTarget==="GFC"?"GFC":"MODULAR";
    const isTarget=(target==="GFC"&&canvas.id==="gfcAnnotationCanvas")||(target==="MODULAR"&&canvas.id==="modularAnnotationCanvas");
    canvas.style.pointerEvents=isTarget?"auto":"none";
    canvas.width=canvas.previousElementSibling?.width||canvas.width;
    canvas.height=canvas.previousElementSibling?.height||canvas.height;
    paintShapes(canvas,getShapes(docId,page));
    if(canvas.dataset.bound==="1")return;
    canvas.dataset.bound="1";
    const point=e=>{const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height};};
    canvas.addEventListener("pointerdown",e=>{
      if(canvas.style.pointerEvents==="none")return;
      const tool=$("annotationToolSelect")?.value||"pen",pt=point(e),color=$("annotationColorInput")?.value||"#e11d48";
      const shapes=getShapes(docId,page).slice();undoStack.push({key,shapes});
      drawState={tool,color,points:[pt],x:pt.x,y:pt.y,x2:pt.x,y2:pt.y};
      if(tool==="text"){const text=prompt("Enter annotation text:");if(text){shapes.push({...drawState,text});persistAnnotation(key,shapes);paintShapes(canvas,shapes);}drawState=null;return;}
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove",e=>{
      if(!drawState)return;const pt=point(e);drawState.x2=pt.x;drawState.y2=pt.y;
      if(drawState.tool==="pen")drawState.points.push(pt);
      const preview=getShapes(docId,page).slice();preview.push(drawState);paintShapes(canvas,preview);
    });
    const finish=()=>{
      if(!drawState)return;const shapes=getShapes(docId,page).slice();shapes.push(drawState);persistAnnotation(key,shapes);paintShapes(canvas,shapes);drawState=null;
    };
    canvas.addEventListener("pointerup",finish);canvas.addEventListener("pointercancel",finish);
  }
  async function undoAnnotation() {
    const last=undoStack.pop();if(!last)return;
    await persistAnnotation(last.key,last.shapes);
    const [,docId,page]=last.key.split("::");
    const canvas=activeAnnotationTarget==="GFC"?$("gfcAnnotationCanvas"):$("modularAnnotationCanvas");
    paintShapes(canvas,last.shapes);
  }
  async function clearAnnotation() {
    const docId=activeAnnotationTarget==="GFC"?activeGfcDocId:activeModularDocId;
    const page=activeAnnotationTarget==="GFC"?activeGfcPage:activeModularPage;
    if(!docId)return;
    undoStack.push({key:annotationKey(docId,page),shapes:getShapes(docId,page).slice()});
    await persistAnnotation(annotationKey(docId,page),[]);
    const canvas=activeAnnotationTarget==="GFC"?$("gfcAnnotationCanvas"):$("modularAnnotationCanvas");
    paintShapes(canvas,[]);
  }
  async function exportAnnotatedPDFs() {
    if(!window.PDFLib){alert("PDF export library is unavailable. Check internet access and reload.");return;}
    const {PDFDocument}=PDFLib;
    const docs=drawingDocs;
    for(const doc of docs) {
      const pdf=await PDFDocument.load(doc.bytes);
      for(let pageNo=1;pageNo<=doc.pageCount;pageNo++) {
        const shapes=getShapes(doc.id,pageNo);if(!shapes.length)continue;
        const page=pdf.getPage(pageNo-1),{width,height}=page.getSize();
        const scale=1600/Math.max(width,height);
        const png=await createAnnotationPng(shapes,Math.round(width*scale),Math.round(height*scale));
        const image=await pdf.embedPng(png);
        page.drawImage(image,{x:0,y:0,width,height,opacity:1});
      }
      const bytes=await pdf.save();
      const blob=new Blob([bytes],{type:"application/pdf"});
      const url=URL.createObjectURL(blob),a=document.createElement("a");
      a.href=url;a.download=`${doc.type}_${doc.name.replace(/\.pdf$/i,"")}_annotated.pdf`;a.click();URL.revokeObjectURL(url);
    }
    if($("annotationStatus"))$("annotationStatus").textContent="Annotated drawing PDFs exported. Each docket is downloaded separately.";
  }
  function createAnnotationPng(shapes,w,h) {
    const c=document.createElement("canvas");c.width=w;c.height=h;paintShapes(c,shapes);
    return new Promise(resolve=>c.toBlob(b=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsArrayBuffer(b);},"image/png"));
  }
  async function uploadFiles(files,type,roomName="") {
    const valid=[...files].filter(file=>file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf"));
    if(!valid.length)return;
    // Replace the previous docket set. PDFs selected together are treated as one upload batch.
    const old=drawingDocs.filter(d=>d.type===type&&(type==="GFC"||normalize(d.roomName)===normalize(roomName)));
    const oldIds=new Set(old.map(d=>d.id));
    await deleteRecords("documents",d=>oldIds.has(d.id));
    await deleteRecords("annotations",a=>a.projectId===projectKey()&&[...oldIds].some(id=>String(a.key).includes(`::${id}::`)));
    drawingDocs=drawingDocs.filter(d=>!oldIds.has(d.id));
    Object.keys(drawingMappings).forEach(room=>oldIds.forEach(id=>{if(drawingMappings[room])delete drawingMappings[room][id];}));
    for(const file of valid){
      const doc=await persistDocument(file,type);
      doc.projectId=projectKey();
      if(type==="MODULAR")doc.roomName=roomName;
      await storeRecord("documents",doc);
    }
    saveMappings();
    if(type==="GFC"){renderDocSelectors();renderDrawingMappingSummary();}
    else renderRoomModularUploadList(roomName);
    const status=type==="GFC"?$("gfcUploadStatus"):$("modularUploadStatus");
    if(status)status.textContent=type==="GFC"
      ? `${valid.length} GFC PDF(s) in current docket · ${drawingDocs.filter(d=>d.type==="GFC").reduce((n,d)=>n+d.pageCount,0)} pages.`
      : `${docsForType(type).filter(d=>normalize(d.roomName)===normalize(roomName)).length} Modular PDF(s) stored for ${roomName}.`;
    await renderValidationDrawings();
  }
  function renderRoomModularUploadList(roomName=$("roomMappingSelect")?.value||"") {
    const host=$("roomModularUploadList"); if(!host)return;
    const docs=docsForType("MODULAR"), map=getModularRoomMap(), summary=getModularRoomSummary();
    if(!docs.length){host.innerHTML='<span class="muted-note">No Modular docket uploaded.</span>';}
    else if(!summary.length){host.innerHTML='<span class="muted-note">No room names detected in the Modular PDFs. Text-based extraction or OCR may be required.</span>';}
    else {
      host.innerHTML=`<table class="modular-room-map-table"><thead><tr><th>Room name (from PDF)</th><th>Page count</th><th>Map to selected BOQ room</th></tr></thead><tbody>${summary.map(item=>{
        const checked=normalize(map[normalize(item.name)]||"")===normalize(roomName);
        return `<tr><td>${escapeHtml(item.name)}</td><td>${item.pages}</td><td><label><input type="checkbox" data-modular-room-map="${escapeHtml(item.name)}" ${checked?"checked":""}> ${escapeHtml(roomName||"Select BOQ room")}</label></td></tr>`;
      }).join("")}</tbody></table>`;
      host.querySelectorAll("[data-modular-room-map]").forEach(input=>input.addEventListener("change",async()=>{
        const name=input.dataset.modularRoomMap, current=getModularRoomMap();
        if(input.checked){if(!roomName){input.checked=false;alert("Select a BOQ room before mapping Modular room names.");return;}current[normalize(name)]=roomName;}
        else if(normalize(current[normalize(name)]||"")===normalize(roomName)) delete current[normalize(name)];
        saveModularRoomMap(current);await renderValidationDrawings();renderRoomModularUploadList(roomName);
      }));
    }
    const mappedCount=summary.filter(item=>normalize(map[normalize(item.name)]||"")===normalize(roomName)).length;
    const mappedPagesCount=summary.filter(item=>normalize(map[normalize(item.name)]||"")===normalize(roomName)).reduce((n,item)=>n+item.pages,0);
    const status=$("modularUploadStatus");
    if(status)status.textContent=docs.length?`${docs.length} Modular PDF(s) · ${summary.length} extracted room name(s) · ${mappedPagesCount} page(s) mapped to ${roomName||"no BOQ room"}.`:"No Modular docket uploaded.";
  }
  function renderDocPrevNext() {
    ["prevPageBtn","nextPageBtn"].forEach((id)=>{
      const old=$(id); if(!old)return;
      const fresh=old.cloneNode(true); old.replaceWith(fresh);
      fresh.addEventListener("click",()=>stepGfc(id==="prevPageBtn"?-1:1));
    });
  }
  async function stepGfc(dir) {
    const d=drawingDocs.find(x=>x.id===activeGfcDocId);if(!d)return;
    const pages=mappedPages(currentSKU?.room,d.id);
    if(!pages.length)return;
    let i=pages.indexOf(Number(activeGfcPage));
    if(i<0)i=dir<0?pages.length: -1;
    const target=pages[i+dir];
    if(!target)return;
    activeGfcPage=target;
    await renderValidationDrawings();
    const prev=$("prevPageBtn"),next=$("nextPageBtn");
    if(prev)prev.disabled=pages.indexOf(activeGfcPage)<=0;
    if(next)next.disabled=pages.indexOf(activeGfcPage)>=pages.length-1;
  }
  async function stepModular(dir) {
    const entries=getModularEntries(roomDocs("MODULAR"));
    const index=entries.findIndex(x=>x.doc.id===activeModularDocId&&x.page===activeModularPage);
    const next=entries[index+dir];
    if(!next)return;
    activeModularDocId=next.doc.id;
    activeModularPage=next.page;
    await renderValidationDrawings();
  }

  document.addEventListener("DOMContentLoaded",async()=>{
    try {
      await loadStoredState();
      $("modularPrevPageBtn")?.addEventListener("click",()=>stepModular(-1));
      $("modularNextPageBtn")?.addEventListener("click",()=>stepModular(1));
      document.addEventListener("keydown",event=>{if(event.key==="Escape") $("modularValidationViewer")?.classList.remove("is-open");});
      $("closeModularExpandedBtn")?.addEventListener("click",()=>$("modularValidationViewer")?.classList.remove("is-open"));
      const modularViewer=$("modularValidationViewer");
      const maximizeModularBtn=$("maximizeModularViewerBtn");
      const minimizeModularBtn=$("minimizeModularViewerBtn");
      const saveViewerGeometry=()=>{
        const r=modularViewer?.getBoundingClientRect();
        if(r) modularViewer.dataset.restoreGeometry=JSON.stringify({left:r.left,top:r.top,width:r.width,height:r.height});
      };
      const restoreViewerGeometry=()=>{
        try {
          const g=JSON.parse(modularViewer?.dataset.restoreGeometry||"null");
          if(g&&modularViewer){modularViewer.style.setProperty("left",g.left+"px","important");modularViewer.style.setProperty("top",g.top+"px","important");modularViewer.style.setProperty("width",g.width+"px","important");modularViewer.style.setProperty("height",g.height+"px","important");}
        } catch(_) {}
      };
      maximizeModularBtn?.addEventListener("click",()=>{
        if(!modularViewer)return;
        const active=!modularViewer.classList.contains("is-maximized");
        if(active){saveViewerGeometry();modularViewer.classList.remove("is-minimized");modularViewer.classList.add("is-maximized");
          modularViewer.style.setProperty("left","2vw","important");modularViewer.style.setProperty("top","4vh","important");modularViewer.style.setProperty("width","96vw","important");modularViewer.style.setProperty("height","92vh","important");}
        else {modularViewer.classList.remove("is-maximized");restoreViewerGeometry();}
        maximizeModularBtn.textContent=active?"Restore":"Maximize";maximizeModularBtn.setAttribute("aria-pressed",String(active));
        if(minimizeModularBtn){minimizeModularBtn.textContent="Minimize";minimizeModularBtn.setAttribute("aria-pressed","false");}
      });
      minimizeModularBtn?.addEventListener("click",()=>{
        if(!modularViewer)return;
        const active=!modularViewer.classList.contains("is-minimized");
        if(active){saveViewerGeometry();modularViewer.classList.remove("is-maximized");modularViewer.classList.add("is-minimized");modularViewer.style.setProperty("height","48px","important");}
        else {modularViewer.classList.remove("is-minimized");restoreViewerGeometry();}
        minimizeModularBtn.textContent=active?"Restore":"Minimize";minimizeModularBtn.setAttribute("aria-pressed",String(active));
        if(maximizeModularBtn){maximizeModularBtn.textContent="Maximize";maximizeModularBtn.setAttribute("aria-pressed","false");}
      });
      $("viewModularSideBySideBtn")?.addEventListener("click",()=>{
        const viewer=$("modularValidationViewer");
        if(!viewer)return;
        viewer.classList.toggle("side-by-side");
        const btn=$("viewModularSideBySideBtn");
        if(btn)btn.textContent=viewer.classList.contains("side-by-side")?"Single page view":"View side by side";
        const gfcCanvas=$("pdfCanvas"),gfcImage=$("modularSideBySideGfcImage");
        if(gfcCanvas&&gfcImage){try{gfcImage.src=gfcCanvas.toDataURL("image/png");}catch(_){}}
      });
      const viewer=$("modularValidationViewer"),handle=viewer?.querySelector(".drawing-viewer-heading");
      if(viewer&&handle){
        handle.addEventListener("pointerdown",event=>{
          if(event.target.closest("button"))return;
          const rect=viewer.getBoundingClientRect(),sx=event.clientX,sy=event.clientY;
          const ox=rect.left,oy=rect.top;
          handle.setPointerCapture(event.pointerId);
          const move=e=>{viewer.style.setProperty("left",Math.max(0,Math.min(innerWidth-180,ox+e.clientX-sx))+"px","important");viewer.style.setProperty("top",Math.max(0,Math.min(innerHeight-100,oy+e.clientY-sy))+"px","important");};
          const up=()=>{handle.removeEventListener("pointermove",move);handle.removeEventListener("pointerup",up);};
          handle.addEventListener("pointermove",move);handle.addEventListener("pointerup",up,{once:true});
        });
      }
      $("gfcPdfInput")?.addEventListener("change",e=>uploadFiles([...e.target.files],"GFC").catch(err=>{console.error(err);alert("Could not store GFC PDFs. Check browser storage space.");}));
      $("resetDrawingDataBtn")?.addEventListener("click",async()=>{
        if(!confirm("Reset all GFC and Modular PDF uploads, room page mappings and drawing annotations for this project? Site photographs and BOQ data will not be deleted."))return;
        const ids=new Set(drawingDocs.map(d=>d.id));
        await deleteRecords("documents",d=>d.projectId===projectKey());
        await deleteRecords("annotations",a=>a.projectId===projectKey());
        drawingDocs=[];drawingMappings={};annotationRecords={};activeGfcDocId="";activeModularDocId="";
        localStorage.removeItem(mappingKey());localStorage.removeItem(roomPairMapKey());localStorage.removeItem(modularRoomMapKey());localStorage.removeItem(`gfc-page-metadata-overrides::${projectKey()}`);
        renderDocSelectors();populateGfcRoomSelect();renderDrawingMappingSummary();renderRoomModularUploadList();
        const g=$("gfcUploadStatus");if(g)g.textContent="No GFC docket uploaded.";
        const m=$("modularUploadStatus");if(m)m.textContent="No Modular docket uploaded for this room.";
        await renderValidationDrawings();
        const msg=$("roomMappingSaveMsg");if(msg)msg.textContent="Drawing uploads, mappings and annotations reset for this project.";
      });
      $("drawingSetTypeSelect")?.addEventListener("change",renderDocSelectors);
      $("drawingDocumentSelect")?.addEventListener("change",e=>{activeMappingDocId=e.target.value;renderDrawingSetRoomCards();});
      $("roomMappingSelect")?.addEventListener("change",()=>{populateGfcRoomSelect();renderDrawingSetRoomCards();renderDrawingMappingSummary();renderRoomModularUploadList();});
      $("gfcRoomMappingSelect")?.addEventListener("change",()=>{const map=getRoomPairMap(),boq=$("roomMappingSelect")?.value||"";if(boq){map[normalize(boq)]=$("gfcRoomMappingSelect").value;localStorage.setItem(roomPairMapKey(),JSON.stringify(map));}});
      window.suggestRoomPages=suggestPagesForMappedGfcRoom;
      $("modularPdfInput")?.addEventListener("change",e=>{
        const room=$("roomMappingSelect")?.value||"";
        if(!room){alert("Select a room before uploading its Modular docket.");e.target.value="";return;}
        uploadFiles([...e.target.files],"MODULAR",room).catch(err=>{console.error(err);alert("Could not store Modular PDFs. Check browser storage space.");});
        e.target.value="";
      });
      $("roomPageSearch")?.addEventListener("input",renderDrawingSetRoomCards);
      $("annotationTargetSelect")?.addEventListener("change",e=>{activeAnnotationTarget=e.target.value;renderValidationDrawings();});
      $("undoAnnotationBtn")?.addEventListener("click",undoAnnotation);
      $("clearAnnotationBtn")?.addEventListener("click",clearAnnotation);
      $("exportAnnotatedPdfsBtn")?.addEventListener("click",exportAnnotatedPDFs);
      renderDocSelectors();populateGfcRoomSelect();renderDocPrevNext();renderDrawingMappingSummary();renderRoomModularUploadList();
      const gfcStatus=$("gfcUploadStatus");
      if(gfcStatus)gfcStatus.textContent=docsForType("GFC").length?`${docsForType("GFC").length} current GFC PDF(s) · ${docsForType("GFC").reduce((n,d)=>n+d.pageCount,0)} pages.`:"No GFC docket uploaded.";
      const oldLoad=window.loadQueueItem;
      if(typeof oldLoad==="function") {
        window.loadQueueItem=async function(index){const result=await oldLoad(index);await renderValidationDrawings();return result;};
      }
      const oldNavigate=window.navigateWithinActiveRoom;
      if(typeof oldNavigate==="function") {
        window.navigateWithinActiveRoom=async function(direction) {
          if(direction>0 && currentSKU) {
            const room=currentSKU.room;
            const indexes=getActiveRoomQueueIndexes(room);
            if(indexes.length && indexes.every(i=>validationQueue[i].status==="Completed")) {
              renderRoomCompletionSummary(room);
              return;
            }
          }
          hideRoomCompletionSummary();
          return oldNavigate(direction);
        };
      }
      const oldSwitch=window.switchValidationRoom;
      if(typeof oldSwitch==="function") {
        window.switchValidationRoom=async function(room) {
          if(roomIsQueueComplete(room)) { hideRoomCompletionSummary(); await oldSwitch(room); renderRoomCompletionSummary(room); return; }
          hideRoomCompletionSummary();
          return oldSwitch(room);
        };
      }
      const oldRoomInit=window.initializeRoomConfiguration;
      if(typeof oldRoomInit==="function") {
        window.initializeRoomConfiguration=function(){oldRoomInit();renderDocSelectors();populateGfcRoomSelect();renderDrawingSetRoomCards();};
      }
      // Replace the old single-PDF page-card renderer without changing its legacy mapping store.
      if(typeof window.renderRoomPageCards==="function") window.renderRoomPageCards=renderDrawingSetRoomCards;
      document.addEventListener("gfc-pdf-index-ready",()=>{if(!drawingDocs.some(d=>d.type==="GFC"))renderDocSelectors();});
    } catch(error) { console.error("Drawing set initialization failed",error); }
  });

  window.renderDrawingSetRoomCards=renderDrawingSetRoomCards;
  window.suggestPagesForMappedGfcRoom=suggestPagesForMappedGfcRoom;
  window.renderValidationDrawings=renderValidationDrawings;
  window.getDrawingSetMappings=()=>JSON.parse(JSON.stringify(drawingMappings));
})();
