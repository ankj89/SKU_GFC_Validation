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
    const words = items
        .filter(item => item.str && item.str.trim())
        .map(item => ({
            text: item.str.trim(),
            x: Number(item.transform?.[4] || 0),
            y: Number(item.transform?.[5] || 0)
        }))
        .sort((a, b) => b.y - a.y || a.x - b.x);

    const lines = [];
    words.forEach(word => {
        let line = lines.find(candidate => Math.abs(candidate.y - word.y) <= 2.2);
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

function extractConvertedBOQPageRows(items, pageNum) {
    const lines = groupPdfTextItemsIntoLines(items);
    const codeIndexes = [];
    lines.forEach((line, index) => {
        if (line.text.match(/\[[A-Z0-9]{6,14}\]/i)) codeIndexes.push(index);
    });

    const rows = [];
    codeIndexes.forEach((codeIndex, recordIndex) => {
        const codeLine = lines[codeIndex];
        const codeMatch = codeLine.text.match(/\[([A-Z0-9]{6,14})\]/i);
        if (!codeMatch) return;

        // The table's first line (room, item, unit, qty, price) sits immediately
        // above the item-code line in this converted BOQ layout.
        const titleLine = lines.slice(Math.max(0, codeIndex - 3), codeIndex)
            .reverse()
            .find(line => line.words.some(word => word.x < 245) &&
                line.words.some(word => /^(SqFt|Sq\.?Ft\.?|Rft|Nos|Lumpsum|Unit|Rm|Mtr)$/i.test(word.text)));
        if (!titleLine) {
            parserSummary.failedItems.push(codeMatch[1]);
            return;
        }

        const nextCodeIndex = codeIndexes[recordIndex + 1] ?? lines.length;
        const detailLines = lines.slice(codeIndex, nextCodeIndex);
        const leftWords = titleLine.words.filter(word => word.x < 245);
        const roomWords = leftWords.filter(word => word.x < 90);
        const skuWords = leftWords.filter(word => word.x >= 90);
        const room = roomWords.map(word => word.text).join(" ").trim();
        const itemName = skuWords.map(word => word.text).join(" ").trim();
        const unitWord = titleLine.words.find(word => word.x >= 440 && /^(SqFt|Sq\.?Ft\.?|Rft|Nos|Lumpsum|Unit|Rm|Mtr)$/i.test(word.text));
        const numericRight = titleLine.words.filter(word => word.x >= 485 && /^\d[\d,]*(?:\.\d+)?$/.test(word.text.replace(/,/g, "")));
        const qty = numericRight.length >= 1 ? parseFloat(numericRight[0].text.replace(/,/g, "")) : 0;
        const price = numericRight.length >= 2 ? parseFloat(numericRight[1].text.replace(/,/g, "")) : 0;

        const detailText = detailLines.map(line => line.text).join("\n");
        const columnText = detailLines.map(line => line.words
            .filter(word => word.x >= 245 && word.x < 420)
            .map(word => word.text).join(" ")).filter(Boolean).join("\n");
        const valueAfter = (label, nextLabelPattern) => {
            const pattern = new RegExp(label + "\\s*:\\s*([\\s\\S]*?)" + nextLabelPattern, "i");
            const match = detailText.match(pattern);
            return match ? cleanFieldValue(match[1]) : "";
        };

        const sectionMeta = valueAfter("Section", "(?:Location|Elevation|Service\\s+On|Super\\s+Category|Sub\\s+Super\\s+Category|SKU|Description)");
        const roomMeta = valueAfter("Location", "(?:Elevation|Service\\s+On|Super\\s+Category|Sub\\s+Super\\s+Category|SKU|Description)");
        const elevation = valueAfter("Elevation", "(?:Service\\s+On|Super\\s+Category|Sub\\s+Super\\s+Category|SKU|Description)");
        const serviceOn = valueAfter("Service\\s+On", "(?:Super\\s+Category|Sub\\s+Super\\s+Category|SKU|Description)");
        const categoryMatch = detailText.match(/\bSuper\s+Category\s*:\s*([\s\S]*?)(?=\b(?:Sub\s+Super\s+Category|SKU|Description|Brand\s*\/\s*Specification|Brand)\s*:|$)/i);
        const category = categoryMatch ? cleanFieldValue(categoryMatch[1]) : "";
        const subCategory = valueAfter("Sub\\s+Super\\s+Category", "(?:SKU|Description)");
        const skuMeta = valueAfter("SKU", "(?:Description)");
        const brandMatch = detailText.match(/Brand\s*\/\s*Specification\s*:\s*([\s\S]*?)(?=\b(?:Quantity|Unit\s+Price|Brand|Description|SKU|Sub\s+Super\s+Category)\s*:|$)/i)
            || detailText.match(/Brand\s*:\s*([\s\S]*?)(?=\b(?:Quantity|Unit\s+Price|Description|SKU)\s*:|$)/i);
        const brand = brandMatch ? cleanFieldValue(brandMatch[1]) : "";
        const descriptionMatch = detailText.match(/Description\s*:\s*([\s\S]*?)(?=\b(?:Brand\s*\/\s*Specification|Brand|Quantity|Unit\s+Price)\s*:|$)/i);
        const descriptionText = descriptionMatch ? cleanFieldValue(descriptionMatch[1]) : "";
        const description = [descriptionText, brand].filter(Boolean).join(" | ");

        const row = {
            rfvId: "", orderId: "", pid: "",
            itemCode: codeMatch[1], sourcePage: pageNum,
            room: sectionMeta || roomMeta || room,
            // BOQ Master SKU Name is mapped strictly from the PDF Item Name column.
            sku: itemName,
            category,
            subCategory,
            elevation,
            serviceOn,
            description,
            brand: cleanFieldValue(brand),
            unit: unitWord?.text || "",
            qty,
            unitPrice: price,
            // BOQ Master Price is the extended line amount, not the PDF unit rate.
            price: Number((qty * price).toFixed(2))
        };

        if (row.room && row.sku && row.qty > 0) rows.push(row);
        else parserSummary.failedItems.push(row.itemCode);
    });
    return rows;
}

function cleanFieldValue(value) {
    return String(value || "")
        .replace(/\s+/g, " ")
        .replace(/\b(?:Brand|Unit|Quantity|Unit Price)\s*:.*/i, "")
        .trim();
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
