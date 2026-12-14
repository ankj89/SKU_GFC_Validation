// ============================================================
// BOQ PDF IMPORTER
// Supports the RFV-style QI format and the converted BOQ PDF
// format with [alphanumeric item codes] and table columns.
// ============================================================

let parserSummary = { totalItems: 0, parsedItems: 0, failedItems: [] };

async function handleBOQPDFImport(file) {
    try {
        if (!file) return;
        const uploadMeta = window.currentBOQUploadMeta || {};
        if (!uploadMeta.pid || !uploadMeta.rfvId) {
            alert("Please enter both PID and RFV ID before uploading the BOQ PDF.");
            return;
        }

        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const rows = [];
        parserSummary = { totalItems: 0, parsedItems: 0, failedItems: [] };

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
            const page = await pdf.getPage(pageNum);
            const content = await page.getTextContent();
            const pageRows = extractConvertedBOQPageRows(content.items, pageNum);
            rows.push(...pageRows);
        }

        // Older QI-coded PDFs retain their original parsing route.
        if (!rows.length) {
            const allText = await extractPdfPlainText(pdf);
            rows.push(...buildLegacyQIItems(allText));
        }

        parserSummary.totalItems = rows.length + parserSummary.failedItems.length;
        parserSummary.parsedItems = rows.length;
        rows.forEach((row, index) => {
            row.pid = uploadMeta.pid;
            row.rfvId = uploadMeta.rfvId;
            row.orderId = row.orderId || "";
            row.sourcePage = row.sourcePage || "";
            row.itemCode = row.itemCode || "";
            row.unit = row.unit || "";
            row.elevation = row.elevation || "";
            row.serviceOn = row.serviceOn || "";
            row.subCategory = row.subCategory || "";
            row.brand = row.brand || "";
        });

        if (!rows.length) {
            renderParserSummary();
            alert("No identifiable BOQ rows found. Please check whether the PDF contains selectable text.");
            return;
        }

        sourceRows = rows;
        populateReviewGrid(rows, "BOQ");
        document.getElementById("boqReviewSection")?.scrollIntoView({ behavior: "smooth" });
    } catch (err) {
        console.error("BOQ PDF import failed:", err);
        alert("BOQ import failed. Please check the PDF and try again.");
    }
}

async function extractPdfPlainText(pdf) {
    let text = "";
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const content = await page.getTextContent();
        text += content.items.map(item => item.str).join(" ") + "\n";
    }
    return text;
}


function groupPdfTextItemsIntoLines(items) {
    const words = (items || [])
        .filter(item => item && typeof item.str === "string" && item.str.trim())
        .map(item => ({
            text: item.str.trim(),
            x: Number(item.transform?.[4] || 0),
            y: Number(item.transform?.[5] || 0)
        }))
        .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines = [];
    words.forEach(word => {
        // PDF.js may return multiple text fragments on the same baseline.
        let line = lines.find(candidate => Math.abs(candidate.y - word.y) <= 2.5);
        if (!line) {
            line = { y: word.y, words: [] };
            lines.push(line);
        }
        line.words.push(word);
    });

    lines.sort((a, b) => b.y - a.y);
    lines.forEach(line => {
        line.words.sort((a, b) => a.x - b.x);
        line.text = line.words.map(word => word.text).join(" ");
    });
    return lines;
}

function getBOQColumnText(line, minX, maxX) {
    return (line?.words || [])
        .filter(word => word.x >= minX && word.x < maxX)
        .sort((a, b) => a.x - b.x)
        .map(word => word.text)
        .join(" ")
        .trim();
}

function isBOQNumericToken(value) {
    return /^\d[\d,]*(?:\.\d+)?$/.test(String(value || "").replace(/,/g, ""));
}

