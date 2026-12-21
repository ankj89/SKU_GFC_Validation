// ============================================================
// ROOM CONFIGURATION + SITE REFERENCES
// Integrates with the original Project Master, PDF Viewer,
// Drawing Knowledge, SKU Queue, Checklist, and Reports modules.
// ============================================================

let roomPageMappings = {};
let siteReportChunks = [];
let siteReportFileName = "";
let roomSitePhotos = {};
let activeSitePhotoUrls = [];

function roomMappingStorageKey() {
    const projectId = document.getElementById("gfcIdInput")?.value?.trim() || "unsaved-project";
    return "gfc-room-map::" + projectId;
}

function getMappedPagesForRoom(roomName) {
    const key = normalizeRoomMapName(roomName);
    const entry = roomPageMappings[key] || roomPageMappings[roomName] || [];
    const fullHome = roomPageMappings["full home"] || roomPageMappings["FULL HOME"] || [];
    return [...new Set([...(entry || []).map(Number), ...fullHome.map(Number)].filter(n => n > 0))].sort((a,b) => a-b);
}

function getFullHomePages() {
    const entry = roomPageMappings["full home"] || roomPageMappings["FULL HOME"] || [];
    return [...new Set((entry || []).map(Number).filter(n => n > 0))].sort((a,b) => a-b);
}
function isFullHomePage(pageNumber) {
    return getFullHomePages().includes(Number(pageNumber));
}
function setFullHomePage(pageNumber, enabled) {
    const page = Number(pageNumber);
    const pages = new Set(getFullHomePages());
    if (enabled) pages.add(page); else pages.delete(page);
    roomPageMappings["full home"] = [...pages].sort((a,b) => a-b);
    // Keep full-home mapping separate; room page lookup unions it in.
    // This preserves any independent room-level mapping if the QS later unmarks it.
    saveRoomMappings();
}


// Validation view page boundary: only QS-mapped pages for the active SKU room.
function getValidationAllowedPages() {
    if (!currentSKU) return [];
    return getMappedPagesForRoom(currentSKU.room);
}

function isValidationViewActive() {
    const section = document.getElementById("validationSection");
    return !!section && !section.classList.contains("hidden");
}

function isValidationPageAllowed(pageNumber) {
    if (!isValidationViewActive() || !currentSKU) return true;
    const allowed = getValidationAllowedPages();
    return allowed.includes(Number(pageNumber));
}

async function applyValidationRoomPageFilter() {
    if (!isValidationViewActive() || !currentSKU) return;

    const allowed = getValidationAllowedPages();
    const thumbnails = document.querySelectorAll("#thumbnailPanel .thumbnail");
    thumbnails.forEach(node => {
        const pageNo = Number(node.dataset.page);
        node.classList.toggle("room-page-excluded", !allowed.includes(pageNo));
        node.setAttribute("aria-hidden", allowed.includes(pageNo) ? "false" : "true");
    });

    const prev = document.getElementById("prevPageBtn");
    const next = document.getElementById("nextPageBtn");
    const empty = document.getElementById("roomPageFilterEmpty");
    const canvas = document.getElementById("pdfCanvas");

    if (!allowed.length) {
        if (prev) prev.disabled = true;
        if (next) next.disabled = true;
        if (canvas) canvas.style.display = "none";
        const host = document.querySelector(".pdf-scroll-container");
        if (host && !empty) {
            const msg = document.createElement("div");
            msg.id = "roomPageFilterEmpty";
            msg.className = "room-page-filter-empty";
            msg.textContent = `No GFC pages mapped to ${currentSKU.room}. Return to Room Configuration and select the relevant pages.`;
            host.appendChild(msg);
        } else if (empty) {
            empty.textContent = `No GFC pages mapped to ${currentSKU.room}. Return to Room Configuration and select the relevant pages.`;
        }
        const indicator = document.getElementById("totalPages");
        if (indicator) indicator.textContent = "0 mapped";
        return;
    }

    if (empty) empty.remove();
    if (canvas) canvas.style.display = "";

    const current = Number(document.getElementById("currentPage")?.textContent || 0);
    let target = current;
    if (!allowed.includes(current)) target = allowed[0];

    if (typeof renderPage === "function" && target > 0) {
        currentPageNumber = target;
        await renderPage(target);
    }

    const currentIndex = allowed.indexOf(target);
    if (prev) prev.disabled = currentIndex <= 0;
    if (next) next.disabled = currentIndex < 0 || currentIndex >= allowed.length - 1;

    const indicator = document.getElementById("totalPages");
    if (indicator) indicator.textContent = `${allowed.length} mapped`;
}

