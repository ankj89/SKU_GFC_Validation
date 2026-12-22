// ============================================================
// GFC PAGE INDEXER
// ============================================================

let gfcPageIndex = [];
let gfcIndexReady = false;


// ============================================================
// NORMALIZE TEXT
// ============================================================

function normalizeGFCText(text){

    if(!text){
        return "";
    }

    return String(text)
        .replace(/\s+/g," ")
        .replace(/[|]+/g," ")
        .trim()
        .toLowerCase();

}


// ============================================================
// NORMALIZE SEARCH TEXT
// ============================================================

function normalizeGFCTerm(text){

    if(!text){
        return "";
    }

    return String(text)
        .replace(/\[.*?\]/g,"")
        .replace(/[^a-zA-Z0-9]+/g," ")
        .replace(/\s+/g," ")
        .trim()
        .toLowerCase();

}


// ============================================================
// BUILD INDEX
// ============================================================

async function ocrGfcPageForRoomLabels(page) {
    if (!window.Tesseract || typeof window.Tesseract.recognize !== "function") return "";
    const scale = 2.2;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;

    const recognize = async source => {
        const result = await window.Tesseract.recognize(source, "eng", {
            logger: () => {},
            tessedit_pageseg_mode: "11"
        });
        return result?.data?.text || "";
    };
    const results = [await recognize(canvas)];
    const hasEnoughRooms = () => {
        const analysis = window.GfcDrawingIntelligence?.extract("", [], results.join("\\n"));
        return (analysis?.rooms || []).length >= 2;
    };
    // Most plan labels are horizontal. Only spend additional OCR passes on
    // rotated pages when the first pass did not identify enough room labels.
    for (const angle of [90, 270]) {
        if (hasEnoughRooms()) break;
        const rotated = document.createElement("canvas");
        rotated.width = canvas.height;
        rotated.height = canvas.width;
        const rctx = rotated.getContext("2d", { willReadFrequently: true });
        rctx.translate(rotated.width / 2, rotated.height / 2);
        rctx.rotate(angle * Math.PI / 180);
        rctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
        results.push(await recognize(rotated));
    }
    return results.join("\n");
}

async function buildGFCPageIndex(pdf){
    gfcPageIndex = [];
    gfcIndexReady = false;
    if(!pdf) return;
    console.log("Building GFC Page Index...");
    const total = pdf.numPages;
    const progress = document.getElementById("roomPageFilterCount");
    for(let pageNo = 1; pageNo <= total; pageNo++){
        try{
            const page = await pdf.getPage(pageNo);
            const content = await page.getTextContent();
            const items = content.items || [];
            const text = items.map(x => x.str || "").join(" ");
            const textItems = items.map(x => ({
                text: x.str || "",
                x: x.transform ? x.transform[4] : 0,
                y: x.transform ? x.transform[5] : 0,
                width: x.width || 0,
                height: x.height || 0
            }));
            let ocrText = "";
            const initial = window.GfcDrawingIntelligence?.extract
                ? window.GfcDrawingIntelligence.extract(text, items.map(x => ({
                    str: x.str || "", transform: x.transform || [], width: x.width || 0, height: x.height || 0
                  })))
                : { rooms: [] };
            // OCR is used as a fallback for scanned pages, sparse embedded text,
            // and plans whose room labels are rendered as images.
            if ((initial.rooms || []).length < 2 && window.Tesseract) {
                if (progress) progress.textContent = `Analysing drawing text · page ${pageNo}/${total}`;
                try { ocrText = await ocrGfcPageForRoomLabels(page); }
                catch (error) { console.warn("GFC OCR fallback failed on page", pageNo, error); }
            }
            gfcPageIndex.push({
                page: pageNo,
                text,
                normalizedText: normalizeGFCText(text),
                textItems,
                ocrText
            });
        } catch(error){
            console.error("GFC indexing failed on page", pageNo, error);
            gfcPageIndex.push({ page: pageNo, text: "", normalizedText: "", textItems: [], ocrText: "" });
        }
    }
    gfcIndexReady = true;
    console.log("GFC Page Index Ready:", gfcPageIndex.length);
}

function isGFCPageIndexReady(){

    return gfcIndexReady;

}


function getGFCPageIndex(){

    return gfcPageIndex;

}