function parseBOQNumber(value) {
    const parsed = Number(String(value || "").replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
}

function findBOQTitleLine(lines, codeIndex) {
    // The table's Section / Item Name / Unit / Quantity / Unit Price row
    // sits immediately above the bracketed item-code line.
    for (let i = codeIndex - 1; i >= Math.max(0, codeIndex - 4); i--) {
        const line = lines[i];
        const unit = line.words.find(word =>
            word.x >= 465 && word.x < 505 &&
            /^(SqFt|Sq\.?Ft\.?|RFt|Rft|Nos|Lumpsum|Unit|Rm|Mtr)$/i.test(word.text)
        );
        const hasSectionOrItem =
            line.words.some(word => word.x >= 45 && word.x < 90) &&
            line.words.some(word => word.x >= 90 && word.x < 250);
        if (unit && hasSectionOrItem) return i;
    }
    return -1;
}

function extractConvertedBOQPageRows(items, pageNum) {
    const lines = groupPdfTextItemsIntoLines(items);
    const records = [];

    lines.forEach((line, index) => {
        const codeMatch = line.text.match(/\[([A-Z0-9]{6,14})\]/i);
        if (!codeMatch) return;
        const titleIndex = findBOQTitleLine(lines, index);
        if (titleIndex < 0) {
            parserSummary.failedItems.push(codeMatch[1]);
            return;
        }
        records.push({
            codeIndex: index,
            titleIndex,
            itemCode: codeMatch[1]
        });
    });

    const rows = [];
    records.forEach((record, recordIndex) => {
        const titleLine = lines[record.titleIndex];

        // Use the actual table columns. Do not substitute the metadata "SKU"
        // line for Item Name, and do not parse Category from free-running text.
        const room = getBOQColumnText(titleLine, 45, 90);
        const itemName = getBOQColumnText(titleLine, 90, 250);

        const unit = (titleLine.words.find(word =>
            word.x >= 465 && word.x < 505 &&
            /^(SqFt|Sq\.?Ft\.?|RFt|Rft|Nos|Lumpsum|Unit|Rm|Mtr)$/i.test(word.text)
        ) || {}).text || "";

        const numericTokens = titleLine.words
            .filter(word => isBOQNumericToken(word.text))
            .sort((a, b) => a.x - b.x);

        // The Quantity and Unit Price are in distinct right-hand columns.
        const quantityToken = numericTokens.find(word => word.x >= 490 && word.x < 530);
        const unitPriceToken = numericTokens.find(word => word.x >= 530);
        const qty = parseBOQNumber(quantityToken?.text);
        const unitPrice = parseBOQNumber(unitPriceToken?.text);

        // A row's detail block ends before the next row's title line. This
        // prevents the next item's description/metadata leaking into this row.
        const nextRecord = records[recordIndex + 1];
        const detailEnd = nextRecord ? nextRecord.titleIndex : lines.length;
        const detailLines = lines.slice(record.codeIndex, detailEnd);

        let category = "";
        let descriptionStarted = false;
        const descriptionParts = [];

        detailLines.forEach(line => {
            const descriptionColumn = getBOQColumnText(line, 250, 420);
            if (!descriptionColumn) return;

            // Anchor to the beginning of the Description-column line.
            // ^Super Category deliberately excludes "Sub Super Category".
            const categoryMatch = descriptionColumn.match(
                /^\s*Super\s+Category\s*:\s*(.*?)\s*$/i
            );
            if (categoryMatch && !category) {
                category = categoryMatch[1].trim();
            }

            if (/^\s*Description\s*:/i.test(descriptionColumn)) {
                descriptionStarted = true;
                descriptionParts.push(descriptionColumn.replace(/^\s*Description\s*:\s*/i, "").trim());
                return;
            }
            if (descriptionStarted) {
                descriptionParts.push(descriptionColumn);
            }
        });

        // Brand/Specification is a separate table column on the item-title
        // row. Merge it into Description as requested.
        const brandSpecificationRaw = getBOQColumnText(titleLine, 420, 470);
        const brandSpecification = brandSpecificationRaw
            .replace(/^Brand\s*:\s*/i, "")
            .trim();

        const description = [
            descriptionParts.filter(Boolean).join("\n").trim(),
            brandSpecification ? `Brand/Specification: ${brandSpecification}` : ""
        ].filter(Boolean).join("\n\n");

        const row = {
            rfvId: "",
            orderId: "",
            pid: "",
            itemCode: record.itemCode, // reference only; never used as SKU Name
            sourcePage: pageNum,
            room,
            sku: itemName,
            category,
            description,
            brand: brandSpecification,
            unit,
            qty,
            unitPrice,
            price: Number((qty * unitPrice).toFixed(2))
        };

        if (row.room && row.sku && row.qty > 0 && row.unitPrice >= 0) {
            rows.push(row);
        } else {
            parserSummary.failedItems.push(record.itemCode);
        }
    });
    return rows;
}

function cleanFieldValue(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
}

function buildLegacyQIItems(text) {
    const rows = [];
    const blocks = String(text || "").split(/QI-/).slice(1);
    blocks.forEach(block => {
        const itemCode = "QI-" + ((block.match(/^(\d+)/) || [])[1] || "Unknown");
        const get = regex => (block.match(regex) || [])[1]?.trim() || "";
        const row = {
            rfvId: "", orderId: "", pid: "", itemCode,
            room: get(/Location\s*:\s*(.*?)\s*Elevation/i),
            elevation: get(/Elevation\s*:\s*(.*?)\s*Service/i),
            serviceOn: get(/Service\s+On\s*:\s*(.*?)\s*Super Category/i),
            category: get(/Super Category\s*:\s*(.*?)\s*Sub Super Category/i),
            subCategory: get(/Sub Super Category\s*:\s*(.*?)\s*SKU/i),
            sku: get(/SKU\s*:\s*(.*?)\s*Description/i),
            description: get(/Description\s*:\s*([\s\S]*?)(?:Brand\s*:|$)/i),
            unit: "", qty: 0, price: 0
        };
        const qtyMatch = block.match(/(?:Nos|SqFt|Rft|Lumpsum|Unit)\s+(\d+(?:\.\d+)?)/i);
        if (qtyMatch) row.qty = Number(qtyMatch[1]);
        if (row.room && row.sku && row.qty > 0) rows.push(row);
        else parserSummary.failedItems.push(itemCode);
    });
    return rows;
}

function buildBOQRowsFromPDF(text) {
    // Kept as a compatibility entry point for any existing caller.
    return buildLegacyQIItems(text);
}

function renderParserSummary() {
    const div = document.getElementById("parserSummary");
    if (!div) return;
    div.innerHTML = `
        <h3>BOQ PDF Import Summary</h3>
        <p><b>Total line items identified:</b> ${parserSummary.totalItems}</p>
        <p><b>Successfully parsed:</b> ${parserSummary.parsedItems}</p>
        <p><b>Items requiring review:</b> ${parserSummary.failedItems.length}</p>
        <div class="parser-failed-items">${parserSummary.failedItems.length ? parserSummary.failedItems.map(code => escapeBOQHtml(code)).join("<br>") : "None"}</div>
    `;
}

function escapeBOQHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
}
