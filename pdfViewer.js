// =========================================
// PDF VIEWER - VERSION 3
// =========================================

let pdfDocument = null;
let renderTask = null;
let currentPageNumber = 1;

let totalPages = 0;
let fitScale = 1;
let zoomLevel = 1;
let thumbnailCanvases = [];
// =========================================
// DOM
// =========================================

const pdfCanvas =
    document.getElementById(
        "pdfCanvas"
    );

const pdfContext =
    pdfCanvas.getContext(
        "2d"
    );

const currentPageElement =
    document.getElementById(
        "currentPage"
    );

const totalPagesElement =
    document.getElementById(
        "totalPages"
    );

const prevPageBtn =
    document.getElementById(
        "prevPageBtn"
    );

const nextPageBtn =
    document.getElementById(
        "nextPageBtn"
    );

// =========================================
// LOAD PDF
// =========================================

async function loadPDF(
    file
) {

    try {
        window.currentGfcPdfName = file?.name || "Current GFC PDF";

        const buffer =
            await file.arrayBuffer();

        const pdfData =
            new Uint8Array(
                buffer
            );

        pdfDocument =
    await pdfjsLib
        .getDocument(
            pdfData
        )
        .promise;

totalPages =
    pdfDocument.numPages;


// =====================================================
// BUILD SEARCHABLE GFC PAGE INDEX
// =====================================================

await buildGFCPageIndex(
    pdfDocument
);




// =====================================================
// GENERATE THUMBNAILS
// =====================================================

await generateThumbnails();
        document.dispatchEvent(new CustomEvent("gfc-pdf-index-ready", {
            detail: { totalPages: pdfDocument.numPages }
        }));
        currentPageNumber = 1;

        updatePageIndicators();

        await renderPage(
            currentPageNumber
        );

        console.log(
            "PDF Loaded",
            totalPages
        );

    }
    catch (error) {

        console.error(
            error
        );

        alert(
            "Failed to load PDF"
        );

    }

}


// Render a high-resolution page preview for room-mapping hover cards.
// Uses the original PDF page, not the low-resolution navigation thumbnail.
async function renderGFCPagePreview(pageNumber, canvas) {
    if (!pdfDocument || !canvas) return false;
    const page = await pdfDocument.getPage(Number(pageNumber));
    const viewport = page.getViewport({ scale: 3.0 });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d", { alpha: false });
    await page.render({ canvasContext: context, viewport }).promise;
    return true;
}

// =========================================
// RENDER PAGE
// =========================================

async function renderPage(
    pageNumber
) {

    if (!pdfDocument) return;

    if (typeof isValidationPageAllowed === "function" &&
        isValidationViewActive() && !isValidationPageAllowed(pageNumber)) {
        console.warn("Blocked GFC page outside the selected room mapping:", pageNumber);
        return;
    }

    const page =
        await pdfDocument.getPage(
            pageNumber
        );
// Calculate fit-to-width once
const container =
    document.querySelector(".pdf-scroll-container");

const unscaledViewport =
    page.getViewport({
        scale: 1
    });

fitScale =
    container.clientWidth /
    unscaledViewport.width;

// Actual render scale
const viewport =
    page.getViewport({

        scale:
            fitScale *
            zoomLevel

    });

    pdfCanvas.width =
        viewport.width;

    pdfCanvas.height =
        viewport.height;
pdfCanvas.style.width =
    viewport.width + "px";

pdfCanvas.style.height =
    viewport.height + "px";
    if(renderTask){

    renderTask.cancel();

}

renderTask =
    page.render({

        canvasContext: pdfContext,

        viewport

    });

try{

    await renderTask.promise;

}
catch(err){

    if(err.name !== "RenderingCancelledException"){

        throw err;

    }

}

renderTask = null;

    updatePageIndicators();



    updateThumbnailHighlight();
}

// =========================================
// PAGE INDICATORS
// =========================================

function updatePageIndicators() {

    if (
        currentPageElement
    ) {

        currentPageElement.textContent =
            currentPageNumber;

    }

    if (
        totalPagesElement
    ) {

        if (typeof isValidationViewActive === "function" &&
            isValidationViewActive() &&
            typeof getValidationAllowedPages === "function") {
            const allowed = getValidationAllowedPages();
            totalPagesElement.textContent = `${allowed.length} mapped`;
            const pageIndex = allowed.indexOf(Number(currentPageNumber));
            if (prevPageBtn) prevPageBtn.disabled = pageIndex <= 0;
            if (nextPageBtn) nextPageBtn.disabled = pageIndex < 0 || pageIndex >= allowed.length - 1;
        } else {
            totalPagesElement.textContent = totalPages;
        }

    }

}

