// =====================================
// EXPORT EXCEL
// =====================================

function exportExcel() {

    const workbook =
        XLSX.utils.book_new();

    addProjectInfoSheet(
        workbook
    );

    addValidationSheet(
        workbook
    );

 
    addMissingCoverageSheet(
        workbook
    );
    // NEW
addQtyValidationSheet(
    workbook
);

    addMismatchSheet(
        workbook
    );


    const projectInfo =
        getProjectInfo();

    const fileName =

        `GFC_Validation_${
            projectInfo.gfcId || "Project"
        }.xlsx`;

    XLSX.writeFile(
        workbook,
        fileName
    );

}

// =====================================
// PROJECT INFO
// =====================================

function addProjectInfoSheet(
    workbook
) {

    const info =
        getProjectInfo();

    const data = [

        ["Field", "Value"],

        ["GFC ID", info.gfcId],

        ["RFV ID", info.rfvId],

        ["Order ID", info.orderId],

        ["PID", info.pid],

        ["Source", info.sourceType]

    ];

    const sheet =

        XLSX.utils.aoa_to_sheet(
            data
        );
formatSheet(
    sheet
);
    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "Project Info"

    );

}
// =====================================
// QTY VALIDATION
// =====================================

function addQtyValidationSheet(
    workbook
) {

    const data = [

        [
            "Page",
            "Room",
            "Item",
            "BOQ Qty",
            "GFC Qty",
            "Status"
        ]

    ];

    qtyValidationData

        .filter(row =>
            row.status !== "Match" &&
            row.status !== "Pending"
        )

        .forEach(row => {

            data.push([

                row.page || "",

                row.room,

                row.item,

                row.boqQty,

                row.gfcQty,

                row.status === "Short"
                    ? "Less"
                    : "More"

            ]);

        });
 if (data.length === 1) {

        data.push([
            "",
            "",
            "No Quantity Mismatches Found",
            "",
            "",
            ""
        ]);

    }
    const sheet =

        XLSX.utils.aoa_to_sheet(
            data
        );

    formatSheet(
        sheet
    );

    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "Qty Validation"

    );

}
// =====================================
// VALIDATION FINDINGS
// =====================================

function addValidationSheet(workbook){

    const data=[[
        "Room",
        "SKU",
        "Drawing Page",
        "Elevation No",
        "Qty Validation",
        "Category Validation",
        "Overall Remarks"
    ]];

    validationStore
    .filter(r=>r.drawingStatus==="FOUND")
    .forEach(record=>{

        data.push([

            record.room,

            record.item,

            record.drawingPage || "",

            record.elevationNo || "",

            record.qtyValidation || "Pending",

            buildCategoryValidationExcel(record),

            record.overallRemarks || "-"

        ]);

    });

    const sheet=
        XLSX.utils.aoa_to_sheet(data);

    formatSheet(sheet);

    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "SKU Found"

    );

}

function buildCategoryValidationExcel(record){

    const lines=[];

    (record.checklist || []).forEach(item=>{

        if(item.status!=="Absent"){
            return;
        }

        lines.push("• "+(item.section === "coordination" ? "Coordination – " : "")+item.title);

        if(item.remark && item.remark.trim()){

            lines.push("   Remarks : "+item.remark);

        }

        lines.push("");

    });

    if(lines.length===0){

        return "OK";

    }

    return lines.join("\n");

}
// =====================================
// ROOM COVERAGE
// =====================================

function addCoverageSheet(
    workbook
) {

    const coverage =
        buildRoomCoverage();

    const data = [

        [
            "Room",
            "Qty",
            "Item",
            "Category"
        ]

    ];

    Object.keys(
        coverage
    ).forEach(room => {

        coverage[
            room
        ].forEach(item => {

            data.push([

                room,

                item.qty,

                item.item,

                item.category

            ]);

        });

    });

    const sheet =

        XLSX.utils.aoa_to_sheet(
            data
        );
formatSheet(
    sheet
);
    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "Coverage"

    );

}

