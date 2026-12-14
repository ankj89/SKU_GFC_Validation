// =====================================
// BOQ PDF IMPORTER — TABLE-COLUMN BASED
// Expected PDF columns:
// Section | Item Name | Description | Brand/Specification | Unit | Quantity | Unit Price
// RFV ID and PID are supplied separately by the user; they are never read from PDF text.
// =====================================

let parserSummary = {
    totalItems: 0,
    parsedItems: 0,
    failedItems: []
};

async function handleBOQPDFImport(file) {
    try {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        const rows = [];
        const failedItems = [];

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
            const page = await pdf.getPage(pageNum);
            const content = await page.getTextContent();
            const viewport = page.getViewport({ scale: 1 });
            const lines = groupPdfTextIntoLines(content.items, viewport.width);
            lines.forEach(line => line.page = pageNum);
            const pageRows = parseBoqPageLines(lines);
            rows.push(...pageRows.rows);
            failedItems.push(...pageRows.failed);
        }

        parserSummary = {
            totalItems: rows.length + failedItems.length,
            parsedItems: rows.length,
            failedItems
        };

        if (!rows.length) {
            console.warn("BOQ PDF extraction produced no rows.", parserSummary);
            alert("No BOQ rows could be identified. Please check that the PDF contains selectable text and the expected table columns.");
            return;
        }

        // These values come only from the separate upload form, never from the BOQ PDF.
        const uploadMeta = window.currentBOQUploadMeta || {};
        rows.forEach(row => {
            row.pid = uploadMeta.pid || "";
            row.rfvId = uploadMeta.rfvId || "";
            row.orderId = uploadMeta.orderId || "";
        });

        sourceRows = rows;
        populateReviewGrid(rows, "BOQ");
        renderParserSummary();
        document.getElementById("boqReviewSection")?.scrollIntoView({ behavior: "smooth" });
        console.table(rows);
    } catch (err) {
        console.error("BOQ import failed", err);
        alert("BOQ import failed. Please check the PDF and try again.");
    }
}

// Group PDF.js text items by their baseline and retain x-position for column mapping.
function groupPdfTextIntoLines(items, pageWidth) {
    const positioned = (items || [])
        .filter(item => item.str && item.str.trim() && item.transform)
        .map(item => ({
            text: item.str.trim(),
            x: Number(item.transform[4]) || 0,
            y: Number(item.transform[5]) || 0
        }))
        .sort((a, b) => (b.y - a.y) || (a.x - b.x));

    const lines = [];
    positioned.forEach(word => {
        let line = lines.length ? lines[lines.length - 1] : null;
        if (!line || Math.abs(line.y - word.y) > 2.2) {
            line = { y: word.y, words: [] };
            lines.push(line);
        }
        line.words.push(word);
    });

    return lines
        .sort((a, b) => b.y - a.y)
        .map(line => {
            line.words.sort((a, b) => a.x - b.x);
            return {
                y: line.y,
                words: line.words,
                // Column boundaries are proportional to page width, so the parser
                // also works when the PDF page is rendered at a different scale.
                columns: splitBoqLineIntoColumns(line.words, pageWidth)
            };
        });
}

function splitBoqLineIntoColumns(words, pageWidth) {
    const cuts = [0.145, 0.425, 0.705, 0.79, 0.84, 0.895].map(v => v * pageWidth);
    const cols = { section: [], item: [], description: [], brand: [], unit: [], quantity: [], price: [] };
    words.forEach(word => {
        const x = word.x;
        const key = x < cuts[0] ? "section"
            : x < cuts[1] ? "item"
            : x < cuts[2] ? "description"
            : x < cuts[3] ? "brand"
            : x < cuts[4] ? "unit"
            : x < cuts[5] ? "quantity" : "price";
        cols[key].push(word.text);
    });
    Object.keys(cols).forEach(key => cols[key] = cols[key].join(" ").replace(/\s+/g, " ").trim());
    return cols;
}

function parseBoqPageLines(lines) {
    const rows = [];
    const failed = [];
    let current = null;

    const finish = () => {
        if (!current) return;
        const descriptionText = [current.descriptionParts.join(" "), current.brandParts.join(" ")]
            .filter(Boolean).join("\n").replace(/[ \t]+\n/g, "\n").trim();
        const categoryMatch = descriptionText.match(/Super\s*Category\s*:\s*([\s\S]*?)(?=\n|Sub\s*Super\s*Category\s*:|SKU\s*:|Description\s*:|$)/i);
        const category = categoryMatch ? categoryMatch[1].trim() : "";

        const row = {
            rfvId: "",
            orderId: "",
            pid: "",
            room: current.room,
            sku: current.sku,
            description: descriptionText,
            category,
            qty: parseBoqNumber(current.qty),
            price: parseBoqNumber(current.price),
            unit: current.unit,
            itemCode: current.itemCode || ""
        };

        if (row.room && row.sku && row.qty !== null && row.price !== null) rows.push(row);
        else failed.push(`Page ${current.page}: ${current.room || "Room missing"} / ${current.sku || "SKU missing"}`);
        current = null;
    };

    lines.forEach(line => {
        const c = line.columns;
        const qty = parseBoqNumber(c.quantity);
        const price = parseBoqNumber(c.price);
        const isDataRow = !!(c.section && c.item && c.unit && qty !== null && price !== null);

        if (isDataRow) {
            finish();
            const codeMatch = c.item.match(/\[([^\]]+)\]/);
            current = {
                page: line.page || "?",
                room: c.section,
                sku: c.item.replace(/\s*\[[^\]]+\]\s*/g, " ").replace(/\s+/g, " ").trim(),
                itemCode: codeMatch ? codeMatch[1] : "",
                unit: c.unit,
                qty: c.quantity,
                price: c.price,
                descriptionParts: c.description ? [c.description] : [],
                brandParts: c.brand ? [c.brand] : []
            };
            return;
        }

        if (!current) return;
        // Continuation lines belong to Description and Brand/Specification only.
        // Other columns are intentionally ignored to avoid mixing adjacent table cells.
        if (c.description) current.descriptionParts.push(c.description);
        if (c.brand) current.brandParts.push(c.brand);
    });

    finish();
    return { rows, failed };
}

function parseBoqNumber(value) {
    if (value === undefined || value === null || value === "") return null;
    const cleaned = String(value).replace(/,/g, "").replace(/[^0-9.-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return null;
    const number = Number(cleaned);
    return Number.isFinite(number) ? number : null;
}

function renderParserSummary() {
    const div = document.getElementById("parserSummary");
    if (!div) return;
    div.innerHTML = `
        <h3>BOQ PDF Import Summary</h3>
        <p><b>Total BOQ rows identified:</b> ${parserSummary.totalItems}</p>
        <p><b>Successfully parsed:</b> ${parserSummary.parsedItems}</p>
        <p><b>Rows requiring review:</b> ${parserSummary.failedItems.length}</p>
        ${parserSummary.failedItems.length ? `<p><b>Unparsed rows:</b> ${parserSummary.failedItems.map(escapeBoqHtml).join(", ")}</p>` : ""}
    `;
}

function escapeBoqHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
