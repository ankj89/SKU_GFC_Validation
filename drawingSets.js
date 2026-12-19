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
      const text = await page.getTextContent();
      textPages.push({ page: n, text: (text.items || []).map(x => x.str || "").join(" ") });
    }
    doc.pageIndex = textPages;
    drawingDocs.push(doc);
    return doc;
  }
  async function loadStoredState() {
    const all = await getAllRecords("documents");
    const current = all.filter(d => d.projectId === projectKey());
    drawingDocs = current;
    drawingDocs.forEach(d => { d.projectId = projectKey(); });
    try { drawingMappings = JSON.parse(localStorage.getItem(mappingKey()) || "{}"); }
    catch { drawingMappings = {}; }
    const anns = await getAllRecords("annotations");
    annotationRecords = {};
    anns.filter(a => a.projectId === projectKey()).forEach(a => annotationRecords[a.key] = a);
  }
  function saveMappings() {
    localStorage.setItem(mappingKey(), JSON.stringify(drawingMappings));
    if (typeof saveRoomMappings === "function") {
      // Legacy GFC page mapping is intentionally left intact.
    }
    const msg = $("roomMappingSaveMsg");
    if (msg) msg.textContent = "GFC and Modular docket room mappings saved in this browser.";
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
  async function renderDocPage(doc, pageNo, canvas, scale = 1.8) {
    if (!doc || !canvas) return;
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(doc.bytes.slice(0)) }).promise;
    const page = await pdf.getPage(Number(pageNo));
    const viewport = page.getViewport({ scale });
    const ctx = canvas.getContext("2d", { alpha: false });
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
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
    const mapped = new Set(mappedPages(room, doc.id));
    const fullHomePages = new Set((drawingMappings["full home"]?.[doc.id] || []).map(Number));
    const filtered = Array.from({length:doc.pageCount},(_,i)=>i+1).filter(n => {
      const text = pageText(doc,n).toLowerCase();
      return !search || `page ${n} ${doc.name} ${text}`.includes(search);
    });
    $("roomPageFilterCount") && ($("roomPageFilterCount").textContent = `${filtered.length} of ${doc.pageCount} pages`);
    container.innerHTML = filtered.map(n=>`
      <article class="room-page-card-wrap">
        <button type="button" class="room-page-card ${mapped.has(n)?"selected":""}" data-drawing-page="${n}">
          <span class="room-page-top"><b>${escapeHtml(doc.name)} · Page ${n}</b><span>${mapped.has(n)?"Mapped":"＋ Map page"}</span></span>
          <span class="room-page-text">${escapeHtml(pageText(doc,n).slice(0,240) || "No extractable text; inspect the page preview.")}</span>
        </button>
        <button type="button" class="full-home-toggle ${fullHomePages.has(n)?"active":""}" data-drawing-fullhome="${n}">
          ${fullHomePages.has(n)?"✓ Full-home · mapped to all rooms":"＋ Mark as full-home drawing"}
        </button>
      </article>`).join("") || '<div class="empty-state">No pages match this search.</div>';
    container.querySelectorAll("[data-drawing-page]").forEach(btn => btn.addEventListener("click",()=>{
      const n=Number(btn.dataset.drawingPage);
      const key=normalize(room);
      if(!drawingMappings[key]) drawingMappings[key]={};
      const pages=new Set(drawingMappings[key][doc.id]||[]);
      pages.has(n)?pages.delete(n):pages.add(n);
      drawingMappings[key][doc.id]=[...pages].sort((a,b)=>a-b);
      saveMappings(); renderDrawingSetRoomCards(); renderDrawingMappingSummary();
    }));
    container.querySelectorAll("[data-drawing-fullhome]").forEach(btn=>btn.addEventListener("click",()=>{
      const n=Number(btn.dataset.drawingFullhome);
      if(!drawingMappings["full home"])drawingMappings["full home"]={};
      const pages=new Set(drawingMappings["full home"][doc.id]||[]);
      pages.has(n)?pages.delete(n):pages.add(n);
      drawingMappings["full home"][doc.id]=[...pages].sort((a,b)=>a-b);
      saveMappings();renderDrawingSetRoomCards();renderDrawingMappingSummary();
    }));
    const previewN = filtered[0] || 1;
    const previewCanvas = $("roomPagePreviewCanvas");
    const previewTitle = $("roomPagePreviewTitle");
    if (previewTitle) previewTitle.textContent = `${type === "GFC" ? "GFC" : "Modular"} · ${doc.name} · Page ${previewN}`;
    try { await renderDocPage(doc, previewN, previewCanvas, 2.4); } catch(e) { console.warn("Room preview render failed",e); }
    container.querySelectorAll("[data-drawing-page]").forEach(btn=>btn.addEventListener("mouseenter",async()=>{
      const n=Number(btn.dataset.drawingPage);
      if(previewTitle) previewTitle.textContent=`${type==="GFC"?"GFC":"Modular"} · ${doc.name} · Page ${n}`;
      await renderDocPage(doc,n,previewCanvas,2.4);
    }));
    renderDrawingMappingSummary();
  }
  function renderDrawingMappingSummary() {
    const rooms = typeof getProjectRoomNames==="function" ? getProjectRoomNames() : [];
    const docs = drawingDocs;
    const mappedRoomCount = rooms.filter(r=>docs.some(d=>mappedPages(r,d.id).length)).length;
    const pageCount = docs.reduce((sum,d)=>sum+mappedPages($("roomMappingSelect")?.value,d.id).length,0);
    const el=$("roomMappingSummary");
    if(el) el.textContent=`${mappedRoomCount} of ${rooms.length} rooms mapped · ${pageCount} page(s) for selected room`;
    const tags=$("roomMappedTags");
    if(tags) tags.innerHTML=docs.map(d=>mappedPages($("roomMappingSelect")?.value,d.id).map(n=>`<span class="mapping-tag">${d.type} · ${escapeHtml(d.name)} · p.${n}</span>`).join("")).join("") || '<span class="muted-note">No pages mapped yet.</span>';
  }
  function escapeHtml(s) { return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  function roomDocs(type, room=currentSKU?.room) {
    const docs = docsForType(type);
    return docs.map(d=>{
      if(type==="MODULAR" && d.roomName && normalize(d.roomName)===normalize(room))
        return {doc:d,pages:Array.from({length:d.pageCount},(_,i)=>i+1)};
      return {doc:d,pages:mappedPages(room,d.id)};
    }).filter(x=>x.pages.length);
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
      const total=$("totalPages"); if(total) total.textContent=`${pages.length} mapped`;
      const ann=$("gfcAnnotationCanvas"); setupAnnotationCanvas(ann,gfcPick.doc.id,activeGfcPage);
    } else {
      const c=$("pdfCanvas"); if(c){const ctx=c.getContext("2d");ctx.clearRect(0,0,c.width,c.height);}
    }
    renderModularValidationTiles(mod);
    renderDocSelectForValidation("GFC",gfc);

  }
  async function renderModularValidationTiles(modDocs) {
    const host=$("modularValidationThumbnails");
    const canvas=$("modularValidationCanvas");
    const label=$("modularValidationPageLabel");
    if(!host||!canvas)return;
    const entries=[];
    modDocs.forEach(({doc,pages})=>pages.forEach(page=>entries.push({doc,page})));
    if(!entries.length) {
      host.innerHTML='<div class="muted-note">No Modular pages uploaded for this room.</div>';
      label.textContent="No pages uploaded for this room";
      canvas.width=1;canvas.height=1;
      $("modularAnnotationCanvas")?.getContext("2d")?.clearRect(0,0,1,1);
      return;
    }
    if(!entries.some(x=>x.doc.id===activeModularDocId&&x.page===activeModularPage)) {
      activeModularDocId=entries[0].doc.id;activeModularPage=entries[0].page;
    }
    host.innerHTML="";
    for(const entry of entries) {
      const tile=document.createElement("button");
      tile.type="button";
      tile.className="modular-page-tile"+(entry.doc.id===activeModularDocId&&entry.page===activeModularPage?" active":"");
      tile.innerHTML=`<span>${escapeHtml(entry.doc.name)} · Page ${entry.page}</span><canvas></canvas>`;
      host.appendChild(tile);
      const thumb=tile.querySelector("canvas");
      await renderDocPage(entry.doc,entry.page,thumb,0.38);
      tile.addEventListener("click",async()=>{
        activeModularDocId=entry.doc.id;activeModularPage=entry.page;
        host.querySelectorAll(".modular-page-tile").forEach(el=>el.classList.remove("active"));
        tile.classList.add("active");
        label.textContent=`${entry.doc.name} · Page ${entry.page} / ${entry.doc.pageCount}`;
        await renderDocPage(entry.doc,entry.page,canvas,1.65);
        setupAnnotationCanvas($("modularAnnotationCanvas"),entry.doc.id,entry.page);
      });
    }
    const active=entries.find(x=>x.doc.id===activeModularDocId&&x.page===activeModularPage)||entries[0];
    label.textContent=`${active.doc.name} · Page ${active.page} / ${active.doc.pageCount}`;
    await renderDocPage(active.doc,active.page,canvas,1.65);
    setupAnnotationCanvas($("modularAnnotationCanvas"),active.doc.id,active.page);
    host.querySelectorAll(".modular-page-tile").forEach((tile,i)=>tile.classList.toggle("active",entries[i].doc.id===active.doc.id&&entries[i].page===active.page));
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
    for(const file of files) {
      if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf"))continue;
      const doc=await persistDocument(file,type);
      doc.projectId=projectKey();
      if(type==="MODULAR") doc.roomName=roomName;
      await storeRecord("documents",doc);
    }
    if(type==="GFC") renderDocSelectors();
    else renderRoomModularUploadList(roomName);
    const status=type==="GFC"?$("gfcUploadStatus"):$("modularUploadStatus");
    if(status)status.textContent=type==="GFC"
      ? `${docsForType(type).length} GFC PDF docket(s) stored for this project.`
      : `${docsForType(type).filter(d=>normalize(d.roomName)===normalize(roomName)).length} Modular PDF(s) stored for ${roomName}.`;
    await renderValidationDrawings();
  }
  function renderRoomModularUploadList(roomName=$("roomMappingSelect")?.value||"") {
    const host=$("roomModularUploadList"); if(!host)return;
    const docs=docsForType("MODULAR").filter(d=>normalize(d.roomName)===normalize(roomName));
    host.innerHTML=docs.length?docs.map(d=>`<div class="room-modular-upload-item"><span>${escapeHtml(d.name)} · ${d.pageCount} pages</span></div>`).join(""):'<span class="muted-note">No Modular docket uploaded for this room.</span>';
    const status=$("modularUploadStatus");
    if(status)status.textContent=docs.length?`${docs.length} PDF(s) · ${docs.reduce((n,d)=>n+d.pageCount,0)} pages uploaded for ${roomName}.`:"No Modular docket uploaded for this room.";
  }
  function renderDocPrevNext() {
    $("modularPrevPageBtn")?.addEventListener("click",()=>stepModular(-1));
    $("modularNextPageBtn")?.addEventListener("click",()=>stepModular(1));
    ["prevPageBtn","nextPageBtn"].forEach((id)=>{
      const old=$(id); if(!old)return;
      const fresh=old.cloneNode(true); old.replaceWith(fresh);
      fresh.addEventListener("click",()=>stepGfc(id==="prevPageBtn"?-1:1));
    });
  }
  function stepGfc(dir) {
    const d=drawingDocs.find(x=>x.id===activeGfcDocId);if(!d)return;
    const pages=mappedPages(currentSKU?.room,d.id),i=pages.indexOf(activeGfcPage);
    activeGfcPage=pages[i+dir]||activeGfcPage;renderValidationDrawings();
  }
  function stepModular(dir) {
    const d=drawingDocs.find(x=>x.id===activeModularDocId);if(!d)return;
    const pages=mappedPages(currentSKU?.room,d.id),i=pages.indexOf(activeModularPage);
    activeModularPage=pages[i+dir]||activeModularPage;renderValidationDrawings();
  }

  document.addEventListener("DOMContentLoaded",async()=>{
    try {
      await loadStoredState();
      $("gfcPdfInput")?.addEventListener("change",e=>uploadFiles([...e.target.files],"GFC").catch(err=>{console.error(err);alert("Could not store GFC PDFs. Check browser storage space.");}));
      $("drawingSetTypeSelect")?.addEventListener("change",renderDocSelectors);
      $("drawingDocumentSelect")?.addEventListener("change",e=>{activeMappingDocId=e.target.value;renderDrawingSetRoomCards();});
      $("roomMappingSelect")?.addEventListener("change",()=>{renderDrawingSetRoomCards();renderDrawingMappingSummary();renderRoomModularUploadList();});
      $("modularPdfInput")?.addEventListener("change",e=>{
        const room=$("roomMappingSelect")?.value||"";
        uploadFiles([...e.target.files],"MODULAR",room).catch(err=>{console.error(err);alert("Could not store Modular PDFs. Check browser storage space.");});
        e.target.value="";
      });
      $("roomPageSearch")?.addEventListener("input",renderDrawingSetRoomCards);
      $("annotationTargetSelect")?.addEventListener("change",e=>{activeAnnotationTarget=e.target.value;renderValidationDrawings();});
      $("undoAnnotationBtn")?.addEventListener("click",undoAnnotation);
      $("clearAnnotationBtn")?.addEventListener("click",clearAnnotation);
      $("exportAnnotatedPdfsBtn")?.addEventListener("click",exportAnnotatedPDFs);
      renderDocSelectors();renderDocPrevNext();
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
        window.initializeRoomConfiguration=function(){oldRoomInit();renderDocSelectors();renderDrawingSetRoomCards();};
      }
      // Replace the old single-PDF page-card renderer without changing its legacy mapping store.
      if(typeof window.renderRoomPageCards==="function") window.renderRoomPageCards=renderDrawingSetRoomCards;
      document.addEventListener("gfc-pdf-index-ready",()=>{if(!drawingDocs.some(d=>d.type==="GFC"))renderDocSelectors();});
    } catch(error) { console.error("Drawing set initialization failed",error); }
  });

  window.renderDrawingSetRoomCards=renderDrawingSetRoomCards;
  window.renderValidationDrawings=renderValidationDrawings;
  window.getDrawingSetMappings=()=>JSON.parse(JSON.stringify(drawingMappings));
})();