// =====================================
// MISSING COVERAGE
// =====================================

function addMissingCoverageSheet(workbook){

    const data=[[
        "Room",
        "SKU",
        "Qty",
        "Elevation Number",
        "Action Required"
    ]];

    validationStore
    .filter(r=>r.drawingStatus==="NOT_FOUND")
    .forEach(record=>{

        data.push([

            record.room,

            record.item,

            record.boqQty,

            record.missingElevation || "",

            record.missingRemarks || ""

        ]);

    });

    if(data.length===1){

        data.push([
            "",
            "No Missing Drawings",
            "",
            "",
            ""
        ]);

    }

    const sheet=
        XLSX.utils.aoa_to_sheet(data);

    formatSheet(sheet);

    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "SKU Not Found"

    );

}

// =====================================
// BOQ MISMATCH
// =====================================

function addMismatchSheet(workbook){

    const data=[[
        "Drawing Page",
        "Room",
        "Description",
        "Action Required"
    ]];

    /*
        Future:

        extraItemsStore.forEach(item=>{

            data.push([
                item.page,
                item.room,
                item.description,
                item.action
            ]);

        });

    */

    const sheet=
        XLSX.utils.aoa_to_sheet(data);

    formatSheet(sheet);

    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "Extra Items"

    );

}

// =====================================
// MISSING DRAWINGS
// =====================================

function addMissingDrawingSheet(
    workbook
) {

    const data = [

        [
            "Page",
            "Room",
            "Reason"
        ]

    ];

    validationStore.forEach(page => {

        if (
            !page.drawingNotAvailable
        ) {
            return;
        }

        data.push([

            page.pageNo,

            page.room,

            page.drawingMissingReason

        ]);

    });

    const sheet =

        XLSX.utils.aoa_to_sheet(
            data
        );
formatSheet(
    sheet
);
    XLSX.utils.book_append_sheet(

        workbook,

        sheet,

        "Missing Drawings"

    );

}

// =====================================
// HTML CLEANER
// =====================================

function stripHTML(
    html
) {

    const div =
        document.createElement(
            "div"
        );

    div.innerHTML =
        html;

    return div.innerText;

}
function buildChecklistSummaryExcel(
    row
) {

    const lines = [];

    const absentItems =

        (row.checklist || [])
        .filter(
            item =>
                item.status ===
                "Absent"
        );

    if (
        absentItems.length
    ) {

        lines.push(
            "Absent Items:"
        );

        absentItems.forEach(
            item => {

               lines.push(
    `• ${item.section === "coordination" ? "Coordination – " : ""}${item.title}`
);

if (
    item.remark
) {

    lines.push(
    `    Comment: ${
        String(item.remark || "")
            .replace(/\r/g, "")
            .replace(/_x000D_/g, "")
    }`
);

}

lines.push("");

            }
        );

    }

    if (
        row.overallRemarks
    ) {

        lines.push("");

        lines.push(
            "Overall Remarks:"
        );

lines.push(
    String(row.overallRemarks || "")
        .replace(/\r/g, "")
        .replace(/_x000D_/g, "")
);

    }

   const text =
    lines.join("\n");

return text
    .replace(/\r/g, "")
    .replace(/_x000D_/g, "");
}

function formatSheet(sheet){

    sheet["!cols"]=[

        {wch:20},   // Room
        {wch:55},   // SKU
        {wch:12},   // Drawing Page
        {wch:15},   // Elevation
        {wch:25},   // Qty Validation
        {wch:60},   // Category Validation
        {wch:40}    // Overall Remarks

    ];

    sheet["!rows"]=[];

    for(let i=0;i<1000;i++){

        sheet["!rows"].push({

            hpt:70

        });

    }

}
// =====================================
// EVENT
// =====================================

document
.getElementById(
    "exportExcelBtn"
)
?.addEventListener(

    "click",

    exportExcel

);