function getAdjacentMappedPage(direction) {
    const allowed = getValidationAllowedPages();
    if (!allowed.length) return null;
    const index = allowed.indexOf(Number(currentPageNumber));
    if (index < 0) return direction > 0 ? allowed[0] : allowed[allowed.length - 1];
    return allowed[index + direction] || null;
}

function normalizeRoomMapName(value) {
    return String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function getProjectRoomNames() {
    if (!projectMaster?.rooms) return [];
    return Object.keys(projectMaster.rooms).filter(x => x !== "FULL HOME");
}

function loadRoomMappings() {
    try {
        const saved = JSON.parse(localStorage.getItem(roomMappingStorageKey()) || "{}");
        roomPageMappings = saved && typeof saved === "object" ? saved : {};
    } catch {
        roomPageMappings = {};
    }
}

function saveRoomMappings() {
    localStorage.setItem(roomMappingStorageKey(), JSON.stringify(roomPageMappings));
    const msg = document.getElementById("roomMappingSaveMsg");
    if (msg) msg.textContent = "Room-to-page mapping saved in this browser.";
}

function initializeRoomConfiguration() {
    if (!projectMaster) {
        alert("Save the Project Master first.");
        return;
    }
    loadRoomMappings();
    populateRoomMappingDropdown();
    renderRoomPageCards();
    renderRoomMappingSummary();
}

function populateRoomMappingDropdown() {
    const select = document.getElementById("roomMappingSelect");
    if (!select) return;
    const rooms = getProjectRoomNames();
    const previous = select.value;
    select.innerHTML = "";
    rooms.forEach(room => {
        const option = document.createElement("option");
        option.value = room;
        option.textContent = room;
        select.appendChild(option);
    });
    if (rooms.includes(previous)) select.value = previous;
    renderRoomPageCards();
    renderSiteReferenceForSelectedRoom();
    if (isValidationViewActive() && currentSKU) applyValidationRoomPageFilter();
}

function getSelectedMappingRoom() {
    return document.getElementById("roomMappingSelect")?.value || "";
}

function renderRoomPageCards() {
    const container = document.getElementById("roomPageCards");
    const title = document.getElementById("roomPageMappingTitle");
    if (!container) return;
    const room = getSelectedMappingRoom();
    if (title) title.textContent = room ? `GFC page mapping for ${room}` : "Upload drawing PDFs to start mapping";
    if (!isGFCPageIndexReady()) {
        container.innerHTML = '<div class="empty-state">Upload the GFC PDF below. Extracted page details will appear here.</div>';
        renderRoomMappingSummary();
        return;
    }
    const pages = getGFCPageIndex();
    const mapped = new Set(getMappedPagesForRoom(room));
    const search = (document.getElementById("roomPageSearch")?.value || "").trim().toLowerCase();
    const rows = pages.map(page => ({...page, identified: getConciseDrawingIdentification(page)}));
    const filtered = rows.filter(page => {
        const haystack = `page ${page.page} ${page.text || ""} ${page.identified.room} ${page.identified.category}`.toLowerCase();
        return !search || haystack.includes(search);
    });
    const count = document.getElementById("roomPageFilterCount");
    if (count) count.textContent = search ? `${filtered.length} of ${pages.length} pages` : `${pages.length} pages`;
    container.innerHTML = `
      <table class="gfc-page-mapping-table">
        <thead><tr><th>GFC Page</th><th>Room name (extracted)</th><th>Category name (extracted)</th><th>Map to ${escapeRoomHtml(room || "room")}</th></tr></thead>
        <tbody>${filtered.map(page => {
            const pageNo = Number(page.page);
            const selected = mapped.has(pageNo);
            const fullHome = isFullHomePage(pageNo);
            const roomName = fullHome ? "Full-home drawing" : page.identified.room;
            return `<tr class="${selected ? "mapped" : ""}">
              <td><button type="button" class="gfc-page-open-link" data-open-gfc-page="${pageNo}">Page ${pageNo} ↗</button></td>
              <td>${escapeRoomHtml(roomName)}</td>
              <td>${escapeRoomHtml(page.identified.category)}</td>
              <td><label class="gfc-map-checkbox"><input type="checkbox" data-map-gfc-page="${pageNo}" ${selected ? "checked" : ""}> Map</label></td>
            </tr>`;
        }).join("") || '<tr><td colspan="4">No pages match this search.</td></tr>'}</tbody>
      </table>`;

    container.querySelectorAll("[data-map-gfc-page]").forEach(input => {
        input.addEventListener("change", () => {
            const page = Number(input.dataset.mapGfcPage);
            const roomKey = normalizeRoomMapName(room);
            if (!roomPageMappings[roomKey]) roomPageMappings[roomKey] = [];
            const current = new Set(roomPageMappings[roomKey].map(Number));
            if (input.checked) current.add(page); else current.delete(page);
            roomPageMappings[roomKey] = [...current].sort((a,b) => a-b);
            saveRoomMappings();
            renderRoomPageCards();
            renderRoomMappingSummary();
        });
    });
    container.querySelectorAll("[data-open-gfc-page]").forEach(button => {
        button.addEventListener("click", () => openGFCPageModal(Number(button.dataset.openGfcPage)));
    });
    renderRoomMappingSummary();
}

function getConciseDrawingIdentification(pageOrText) {
    const page = typeof pageOrText === "object" && pageOrText ? pageOrText : {text:String(pageOrText || ""), textItems:[]};
    const raw = String(page.text || "").replace(/\s+/g, " ").trim();
    if (!raw) return { room: "Room not identified", category: "Category not identified" };

    // Use PDF text positions to reconstruct visual reading order before matching.
    const items = (page.textItems || []).filter(item => String(item.text || "").trim());
    const lines = [];
    items.sort((a,b) => Number(b.y || 0) - Number(a.y || 0) || Number(a.x || 0) - Number(b.x || 0)).forEach(item => {
        const y = Number(item.y || 0);
        let line = lines.find(entry => Math.abs(entry.y - y) <= 3.5);
        if (!line) { line = {y, items:[]}; lines.push(line); }
        line.items.push(item);
    });
    const visualLines = lines.sort((a,b) => b.y-a.y).map(line => line.items.sort((a,b)=>a.x-b.x).map(item=>item.text).join(" ").replace(/\s+/g," ").trim());
    const searchable = [raw, ...visualLines].join(" | ");
    const normalized = normalizeRoomMapName(searchable);
    const roomNames = getProjectRoomNames().filter(name => name !== "FULL HOME");
    const aliases = [
        ["Living", /\b(living\s*(room)?|lounge)\b/i],
        ["Dining", /\b(dining\s*(room)?|dining area)\b/i],
        ["Kitchen", /\b(kitchen|pantry)\b/i],
        ["Passage", /\b(passage|corridor|lobby)\b/i],
        ["Foyer", /\b(foyer|entrance lobby)\b/i],
        ["Common Bath", /\b(common\s*bath(room)?|common\s*toilet)\b/i],
        ["BR2 Bath", /\b(br\s*2\s*bath|bedroom\s*2\s*bath|bathroom\s*2)\b/i],
        ["Balcony", /\b(balcony|deck)\b/i],
        ["Utility", /\b(utility|wash area)\b/i]
    ];
    let room = roomNames.find(name => {
        const key = normalizeRoomMapName(name);
        return key && (` ${normalized} `).includes(` ${key} `);
    });
    if (!room) {
        for (const [name, pattern] of aliases) if (pattern.test(searchable)) { room = name; break; }
    }
    if (!room) {
        const bed = searchable.match(/\b(?:master\s*bedroom|bed\s*room|bedroom|bed)\s*[-#:]?\s*0?(\d+)\b/i);
        if (bed) room = `Bedroom-${Number(bed[1])}`;
        else if (/\bmaster\s*bedroom\b/i.test(searchable)) room = "Bedroom-1";
    }

    const categoryRules = [
        ["False Ceiling", /\b(false\s*ceiling|pop\s*ceiling|gypsum\s*ceiling|ceiling\s*bulkhead|ceiling\s*groove)\b/i],
        ["Electrical", /\b(electrical|switch\s*board|switch\s*point|light\s*point|power\s*point|socket|wiring|conduit|db\s*box)\b/i],
        ["Lighting", /\b(lighting|downlight|spotlight|track\s*light|profile\s*light|cove\s*light|chandelier)\b/i],
        ["Plumbing", /\b(plumbing|water\s*supply|drainage|cp\s*fitting|sanitary|basin|faucet|shower|wc\b|toilet\s*fixture)\b/i],
        ["Flooring", /\b(flooring|floor\s*tile|vitrified|marble|granite\s*floor|skirting|wooden\s*floor)\b/i],
        ["Carpentry", /\b(carpentry|wardrobe|shutter|plywood|mdf|hdh(mr|w)|drawer|loft|cabinet|kitchen\s*unit|modular\s*kitchen)\b/i],
        ["Painting", /\b(painting|emulsion|texture\s*paint|putty|primer|polish|wall\s*paint)\b/i],
        ["Civil", /\b(civil|demolition|brick\s*wall|block\s*wall|plaster|punning|masonry|wall\s*niche|waterproofing|granite\s*platform)\b/i],
        ["Glass & Mirror", /\b(mirror|glass\s*partition|toughened\s*glass|glass\s*door)\b/i],
        ["HVAC", /\b(ac\s*provision|air\s*condition|hvac|vrv|vrf|split\s*ac)\b/i]
    ];
    const explicitCategory = searchable.match(/\b(?:category|trade|discipline)\s*[:\-]\s*(civil|electrical|plumbing|painting|carpentry|false\s*ceiling|flooring|lighting|hvac)\b/i);
    let category = explicitCategory ? explicitCategory[1].replace(/\s+/g," ") : "";
    if (category) category = category.replace(/\b\w/g, c => c.toUpperCase());
    if (!category) {
        const scored = categoryRules.map(([name, pattern]) => ({name, hits:(searchable.match(new RegExp(pattern.source, "gi")) || []).length})).filter(x=>x.hits>0).sort((a,b)=>b.hits-a.hits);
        category = scored[0]?.name || "Category not identified";
    }
    return {room: room || "Room not identified", category};
}

let gfcPageModalRenderQueue = Promise.resolve();
let gfcPageModalRequestId = 0;
async function openGFCPageModal(pageNumber) {
    const modal = document.getElementById("gfcPageModal");
    const canvas = document.getElementById("gfcPageModalCanvas");
    const title = document.getElementById("gfcPageModalTitle");
    if (!modal || !canvas) return;
    const requestId = ++gfcPageModalRequestId;
    title.textContent = `GFC Drawing · Page ${pageNumber}`;
    modal.classList.remove("hidden");
    gfcPageModalRenderQueue = gfcPageModalRenderQueue.catch(() => {}).then(async () => {
        if (requestId !== gfcPageModalRequestId) return;
        try {
            await renderGFCPagePreview(pageNumber, canvas);
        } catch (error) {
            console.error("Unable to open GFC page", error);
            if (requestId === gfcPageModalRequestId) title.textContent = `GFC Drawing · Page ${pageNumber} (render failed)`;
        }
    });
    await gfcPageModalRenderQueue;
}

function suggestRoomPages() {
    const room = getSelectedMappingRoom();
    if (!room || !isGFCPageIndexReady()) return;
    const normalized = normalizeRoomMapName(room);
    const terms = [normalized];
    const bed = normalized.match(/^bedroom\s+(\d+)$/);
    if (bed) terms.push("bed " + bed[1], "bedroom 0" + bed[1]);
    const hits = getGFCPageIndex().filter(page => {
        const text = normalizeRoomMapName(page.text);
        return terms.some(term => term && text.includes(term));
    }).map(page => Number(page.page));
    const key = normalizeRoomMapName(room);
    const existing = new Set(getMappedPagesForRoom(room));
    hits.forEach(n => existing.add(n));
    roomPageMappings[key] = [...existing].sort((a,b) => a-b);
    saveRoomMappings();
    renderRoomPageCards();
    renderRoomMappingSummary();
    const msg = document.getElementById("roomMappingSaveMsg");
    if (msg) msg.textContent = `${hits.length} suggested page(s) added for ${room}. Review and unmap unrelated pages.`;
}

function renderRoomMappingSummary() {
    const room = getSelectedMappingRoom();
    const container = document.getElementById("roomMappedTags");
    if (container) {
        const pages = getMappedPagesForRoom(room);
        container.innerHTML = pages.length
            ? pages.map(n => `<span class="mapping-tag">Page ${n}</span>`).join("")
            : '<span class="muted-note">No pages mapped to this room yet.</span>';
    }
    const summary = document.getElementById("roomMappingSummary");
    if (summary) {
        const rooms = getProjectRoomNames();
        const mappedRooms = rooms.filter(name => getMappedPagesForRoom(name).length);
        summary.textContent = `${mappedRooms.length} of ${rooms.length} rooms mapped · ${getMappedPagesForRoom(room).length} page(s) for selected room`;
    }
}

function escapeRoomHtml(value) {
    return String(value || "").replace(/[&<>"']/g, ch => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
}


function normalizeInsightCell(value) {
    return String(value || "").replace(/\s+/g, " ").replace(/[•·]\s*/g, " ").trim();
}

async function extractSiteInsightsSection(pdf) {
    const pages = [];
    let inInsights = false;
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        const items = (content.items || []).filter(item => (item.str || "").trim());
        const pageText = items.map(item => item.str).join(" ").replace(/\s+/g, " ");
        if (/Insights\s*\(\s*Design\s*,?\s*Cost\s*,?\s*Execution\s*\)/i.test(pageText)) inInsights = true;
        if (inInsights && /Society\s*&\s*Work\s*Environment\s*Constraints/i.test(pageText)) break;
        if (inInsights) pages.push({ pageNo, items });
    }

    const records = [];
    let activeRoom = "";
    let current = null;
    const pushCurrent = () => {
        if (!current) return;
        const record = {
            room: activeRoom || "Society & Work Environment",
            insight: normalizeInsightCell(current.insight),
            type: normalizeInsightCell(current.type),
            category: normalizeInsightCell(current.category),
            remarks: normalizeInsightCell(current.remarks),
            sourcePage: current.sourcePage
        };
        if (record.insight || record.type || record.category || record.remarks) records.push(record);
        current = null;
    };

    const roomHeading = text => {
        const clean = normalizeInsightCell(text).replace(/:$/, "");
        return /^(Society\s*&\s*Work\s*Environment|Living Room|Kitchen|Bedroom\s*\d+|Bathroom\s*\d+|Balcony)$/i.test(clean)
            ? clean.replace(/\s+/g, " ")
            : "";
    };

    for (const pageInfo of pages) {
        // PDF.js coordinates are converted into visual text lines, top to bottom.
        const lines = [];
        for (const item of pageInfo.items) {
            const x = Number(item.transform?.[4] || 0);
            const y = Number(item.transform?.[5] || 0);
            let line = lines.find(entry => Math.abs(entry.y - y) < 2.8);
            if (!line) {
                line = { y, parts: [] };
                lines.push(line);
            }
            line.parts.push({ x, text: item.str || "" });
        }
        lines.sort((a,b) => b.y - a.y);
        for (const line of lines) {
            line.parts.sort((a,b) => a.x - b.x);
            const fullLine = normalizeInsightCell(line.parts.map(part => part.text).join(" "));
            if (!fullLine) continue;

            const heading = roomHeading(fullLine);
            if (heading) {
                pushCurrent();
                activeRoom = heading;
                continue;
            }
            if (/^(SNo|Insight|Type|Category|Remarks)$/i.test(fullLine)) continue;

            const first = line.parts[0];
            const firstText = normalizeInsightCell(first?.text);
            const isSerial = first && first.x < 82 && /^\d{1,2}$/.test(firstText);
            if (isSerial) {
                pushCurrent();
                current = { insight: "", type: "", category: "", remarks: "", sourcePage: pageInfo.pageNo };
            }
            if (!current) continue;

            for (const part of line.parts) {
                const value = normalizeInsightCell(part.text);
                if (!value || /^\d{1,2}$/.test(value) && part.x < 82) continue;
                if (part.x < 80) continue;
                if (part.x < 360) current.insight += (current.insight ? " " : "") + value;
                else if (part.x < 465) current.type += (current.type ? " " : "") + value;
                else if (part.x < 630) current.category += (current.category ? " " : "") + value;
                else current.remarks += (current.remarks ? " " : "") + value;
            }
        }
    }
    pushCurrent();
    return records;
}

async function handleSiteReportUpload(file) {
    if (!file) return;
    const status = document.getElementById("siteReportStatus");
    try {
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const insights = await extractSiteInsightsSection(pdf);
        siteReportChunks = insights;
        siteReportFileName = file.name;
        if (status) status.textContent = `${file.name} · ${insights.length} insight(s) extracted from the Insights section only`;
        renderSiteReferenceForSelectedRoom();
        renderSiteReferenceForCurrentRoom();
    } catch (error) {
        console.error("Site report Insights extraction failed", error);
        if (status) status.textContent = "Could not extract the Insights section. Check that the PDF contains selectable text.";
    }
}

function getRoomReportChunks(roomName) {
    const room = normalizeRoomMapName(roomName);
    if (!room) return [];
    return siteReportChunks.filter(record =>
        normalizeRoomMapName(record.room) === room ||
        normalizeRoomMapName(record.room) === "society & work environment"
    );
}

function renderReportInsights(roomName, targetId) {
    const target = document.getElementById(targetId);
    if (!target) return;
    if (!siteReportFileName) {
        target.innerHTML = '<span class="muted-note">No site report uploaded.</span>';
        return;
    }
    const records = getRoomReportChunks(roomName);
    if (!records.length) {
        target.innerHTML = '<div class="site-report-warning">No Insights were identified for this room in the uploaded report.</div>';
        return;
    }
    const society = records.filter(record => normalizeRoomMapName(record.room) === "society & work environment");
    const roomRecords = records.filter(record => normalizeRoomMapName(record.room) !== "society & work environment");
    const renderRecord = record => `<article class="site-insight">
      <p>${escapeRoomHtml(record.insight || "Insight not identified")}</p>
      <div class="site-insight-meta"><span><b>Type:</b> ${escapeRoomHtml(record.type || "Not identified")}</span>
      <span><b>Category:</b> ${escapeRoomHtml(record.category || "Not identified")}</span></div>
      ${record.remarks ? `<p class="site-insight-remarks"><b>Remarks:</b> ${escapeRoomHtml(record.remarks)}</p>` : ""}
      <small>Source report · Page ${record.sourcePage}</small>
    </article>`;
    target.innerHTML =
        (society.length ? `<h5>Society & Work Environment</h5>${society.map(renderRecord).join("")}` : "") +
        (roomRecords.length ? `<h5>${escapeRoomHtml(roomName)} insights</h5>${roomRecords.map(renderRecord).join("")}` : "");
}

function handleSitePhotos(files) {
    const room = getSelectedMappingRoom() || currentSKU?.room || "";
    if (!room) {
        alert("Select a room before uploading site photographs.");
        return;
    }
    if (!roomSitePhotos[room]) roomSitePhotos[room] = [];
    [...files].forEach(file => {
        if (!file.type.startsWith("image/")) return;
        roomSitePhotos[room].push({
            name: file.name,
            url: URL.createObjectURL(file)
        });
    });
    renderSitePhotos(room, "sitePhotosGallery");
    renderSiteReferenceForCurrentRoom();
}

function renderSitePhotos(roomName, targetId) {
    const target = document.getElementById(targetId);
    if (!target) return;
    const photos = roomSitePhotos[roomName] || [];
    target.innerHTML = photos.length ? photos.map((photo, index) => `
        <div class="site-photo-card">
            <img src="${photo.url}" alt="${escapeRoomHtml(photo.name)}" data-site-photo="${index}" data-room="${escapeRoomHtml(roomName)}">
            <div class="site-photo-name" title="${escapeRoomHtml(photo.name)}">${escapeRoomHtml(photo.name)}</div>
        </div>`).join("") : '<span class="muted-note">No site photographs uploaded for this room.</span>';
    target.querySelectorAll("[data-site-photo]").forEach(image => {
        image.addEventListener("click", () => openSitePhoto(image.src, image.alt));
    });
}

function renderSiteReferenceForSelectedRoom() {
    const room = getSelectedMappingRoom();
    renderReportInsights(room, "siteReportInsights");
    renderSitePhotos(room, "sitePhotosGallery");
}

function renderSiteReferenceForCurrentRoom() {
    const room = currentSKU?.room || "";
    const label = document.getElementById("siteReferenceRoomName");
    if (label) label.textContent = room || "—";
    renderReportInsights(room, "validationSiteReportInsights");
    renderSitePhotos(room, "validationSitePhotos");
}

function openSitePhoto(src, name) {
    const modal = document.getElementById("sitePhotoModal");
    const image = document.getElementById("sitePhotoModalImage");
    const title = document.getElementById("sitePhotoModalTitle");
    if (!modal || !image) return;
    image.src = src;
    image.alt = name || "Site photograph";
    if (title) title.textContent = name || "Site photograph";
    modal.classList.remove("hidden");
}

let roomMappingMode = "all";

function renderValidationRoomSidebar() {
    const host = document.getElementById("validationRoomList");
    if (!host || !projectMaster?.validationQueue) return;
    const rooms = getProjectRoomNames();
    const activeRoom = currentSKU?.room || "";
    const projectId = document.getElementById("validationProjectId");
    if (projectId) projectId.textContent = document.getElementById("gfcIdInput")?.value || "";
    host.innerHTML = rooms.map(room => {
        const items = projectMaster.validationQueue.filter(item => item.room === room);
        const completed = items.filter(item => item.status === "Completed").length;
        const active = room === activeRoom;
        return `<button type="button" class="validation-room-item ${active ? "active" : ""}" data-validation-room="${escapeRoomHtml(room)}">
          <span>${escapeRoomHtml(room)}<small class="room-done">${completed === items.length && items.length ? "Completed" : `${completed} / ${items.length} completed`}</small></span>
          <span class="room-count">${items.length} SKUs</span>
        </button>`;
    }).join("");
    host.querySelectorAll("[data-validation-room]").forEach(button => {
        button.addEventListener("click", () => {
            if (typeof switchValidationRoom === "function") switchValidationRoom(button.dataset.validationRoom);
        });
    });
}

function setRoomMappingMode(mode) {
    roomMappingMode = mode;
    document.getElementById("mapAllRoomsMode")?.classList.toggle("active", mode === "all");
    document.getElementById("oneRoomMode")?.classList.toggle("active", mode === "single");
    const next = document.getElementById("nextMappingRoomBtn");
    if (next) next.hidden = mode !== "single";
}

function moveToNextMappingRoom() {
    const select = document.getElementById("roomMappingSelect");
    if (!select || !select.options.length) return;
    const nextIndex = Math.min(select.selectedIndex + 1, select.options.length - 1);
    select.selectedIndex = nextIndex;
    select.dispatchEvent(new Event("change"));
}

function showRoomConfiguration() {
    initializeRoomConfiguration();
    document.getElementById("projectSetupSection")?.classList.add("hidden");
    document.getElementById("boqReviewSection")?.classList.add("hidden");
    document.getElementById("roomConfigSection")?.classList.remove("hidden");
    document.getElementById("validationSection")?.classList.add("hidden");
    document.getElementById("reportsSection")?.classList.add("hidden");
    setWorkflowStep("room");
}

function continueToGFCValidation() {
    if (!projectMaster?.validationQueue?.length) {
        alert("Save the Project Master before continuing.");
        return;
    }
    if (!hasPDFLoaded()) {
        alert("Upload the GFC Drawing PDF before continuing.");
        return;
    }
    document.getElementById("roomConfigSection")?.classList.add("hidden");
    document.getElementById("validationSection")?.classList.remove("hidden");
    document.getElementById("reportsSection")?.classList.add("hidden");
    setWorkflowStep("validation");
    if (typeof initializeValidationQueue === "function") {
        initializeValidationQueue();
    }
    renderSiteReferenceForCurrentRoom();
    renderValidationRoomSidebar();
}

function setWorkflowStep(step) {
    document.querySelectorAll("[data-workflow-step]").forEach(el => {
        el.classList.toggle("active", el.dataset.workflowStep === step);
    });
}

document.addEventListener("DOMContentLoaded", () => {
    const skuCollapseButton = document.getElementById("toggleSkuValidationDetails");
    skuCollapseButton?.addEventListener("click", () => {
        const body = document.getElementById("skuValidationBody");
        const collapsed = body?.classList.toggle("collapsed");
        skuCollapseButton.textContent = collapsed ? "Expand" : "Collapse";
        skuCollapseButton.setAttribute("aria-expanded", collapsed ? "false" : "true");
        document.getElementById("skuValidationPanel")?.classList.toggle("is-collapsed", !!collapsed);
    });
    document.getElementById("fetchProjectBtn")?.addEventListener("click", () => {
        if (typeof fetchProject === "function") fetchProject();
    });
    document.getElementById("roomMappingSelect")?.addEventListener("change", () => {
        renderRoomPageCards();
        renderRoomMappingSummary();
        renderSiteReferenceForSelectedRoom();
    });
    document.getElementById("suggestRoomPagesBtn")?.addEventListener("click", suggestRoomPages);
    document.getElementById("roomPageSearch")?.addEventListener("input", renderRoomPageCards);
    document.getElementById("mapAllRoomsMode")?.addEventListener("click", () => setRoomMappingMode("all"));
    document.getElementById("oneRoomMode")?.addEventListener("click", () => setRoomMappingMode("single"));
    document.getElementById("nextMappingRoomBtn")?.addEventListener("click", moveToNextMappingRoom);
    setRoomMappingMode("all");
    document.getElementById("continueToValidationBtn")?.addEventListener("click", continueToGFCValidation);
    document.getElementById("backToProjectBtn")?.addEventListener("click", () => {
        document.getElementById("roomConfigSection")?.classList.add("hidden");
        document.getElementById("projectSetupSection")?.classList.add("hidden");
        document.getElementById("boqReviewSection")?.classList.remove("hidden");
        document.getElementById("validationSection")?.classList.add("hidden");
        document.getElementById("reportsSection")?.classList.add("hidden");
        setWorkflowStep("boq");
    });
    document.getElementById("siteReportInput")?.addEventListener("change", event => {
        handleSiteReportUpload(event.target.files[0]);
    });
    document.getElementById("sitePhotosInput")?.addEventListener("change", event => {
        handleSitePhotos(event.target.files);
        event.target.value = "";
    });
    document.getElementById("closeGfcPageModal")?.addEventListener("click", () => document.getElementById("gfcPageModal")?.classList.add("hidden"));
    document.getElementById("gfcPageModal")?.addEventListener("click", event => { if (event.target.id === "gfcPageModal") event.currentTarget.classList.add("hidden"); });
    document.getElementById("closeSitePhotoModal")?.addEventListener("click", () => {
        document.getElementById("sitePhotoModal")?.classList.add("hidden");
    });
    document.getElementById("sitePhotoModal")?.addEventListener("click", event => {
        if (event.target.id === "sitePhotoModal") event.currentTarget.classList.add("hidden");
    });
    document.getElementById("openDrawingFocusBtn")?.addEventListener("click", () => {
        document.body.classList.toggle("drawing-focus-mode");
        const active = document.body.classList.contains("drawing-focus-mode");
        document.getElementById("openDrawingFocusBtn").textContent = active ? "Exit expanded drawing" : "Expand drawing";
    });
    document.getElementById("gfcPdfInput")?.addEventListener("change", () => {
        // pdfViewer.js owns the actual load. Wait for its index and thumbnail generation.
        const waitForIndex = (attempt = 0) => {
            if (isGFCPageIndexReady()) renderRoomPageCards();
            else if (attempt < 80) setTimeout(() => waitForIndex(attempt + 1), 250);
        };
        waitForIndex();
    });
    document.addEventListener("gfc-pdf-index-ready", () => renderRoomPageCards());
});

// Re-render the reference panel whenever the existing queue changes SKU.
if (typeof window.loadQueueItem === "function") {
    const originalLoadQueueItemForSiteRefs = window.loadQueueItem;
    window.loadQueueItem = async function (index) {
        const result = await originalLoadQueueItemForSiteRefs(index);
        renderSiteReferenceForCurrentRoom();
        renderValidationRoomSidebar();
        return result;
    };
}


// Workflow navigation: Project Setup -> BOQ Master -> Room Configuration -> GFC Validation -> Reports.
document.addEventListener("DOMContentLoaded", () => {
    const hideWorkflowSections = () => {
        ["projectSetupSection", "boqReviewSection", "roomConfigSection", "validationSection", "reportsSection"].forEach(id => {
            document.getElementById(id)?.classList.add("hidden");
        });
    };

    const showBoqMaster = () => {
        hideWorkflowSections();
        document.getElementById("boqReviewSection")?.classList.remove("hidden");
        setWorkflowStep("boq");
    };

    document.getElementById("continueToBoqMasterBtn")?.addEventListener("click", showBoqMaster);

    document.querySelector('[data-workflow-step="project"]')?.addEventListener("click", () => {
        hideWorkflowSections();
        document.getElementById("projectSetupSection")?.classList.remove("hidden");
        setWorkflowStep("project");
    });

    document.querySelector('[data-workflow-step="boq"]')?.addEventListener("click", () => {
        const hasRows = !!document.querySelector("#boqReviewBody tr");
        if (!hasRows && !projectMaster) {
            alert("Complete Project Setup and upload or fetch the BOQ before opening BOQ Master.");
            return;
        }
        showBoqMaster();
    });

    document.querySelector('[data-workflow-step="room"]')?.addEventListener("click", () => {
        if (!projectMaster?.validationQueue?.length) {
            alert("Save the BOQ Master first.");
            return;
        }
        showRoomConfiguration();
    });

    document.querySelector('[data-workflow-step="validation"]')?.addEventListener("click", () => {
        if (!projectMaster?.validationQueue?.length || !hasPDFLoaded()) {
            alert("Complete BOQ Master, room configuration and GFC PDF upload first.");
            return;
        }
        hideWorkflowSections();
        document.getElementById("validationSection")?.classList.remove("hidden");
        setWorkflowStep("validation");
        if (typeof initializeValidationQueue === "function") initializeValidationQueue();
        renderSiteReferenceForCurrentRoom();
        renderValidationRoomSidebar();
    });

    document.querySelector('[data-workflow-step="reports"]')?.addEventListener("click", () => {
        if (!projectMaster) {
            alert("Save the BOQ Master before opening reports.");
            return;
        }
        hideWorkflowSections();
        document.getElementById("reportsSection")?.classList.remove("hidden");
        setWorkflowStep("reports");
        if (typeof generateReports === "function") generateReports();
    });
});
