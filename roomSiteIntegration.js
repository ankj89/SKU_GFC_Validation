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
let activeRoomPreviewPage = null;
let roomPreviewRenderToken = 0;

function roomMappingStorageKey() {
    const projectId = document.getElementById("gfcIdInput")?.value?.trim() || "unsaved-project";
    return "gfc-room-map::" + projectId;
}

function getMappedPagesForRoom(roomName) {
    const key = normalizeRoomMapName(roomName);
    const entry = roomPageMappings[key] || roomPageMappings[roomName] || [];
    return [...new Set((entry || []).map(Number).filter(n => n > 0))].sort((a,b) => a-b);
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
    ensureRoomGfcPreviewPanel();
    const container = document.getElementById("roomPageCards");
    const title = document.getElementById("roomPageMappingTitle");
    if (!container) return;
    const room = getSelectedMappingRoom();
    if (title) title.textContent = room ? `Select GFC pages for ${room}` : "Upload the GFC drawing PDF to start mapping";
    if (!isGFCPageIndexReady()) {
        container.innerHTML = '<div class="empty-state">Upload the GFC PDF below. Page text and page numbers will appear here for room-wise mapping.</div>';
        renderRoomMappingSummary();
        return;
    }
    const pages = getGFCPageIndex();
    const mapped = new Set(getMappedPagesForRoom(room));
    container.innerHTML = pages.map(page => {
        const selected = mapped.has(Number(page.page));
        const snippet = (page.text || "No selectable text extracted from this page.").slice(0, 210);
        return `<button type="button" class="room-page-card ${selected ? "selected" : ""}" data-room-page="${page.page}" aria-pressed="${selected}">
            <span class="room-page-top"><b>Page ${page.page}</b><span>${selected ? "Mapped" : "＋ Map page"}</span></span>
            <span class="room-page-thumb" data-thumb-page="${page.page}"></span>
            <span class="room-page-text">${escapeRoomHtml(snippet)}</span>
        </button>`;
    }).join("");
    container.querySelectorAll("[data-thumb-page]").forEach(slot => {
        const source = document.querySelector(`.thumbnail[data-page="${slot.dataset.thumbPage}"] canvas`);
        if (source) {
            const clone = document.createElement("canvas");
            clone.width = source.width;
            clone.height = source.height;
            clone.getContext("2d").drawImage(source, 0, 0);
            slot.appendChild(clone);
        }
    });
    container.querySelectorAll("[data-room-page]").forEach(button => {
        const previewPage = () => renderRoomGfcPreview(Number(button.dataset.roomPage));
        button.addEventListener("mouseenter", previewPage);
        button.addEventListener("focus", previewPage);
        button.addEventListener("click", () => {
            const page = Number(button.dataset.roomPage);
            previewPage();
            const roomKey = normalizeRoomMapName(room);
            if (!roomPageMappings[roomKey]) roomPageMappings[roomKey] = [];
            const current = new Set(roomPageMappings[roomKey].map(Number));
            if (current.has(page)) current.delete(page);
            else current.add(page);
            roomPageMappings[roomKey] = [...current].sort((a,b) => a-b);
            saveRoomMappings();
            renderRoomPageCards();
            renderRoomMappingSummary();
        });
    });
    renderRoomMappingSummary();
    const mappedPages = getMappedPagesForRoom(room);
    const initialPage = activeRoomPreviewPage || mappedPages[0] || Number(pages[0]?.page);
    if (initialPage) renderRoomGfcPreview(initialPage);
}


// Persistent, in-layout GFC preview. Hovering a page card changes the preview;
// leaving the card keeps the last selected page visible (no floating overlay).
function ensureRoomGfcPreviewPanel() {
    const side = document.querySelector(".room-config-side");
    if (!side) return null;
    let panel = document.getElementById("roomGfcPreviewPanel");
    const photoGallery = document.getElementById("sitePhotosGallery");
    const photoCard = photoGallery?.closest(".upload-card");
    if (photoCard) photoCard.classList.add("room-site-photos-card");

    if (!panel) {
        panel = document.createElement("section");
        panel.id = "roomGfcPreviewPanel";
        panel.className = "room-gfc-preview-panel";
        panel.innerHTML = `
            <div class="room-gfc-preview-heading">
                <div><h3>GFC page preview</h3><p id="roomGfcPreviewLabel">Hover over a GFC page card to preview it here.</p></div>
                <span class="room-gfc-preview-badge">Live preview</span>
            </div>
            <div class="room-gfc-preview-canvas-wrap" id="roomGfcPreviewCanvasWrap">
                <span class="muted-note">Upload the GFC PDF and hover over a page card.</span>
            </div>`;
    }
    if (photoCard && panel.nextElementSibling !== photoCard) {
        side.insertBefore(panel, photoCard);
    } else if (!photoCard && !panel.parentElement) {
        side.appendChild(panel);
    }
    return panel;
}