// =========================================
// PREVIOUS PAGE
// =========================================

prevPageBtn?.addEventListener(
    "click",
    async () => {

        saveCurrentSKUValidation(false);

        if (typeof getAdjacentMappedPage === "function" && isValidationViewActive()) {
            const target = getAdjacentMappedPage(-1);
            if (!target) return;
            currentPageNumber = target;
        } else {
            if (currentPageNumber <= 1) return;
            currentPageNumber--;
        }

        await renderPage(
            currentPageNumber
        );

    }
);

// =========================================
// NEXT PAGE
// =========================================

nextPageBtn?.addEventListener(
    "click",
    async () => {

        saveCurrentSKUValidation(false);

        if (typeof getAdjacentMappedPage === "function" && isValidationViewActive()) {
            const target = getAdjacentMappedPage(1);
            if (!target) return;
            currentPageNumber = target;
        } else {
            if (currentPageNumber >= totalPages) return;
            currentPageNumber++;
        }

        await renderPage(
            currentPageNumber
        );

    }
);

// =========================================
// LOAD SAVED VALIDATION
// =========================================



// =========================================
// CLEAR FORM
// =========================================

function clearValidationForm() {

    const overallRemarks =
        document.getElementById(
            "overallRemarks"
        );

    if (overallRemarks) {

        overallRemarks.value = "";

    }

    const roomDropdown =
        document.getElementById(
            "roomDropdown"
        );

    if (roomDropdown) {

        roomDropdown.value = "";

    }

    const itemDropdown =
        document.getElementById(
            "itemDropdown"
        );

    if (itemDropdown) {

        Array.from(
            itemDropdown.options
        ).forEach(option => {

            option.selected = false;

        });

    }

    const categoryDropdown =
        document.getElementById(
            "categoryDropdown"
        );

    if (categoryDropdown) {

        Array.from(
            categoryDropdown.options
        ).forEach(option => {

            option.selected = false;

        });

    }

    const checklistContainer =
        document.getElementById(
            "checklistContainer"
        );

    if (checklistContainer) {

        checklistContainer.innerHTML = "";

    }

    const extraItemsContainer =
        document.getElementById(
            "extraItemsContainer"
        );

    if (extraItemsContainer) {

        extraItemsContainer.innerHTML = "";

    }
// This version of the validation UI has no separate SKU basket.
// Keep the existing category basket reset and checklist rendering.
if (typeof selectedCategoryBasket !== "undefined") {
    selectedCategoryBasket = [];
}
if (typeof renderSelectedCategories === "function") {
    renderSelectedCategories();
}


}
// =========================================
// RESTORE FORM
// =========================================

async function restoreValidationForm(
    pageData
) {

    clearValidationForm();

    const roomDropdown =
        document.getElementById(
            "roomDropdown"
        );

    const itemDropdown =
        document.getElementById(
            "itemDropdown"
        );

    const remarks =
        document.getElementById(
            "overallRemarks"
        );

    // =========================
    // ROOM
    // =========================

    if (
        roomDropdown
    ) {

        roomDropdown.value =
            pageData.room || "";

        populateItemDropdown();

    }

    // =========================
    // RESTORE SKU BASKET
    // =========================

    selectedSkuBasket =
        pageData.items || [];

    renderSelectedSKUs();

    // =========================
    // RESTORE CATEGORY BASKET
    // =========================

    selectedCategoryBasket =
        pageData.categories || [];

    renderSelectedCategories();

    // =========================
    // MARK ITEMS IN DROPDOWN
    // =========================

    if (
        itemDropdown &&
        pageData.items
    ) {

        const savedItems =
            pageData.items.map(
                item =>
                    JSON.stringify(
                        item
                    )
            );

        Array.from(
            itemDropdown.options
        ).forEach(option => {

            option.selected =
                savedItems.includes(
                    option.value
                );

        });

    }

    // =========================
    // GENERATE CHECKLIST
    // =========================

    generateChecklist();

    // =========================
    // RESTORE CHECKLIST VALUES
    // =========================

    if (
        pageData.checklist
    ) {

        document
        .querySelectorAll(
            ".checklist-item"
        )
        .forEach(
            (row, index) => {

                const saved =
                    pageData.checklist[
                        index
                    ];

                if (!saved) {
                    return;
                }

                const radio =
                    row.querySelector(
                        `input[value="${saved.status}"]`
                    );

                if (radio) {

                    radio.checked =
                        true;

                }

                const remark =
                    row.querySelector(
                        ".item-remark"
                    );

                if (remark) {

                    remark.value =
                        saved.remark || "";

                }

            }
        );

    }

    // =========================
    // EXTRA ITEMS
    // =========================

    if (
        pageData.extraDrawingItems
    ) {

        const container =
            document.getElementById(
                "extraItemsContainer"
            );

        if (container) {

            container.innerHTML = "";

            pageData.extraDrawingItems
            .forEach(item => {

                addExtraItemRow();

                const rows =
                    document.querySelectorAll(
                        ".extra-item-row"
                    );

                const lastRow =
                    rows[
                        rows.length - 1
                    ];

                lastRow.querySelector(
                    ".extra-item-name"
                ).value =
                    item.item || "";

                lastRow.querySelector(
                    ".extra-item-reason"
                ).value =
                    item.reason || "";

            });

        }

    }

    // =========================
    // OVERALL REMARKS
    // =========================

    if (
        remarks
    ) {

        remarks.value =
            pageData.overallRemarks || "";

    }

}
// =========================================
// HELPERS
// =========================================

