/* GFC Drawing Intelligence Engine
 * Combines embedded PDF text, positioned text items and OCR text. It deliberately
 * keeps the full extracted text for search/category analysis while producing a
 * separate, normalized room inventory for mapping and drawing classification.
 */
(() => {
  "use strict";
  const norm = value => String(value || "").normalize("NFKC").toUpperCase()
    .replace(/[–—−]/g, "-").replace(/[×✕]/g, "X")
    .replace(/[^A-Z0-9&+/' -]/g, " ").replace(/\s+/g, " ").trim();

  const ROOM_PATTERNS = [
    { name: "Living & Dining", re: /\bLIVING\s*(?:&|AND|\+)\s*DINING(?:\s+AREA)?\b/g, priority: 100 },
    { name: "Kitchen & Dining", re: /\bKITCHEN\s*(?:&|AND)\s*DINING(?:\s+AREA)?\b/g, priority: 100 },
    { name: "Living Hall", re: /\bLIVING\s+HALL\b/g, priority: 95 },
    { name: "Dining Area", re: /\bDINING\s+AREA\b/g, priority: 95 },
    { name: "Master Bedroom", re: /\bMASTER\s*(?:BED\s*ROOM|BEDROOM)\b/g, priority: 95 },
    { name: "Guest Bedroom", re: /\bGUEST\s*(?:BED\s*ROOM|BEDROOM)\b/g, priority: 95 },
    { name: "Bedroom", re: /\bBED\s*ROOM\s*0?\d+\b|\bBEDROOM\s*0?\d+\b|\bBED\s*0?\d+\b|\bBR\s*0?\d+\b/g, priority: 90, preserve: true },
    { name: "Room", re: /\bROOM\s*[-:#]?\s*0?\d+\b/g, priority: 85, preserve: true },
    { name: "Kitchen", re: /\bKITCHEN\b/g, priority: 80 },
    { name: "Living", re: /\bLIVING(?:\s+ROOM)?\b/g, priority: 70 },
    { name: "Dining", re: /\bDINING(?:\s+ROOM)?\b/g, priority: 70 },
    { name: "Toilet", re: /\bTOILET(?:\s*[-:#]\s*0?\d{1,2}|\s+0?[1-9](?!\s+X\s+\d+))?\b/g, priority: 75, repeat: true },
    { name: "Bathroom", re: /\bBATH\s*ROOM(?:\s*[-:#]\s*0?\d{1,2}|\s+0?[1-9](?!\s+X\s+\d+))?\b|\bBATHROOM(?:\s*[-:#]\s*0?\d{1,2}|\s+0?[1-9](?!\s+X\s+\d+))?\b/g, priority: 75, repeat: true },
    { name: "Powder Room", re: /\bPOWDER\s*ROOM\b/g, priority: 80 },
    { name: "Common Bath", re: /\bCOMMON\s*BATH(?:ROOM)?\b/g, priority: 80 },
    { name: "Guest Toilet", re: /\bGUEST\s*TOILET\b/g, priority: 80 },
    { name: "Study", re: /\bSTUDY(?:\s+ROOM)?\b/g, priority: 70 },
    { name: "Pooja", re: /\bPOOJA(?:\s+ROOM)?\b/g, priority: 70 },
    { name: "Utility", re: /\bUTILITY(?:\s+AREA)?\b/g, priority: 65 },
    { name: "Store", re: /\bSTORE(?:\s+ROOM)?\b/g, priority: 65 },
    { name: "Servant Room", re: /\bSERVANT\s*ROOM\b/g, priority: 75 },
    { name: "Laundry", re: /\bLAUNDRY(?:\s+ROOM)?\b/g, priority: 65 },
    { name: "Foyer", re: /\bFOYER\b/g, priority: 65 },
    { name: "Balcony", re: /\bBALCONY\b/g, priority: 50, ancillary: true },
    { name: "Passage", re: /\bPASSAGE\b|\bCORRIDOR\b/g, priority: 50, ancillary: true }
  ];

  function canonicalMatch(raw, rule) {
    const value = norm(raw).replace(/\s+/g, " ");
    if (rule.preserve) {
      if (/^(?:BED\s*ROOM|BEDROOM|BED|BR)\s*0?\d+$/.test(value)) {
        const n = Number(value.match(/\d+$/)[0]); return `Bedroom ${String(n).padStart(2,"0")}`;
      }
      const room = value.match(/^ROOM\s*[-:#]?\s*0?(\d+)$/);
      if (room) return `Room-${Number(room[1])}`;
    }
    if (rule.repeat) {
      const num = value.match(/(\d+)$/); return num ? `${rule.name} ${Number(num[1])}` : rule.name;
    }
    return rule.name;
  }

  function extractCandidates(text) {
    const source = norm(text);
    if (!source) return [];
    const candidates = [];
    for (const rule of ROOM_PATTERNS) {
      rule.re.lastIndex = 0;
      for (const match of source.matchAll(rule.re)) {
        const raw = match[0];
        // Do not treat a component of an explicitly combined room as a separate room.
        if ((rule.name === "Living" && /\bLIVING\s*(?:&|AND|\+)\s*DINING\b/.test(source)) ||
            (rule.name === "Dining" && /\b(?:LIVING|KITCHEN)\s*(?:&|AND|\+)\s*DINING\b/.test(source))) continue;
        candidates.push({ name: canonicalMatch(raw, rule), raw, index: match.index || 0, priority: rule.priority, ancillary: !!rule.ancillary, repeat: !!rule.repeat });
      }
    }
    // Prefer explicit composite / longer labels over overlapping shorter matches.
    candidates.sort((a,b) => b.priority-a.priority || a.index-b.index || b.raw.length-a.raw.length);
    const selected=[];
    for (const candidate of candidates) {
      const overlaps=selected.some(x => candidate.index < x.index+x.raw.length && x.index < candidate.index+candidate.raw.length);
      if (!overlaps) selected.push(candidate);
    }
    return selected.sort((a,b)=>a.index-b.index);
  }

  function buildSpatialText(items) {
    const rows=[];
    for (const item of (items||[])) {
      const str=String(item?.str||"").trim(); if(!str) continue;
      const t=item.transform||[];
      const x=Number(t[4])||0, y=Number(t[5])||0;
      const angle=Math.atan2(Number(t[1])||0,Number(t[0])||1);
      let row=rows.find(r=>Math.abs(r.y-y)<Math.max(3,Number(item.height)||6));
      if(!row){row={y,parts:[]};rows.push(row);}
      row.parts.push({x,str,angle});
    }
    return rows.sort((a,b)=>b.y-a.y).map(row=>row.parts.sort((a,b)=>a.x-b.x).map(p=>p.str).join(" ")).join("\n");
  }

  function extract(text, items=[], ocrText="") {
    const baseText=String(text||"") || buildSpatialText(items);
    const fullText=[baseText,String(ocrText||"")].filter(Boolean).join("\n");
    const baseCandidates=extractCandidates(baseText), ocrCandidates=extractCandidates(ocrText);
    const candidates=baseCandidates.slice();
    // OCR and embedded PDF text often describe the same label. Merge unique labels,
    // and for repeated generic labels (e.g. two unnumbered toilets) retain the
    // larger count from either source instead of adding the two counts together.
    const repeatNames=["Toilet","Bathroom"];
    for(const name of repeatNames){
      const baseCount=baseCandidates.filter(c=>c.name===name).length;
      const ocrCount=ocrCandidates.filter(c=>c.name===name).length;
      for(let i=baseCount;i<ocrCount;i++) candidates.push({name,raw:name,index:baseText.length+i,priority:75,repeat:true,ancillary:false});
    }
    for(const c of ocrCandidates){
      if(repeatNames.includes(c.name)) continue;
      if(!candidates.some(x=>norm(x.name)===norm(c.name))) candidates.push({...c,index:baseText.length+c.index});
    }
    candidates.sort((a,b)=>a.index-b.index);
    const counts=new Map();
    candidates.forEach(c=>counts.set(c.name,(counts.get(c.name)||0)+1));
    const names=[];
    for(const c of candidates){
      let name=c.name;
      if(c.repeat && name===c.raw.replace(/\s*\d+$/,"")) {
        const total=counts.get(name)||1;
        if(total>1){const used=names.filter(n=>n.startsWith(`${name} `)).length;name=`${name} ${used+1}`;}
      }
      if(!names.some(n=>norm(n)===norm(name))) names.push(name);
    }
    // Preserve explicit repeated unnumbered toilets/bathrooms as separate spaces.
    for(const label of ["Toilet","Bathroom"]) {
      if(names.includes(label)) {
        const count=candidates.filter(c=>c.name===label).length;
        if(count>1){names.splice(names.indexOf(label),1,...Array.from({length:count},(_,i)=>`${label} ${i+1}`));}
      }
    }
    const ancillary=names.filter(n=>/^(Balcony|Passage)$/.test(n));
    const rooms=names.filter(n=>!ancillary.includes(n));
    const elevationMatches = [...fullText.toUpperCase().matchAll(/\\b(?:ELEVATION|ELEV\\.?)\\s*(?:NO\\.?\\s*)?[-:#]?\\s*([A-Z]{1,3}\\s*[-/]\\s*[A-Z0-9]{1,3}|[A-Z0-9]{1,3})\\b/g)];
    const distinctElevations = new Set(elevationMatches.map(m => m[1].replace(/\\s+/g,"").replace(/[-/]$/,""))).size;
    const confidence=rooms.length>=3?"high":rooms.length?"medium":"low";
    return { fullText, rooms, ancillary, allLabels:names, roomCount:rooms.length, distinctElevations, confidence };
  }

  window.GfcDrawingIntelligence = Object.freeze({ extract, extractCandidates, buildSpatialText, normalize:norm });
})();