async function renderRoomGfcPreview(pageNumber) {
    const panel = ensureRoomGfcPreviewPanel();
    const wrap = document.getElementById("roomGfcPreviewCanvasWrap");
    const label = document.getElementById("roomGfcPreviewLabel");
    if (!panel || !wrap || !pageNumber) return;
    activeRoomPreviewPage = Number(pageNumber);
    const token = ++roomPreviewRenderToken;
    if (label) label.textContent = `Page ${pageNumber} · ${getSelectedMappingRoom() || "Selected room"}`;

    // pdfViewer.js exposes the loaded PDF as the top-level pdfDocument binding.
    if (typeof pdfDocument === "undefined" || !pdfDocument) {
        wrap.innerHTML = '<span class="muted-note">GFC PDF is not loaded yet.</span>';
        return;
    }
    wrap.innerHTML = '<span class="muted-note">Rendering page preview…</span>';
    try {
        const page = await pdfDocument.getPage(Number(pageNumber));
        if (token !== roomPreviewRenderToken) return;
        const base = page.getViewport({ scale: 1 });
        const width = Math.max(260, wrap.clientWidth - 20);
        const height = Math.max(190, wrap.clientHeight - 20);
        const scale = Math.min(width / base.width, height / base.height, 2.4);
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width * ratio);
        canvas.height = Math.ceil(viewport.height * ratio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        canvas.setAttribute("aria-label", `GFC drawing page ${pageNumber}`);
        wrap.replaceChildren(canvas);
        await page.render({
            canvasContext: canvas.getContext("2d"),
            viewport: page.getViewport({ scale: scale * ratio })
        }).promise;
        if (token !== roomPreviewRenderToken) return;
    } catch (error) {
        console.error("GFC hover preview failed", error);
        if (token === roomPreviewRenderToken) {
            wrap.innerHTML = '<span class="muted-note">Could not render this page. Try hovering again.</span>';
        }
    }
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

async function handleSiteReportUpload(file) {
    if (!file) return;
    try {
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const chunks = [];
        for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
            const page = await pdf.getPage(pageNo);
            const content = await page.getTextContent();
            const text = content.items.map(item => item.str || "").join(" ").replace(/\s+/g, " ").trim();
            if (text) chunks.push({ page: pageNo, text });
        }
        siteReportChunks = chunks;
        siteReportFileName = file.name;
        document.getElementById("siteReportStatus").textContent =
            `${file.name} · ${pdf.numPages} pages · ${chunks.length} text pages extracted`;
        renderSiteReferenceForSelectedRoom();
        renderSiteReferenceForCurrentRoom();
    } catch (error) {
        console.error("Site report extraction failed", error);
        document.getElementById("siteReportStatus").textContent = "Could not read report. Check that it is a valid PDF.";
    }
}

function getRoomReportChunks(roomName) {
    const room = normalizeRoomMapName(roomName);
    if (!room) return [];
    const terms = [room];
    const bed = room.match(/^bedroom\s+(\d+)$/);
    if (bed) terms.push("bed " + bed[1], "bedroom 0" + bed[1]);
    return siteReportChunks.filter(chunk => {
        const text = normalizeRoomMapName(chunk.text);
        return terms.some(term => term && text.includes(term));
    });
}

function renderReportInsights(roomName, targetId) {
    const target = document.getElementById(targetId);
    if (!target) return;
    if (!siteReportFileName) {
        target.innerHTML = '<span class="muted-note">No site report uploaded.</span>';
        return;
    }
    const chunks = getRoomReportChunks(roomName);
    if (!chunks.length) {
        target.innerHTML = '<div class="site-report-warning">No explicit text match for this room was detected. Review the source report manually; no site condition has been inferred.</div>';
        return;
    }
    target.innerHTML = chunks.slice(0, 8).map(chunk =>
        `<article class="site-insight"><b>Source report · Page ${chunk.page}</b><p>${escapeRoomHtml(chunk.text.slice(0, 850))}</p></article>`
    ).join("");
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
}