function getCurrentPDFPage() {

    return currentPageNumber;

}

function getTotalPDFPages() {

    return totalPages;

}

function hasPDFLoaded() {

    return (
        pdfDocument !== null
    );

}

// =========================================
// DEBUG
// =========================================

window.showPDFState =
    function () {

        console.log({

            currentPageNumber,

            totalPages,

            loaded:
                pdfDocument !== null

        });

    };

async function generateThumbnails(){

    const panel =
        document.getElementById(
            "thumbnailPanel"
        );

    if (!panel) {
        thumbnailCanvases = [];
        return;
    }
    panel.innerHTML = "";

    thumbnailCanvases = [];

    for(

        let i = 1;

        i <= pdfDocument.numPages;

        i++

    ){

        const page =
            await pdfDocument.getPage(i);

        const viewport =
            page.getViewport({

                scale:0.18

            });

        const wrapper =
            document.createElement("div");

        wrapper.className = "thumbnail";

        wrapper.dataset.page = i;

        const canvas =
            document.createElement("canvas");

        canvas.width = viewport.width;

        canvas.height = viewport.height;

        await page.render({

            canvasContext:
                canvas.getContext("2d"),

            viewport

        }).promise;

        wrapper.appendChild(canvas);

        wrapper.onclick = async ()=>{

            if (typeof isValidationPageAllowed === "function" &&
                isValidationViewActive() && !isValidationPageAllowed(i)) return;

            currentPageNumber = i;

            await renderPage(currentPageNumber);

        };

        panel.appendChild(wrapper);

        thumbnailCanvases.push(wrapper);

    }

    updateThumbnailHighlight();

}

function updateThumbnailHighlight(){

    thumbnailCanvases.forEach(t=>{

        t.classList.remove("active");

    });

    const active =
        thumbnailCanvases.find(

            t=>
Number(t.dataset.page)===currentPageNumber

        );

    if(active){

        active.classList.add("active");

        active.scrollIntoView({

            block:"nearest"

        });

    }

}





// =========================================
// PDF UPLOAD EVENT
// =========================================

document
.getElementById(
    "gfcPdfInput"
)
?.addEventListener(

    "change",

    async event => {

        const file =
            event.target.files[0];

        if (!file) {
            return;
        }

        await loadPDF(
            file
        );

    }

);

document
.getElementById("zoomInBtn")
?.addEventListener("click", async () => {

    zoomLevel += 0.25;

document.getElementById("zoomResetBtn").innerText =
    Math.round(zoomLevel * 100) + "%";

    await renderPage(currentPageNumber);

});

document
.getElementById("zoomOutBtn")
?.addEventListener("click", async () => {

  zoomLevel = Math.max(0.5,zoomLevel - 0.25);

document.getElementById("zoomResetBtn").innerText =
    Math.round(zoomLevel * 100) + "%";

    await renderPage(currentPageNumber);

});

document
.getElementById("zoomResetBtn")
?.addEventListener("click", async () => {

  zoomLevel = 1;

document.getElementById("zoomResetBtn").innerText = "100%";

    await renderPage(currentPageNumber);

});

// =====================================
// OPEN PDF PAGE
// =====================================

async function goToPDFPage(pageNo){

    if(
        !pdfDocument ||
        !pageNo
    ){
        return;
    }

    pageNo = Number(pageNo);

    if(
        pageNo < 1 ||
        pageNo > pdfDocument.numPages
    ){
        return;
    }

    currentPageNumber = pageNo;

    await renderPage(currentPageNumber);

}