function setWorkflowStep(step) {
    document.querySelectorAll("[data-workflow-step]").forEach(el => {
        el.classList.toggle("active", el.dataset.workflowStep === step);
    });
}

document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("fetchProjectBtn")?.addEventListener("click", () => {
        if (typeof fetchProject === "function") fetchProject();
    });
    document.getElementById("roomMappingSelect")?.addEventListener("change", () => {
        renderRoomPageCards();
        renderRoomMappingSummary();
        renderSiteReferenceForSelectedRoom();
    });
    document.getElementById("suggestRoomPagesBtn")?.addEventListener("click", suggestRoomPages);
    document.getElementById("continueToValidationBtn")?.addEventListener("click", continueToGFCValidation);
    document.getElementById("backToProjectBtn")?.addEventListener("click", () => {
        document.getElementById("roomConfigSection")?.classList.add("hidden");
        document.getElementById("projectSetupSection")?.classList.remove("hidden");
        document.getElementById("boqReviewSection")?.classList.remove("hidden");
        setWorkflowStep("project");
    });
    document.getElementById("siteReportInput")?.addEventListener("change", event => {
        handleSiteReportUpload(event.target.files[0]);
    });
    document.getElementById("sitePhotosInput")?.addEventListener("change", event => {
        handleSitePhotos(event.target.files);
        event.target.value = "";
    });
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

// Save the master and advance into the room configuration step.
const originalSaveProjectMasterForRoomSetup = window.saveProjectMaster;
if (typeof originalSaveProjectMasterForRoomSetup === "function") {
    window.saveProjectMaster = function () {
        originalSaveProjectMasterForRoomSetup();
        if (projectMaster?.validationQueue?.length) {
            setTimeout(showRoomConfiguration, 220);
        }
    };
}

// Re-render the reference panel whenever the existing queue changes SKU.
if (typeof window.loadQueueItem === "function") {
    const originalLoadQueueItemForSiteRefs = window.loadQueueItem;
    window.loadQueueItem = async function (index) {
        const result = await originalLoadQueueItemForSiteRefs(index);
        renderSiteReferenceForCurrentRoom();
        return result;
    };
}


// Workflow navigation: retain the original Project Setup and BOQ review
// as the first stage, then expose the new room setup, validation and reports.
document.addEventListener("DOMContentLoaded", () => {
    document.querySelector('[data-workflow-step="project"]')?.addEventListener("click", () => {
        document.getElementById("projectSetupSection")?.classList.remove("hidden");
        document.getElementById("boqReviewSection")?.classList.toggle(
            "hidden",
            !document.querySelector("#boqReviewBody tr")
        );
        document.getElementById("roomConfigSection")?.classList.add("hidden");
        document.getElementById("validationSection")?.classList.add("hidden");
        document.getElementById("reportsSection")?.classList.add("hidden");
        setWorkflowStep("project");
    });
    document.querySelector('[data-workflow-step="room"]')?.addEventListener("click", () => {
        if (!projectMaster) {
            alert("Save the Project Master first.");
            return;
        }
        showRoomConfiguration();
    });
    document.querySelector('[data-workflow-step="validation"]')?.addEventListener("click", () => {
        if (!projectMaster?.validationQueue?.length || !hasPDFLoaded()) {
            alert("Complete Project Master, room configuration and GFC PDF upload first.");
            return;
        }
        document.getElementById("projectSetupSection")?.classList.add("hidden");
        document.getElementById("boqReviewSection")?.classList.add("hidden");
        document.getElementById("roomConfigSection")?.classList.add("hidden");
        document.getElementById("validationSection")?.classList.remove("hidden");
        document.getElementById("reportsSection")?.classList.add("hidden");
        setWorkflowStep("validation");
        if (typeof initializeValidationQueue === "function") initializeValidationQueue();
        renderSiteReferenceForCurrentRoom();
    });
    document.querySelector('[data-workflow-step="reports"]')?.addEventListener("click", () => {
        if (!projectMaster) {
            alert("Save the Project Master before opening reports.");
            return;
        }
        document.getElementById("projectSetupSection")?.classList.add("hidden");
        document.getElementById("boqReviewSection")?.classList.add("hidden");
        document.getElementById("roomConfigSection")?.classList.add("hidden");
        document.getElementById("validationSection")?.classList.add("hidden");
        document.getElementById("reportsSection")?.classList.remove("hidden");
        setWorkflowStep("reports");
        if (typeof generateReports === "function") generateReports();
    });
});