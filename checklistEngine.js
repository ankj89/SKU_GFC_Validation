// =========================================
// CHECKLIST ENGINE - V4
// =========================================

// =========================================
// DOM
// =========================================

const checklistContainer =
    document.getElementById(
        "checklistContainer"
    );

const categoryDropdown =
    document.getElementById(
        "categoryDropdown"
    );



// =========================================
// CATEGORY DROPDOWN
// =========================================

function populateCategoryDropdown() {

    const dropdown =
        document.getElementById(
            "categoryDropdown"
        );

    if (!dropdown) {
        return;
    }

    dropdown.innerHTML = "";

    Object.keys(
        CHECKLIST_CONFIG
    ).forEach(category => {

        const option =
            document.createElement(
                "option"
            );

        option.value =
            category;

        option.textContent =
            formatCategoryName(
                category
            );

        dropdown.appendChild(
            option
);
    });

}



// =========================================
// GENERATE CHECKLIST
// =========================================

function generateChecklist() {

if (!checklistContainer) {
    return;
}

checklistContainer.innerHTML = "";

selectedCategoryBasket.forEach(category => {

    const block =
        createCategoryBlock(category);

    checklistContainer.appendChild(block);

});



}

function populateChecklist(savedChecklist){

    if(!savedChecklist) return;

    savedChecklist.forEach(saved=>{

        document
        .querySelectorAll(".checklist-item")
        .forEach(item=>{

            const title =
                item.querySelector(".checklist-title").textContent;

            if(title!==saved.title) return;
            if(saved.section && (item.dataset.checklistSection || "category") !== saved.section) return;

            const radio =
                item.querySelector(
                    `input[value="${saved.status}"]`
                );

            if(radio){

                radio.checked=true;

            }

            item.querySelector(".item-remark").value =
                saved.remark || "";

        });

    });

}


// =========================================
// CATEGORY BLOCK
// =========================================


function getCategoryCoordinationChecks(category) {
    const key = String(category || "").toLowerCase();
    const rules = [
        [/falseceiling/, [
            "False ceiling levels coordinated with beam depths and site constraints",
            "Sprinkler and smoke detector positions coordinated with ceiling layout and coverage",
            "Fan and light positions coordinated with ceiling levels, wardrobe and furniture",
            "Wardrobe height coordinated with ceiling drops and bands",
            "AC unit, AC pocket and curtain pelmet coordinated with unit dimensions, tracks and access"
        ]],
        [/electricalceiling_lights/, [
            "Light locations coordinated with false ceiling levels, coves and drops",
            "Light locations coordinated with sprinklers and smoke detectors",
            "Light locations coordinated with fan blade clearance and shadow effect",
            "Light positions coordinated with bed, wardrobe and loose furniture"
        ]],
        [/electricalceiling_fan/, [
            "Fan location and blade sweep coordinated with lights, sprinklers and smoke detectors",
            "Fan blade clearance coordinated with wardrobe, bed and loose furniture",
            "Fan height coordinated with false ceiling levels and ceiling drops"
        ]],
        [/electricalwall/, [
            "Electrical points coordinated with RCC walls, beams and columns",
            "Switchboards and points coordinated with modular furniture and wardrobe dimensions",
            "Electrical points coordinated with wall panelling, trims, mouldings and decorative finishes",
            "Point locations checked for access, operation and future maintenance"
        ]],
        [/pelmet/, [
            "AC pelmet coordinated with AC unit dimensions, piping, installation and service access",
            "Curtain pelmet coordinated with curtain track, window, curtains and wardrobe",
            "Pelmet pocket coordinated with false ceiling levels and adjacent wall finishes"
        ]],
        [/(wardrobe|storage|shoeStorage|anyStorages)/, [
            "Furniture dimensions coordinated with electrical switches, sockets and wall lights",
            "Furniture height coordinated with false ceiling, beams and pelmets",
            "Furniture depth and opening clearance coordinated with doors and adjacent furniture",
            "Back panels, service access and appliance provisions coordinated with electrical/plumbing points"
        ]],
        [/(wallpanelling|mirrorpanelling|trim|moulding)/, [
            "Panelling and trim layout coordinated with electrical modules and wall lights",
            "Panelling thickness coordinated with RCC walls, door frames and adjacent finishes",
            "Panelling layout coordinated with furniture, mirrors and access requirements"
        ]],
        [/(plumbing|vanity)/, [
            "Plumbing points coordinated with vanity, modular furniture and fixture dimensions",
            "Water supply and drainage coordinated with appliances, countertop and cabinetry",
            "Pipe routes checked against RCC walls, beams and site constraints",
            "Fixtures coordinated with shower partitions, door swings, tiles and waterproofing"
        ]],
        [/(walltiling|flooring|skirting)/, [
            "Tile and finish layout coordinated with electrical cut-outs and plumbing fixtures",
            "Levels coordinated with thresholds, adjacent flooring, door shutters and floor drains",
            "Skirting and finish transitions coordinated with fixed furniture and wall panelling"
        ]],
        [/(tvunit)/, [
            "TV and data points coordinated with TV size, mounting height and wall backing",
            "Electrical points coordinated with TV unit cabinetry, shelves and ventilation",
            "TV unit coordinated with wall panelling, AC, furniture and viewing clearance"
        ]],
        [/(slidingdoor|upvcwindow|aluminiumwindow|window)/, [
            "Frame and shutter clearances coordinated with curtains, pelmets and adjacent furniture",
            "Electrical points and switches coordinated with opening, handle and access zones",
            "Opening dimensions coordinated with flooring, skirting and finished wall thickness"
        ]],
        [/(demolition|newwall)/, [
            "Proposed demolition/new wall checked against RCC/structural elements and services",
            "Wall changes coordinated with adjacent doors, furniture, electrical and plumbing routes"
        ]]
    ];
    const match = rules.find(([pattern]) => pattern.test(key));
    return match ? match[1] : [];
}

function createCategoryBlock(category) {
    const normalizedCategory = String(category || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const configKey = Object.keys(CHECKLIST_CONFIG).find(key =>
        key.toLowerCase().replace(/[^a-z0-9]/g, "") === normalizedCategory
    ) || category;
    const config = CHECKLIST_CONFIG[configKey] || {};
    const checklist = config.checklist || [];
    const coordination = config.coordinationChecklist || getCategoryCoordinationChecks(configKey);
    const block = document.createElement("div");
    block.className = "category-block";
    block.dataset.category = category;
    block.innerHTML = `<div class="category-header">${formatCategoryName(category)}</div>`;

    const appendSection = (sectionName, items, sectionKey) => {
        if (!items.length) return;
        const section = document.createElement("section");
        section.className = `checklist-subsection ${sectionKey === "coordination" ? "coordination-checklist" : "technical-checklist"}`;
        const heading = document.createElement("h4");
        heading.className = "checklist-subsection-heading";
        heading.textContent = sectionName;
        section.appendChild(heading);
        items.forEach(item => section.appendChild(createChecklistItem(category, item, sectionKey)));
        block.appendChild(section);
    };
    appendSection("Category Checklist", checklist, "category");
    appendSection("Coordination Checklist", coordination, "coordination");
    return block;
}

// =========================================
// CHECKLIST ITEM
// =========================================

function createChecklistItem(
    category,
    item,
    sectionKey = "category"
) {

    const wrapper =
        document.createElement(
            "div"
        );

    wrapper.className =
        "checklist-item";
    wrapper.dataset.checklistSection = sectionKey;

    const safeId =
        createSafeId(
            category,
            sectionKey + "_" + item
        );

    wrapper.innerHTML = `

        <div class="checklist-title">
            ${item}
        </div>

        <div class="status-group">

            <label>
                <input
                    type="radio"
                    name="${safeId}"
                    value="Present">
                Present
            </label>

            <label>
                <input
                    type="radio"
                    name="${safeId}"
                    value="Absent">
                Absent
            </label>

            <label>
                <input
                    type="radio"
                    name="${safeId}"
                    value="NA">
                N/A
            </label>

        </div>

        <textarea
            class="item-remark"
            placeholder="Remarks">
        </textarea>

    `;

    return wrapper;

}

// =========================================
// COLLECT CHECKLIST
// =========================================

function collectChecklist() {

    const rows = [];

    document
    .querySelectorAll(
        ".checklist-item"
    )
    .forEach(item => {

        const title =
            item
            .querySelector(
                ".checklist-title"
            )
            ?.textContent || "";

        const status =
            item
            .querySelector(
                'input[type="radio"]:checked'
            )
            ?.value || "";

        const remark =
            item
            .querySelector(
                ".item-remark"
            )
            ?.value || "";

       const radio =
    item.querySelector('input[type="radio"]');

rows.push({

    id: radio.name,

    title,

    section: item.dataset.checklistSection || "category",

    status,

    remark

});

    });

    return rows;

}

// =========================================
// SAFE ID
// =========================================

function createSafeId(
    category,
    item
) {

    return (
        category +
        "_" +
        item
    )
    .replace(
        /[^a-zA-Z0-9]/g,
        "_"
    );

}

// =========================================
// FORMAT CATEGORY
// =========================================

function formatCategoryName(
    category
) {

    return category

        .replace(
            /([A-Z])/g,
            " $1"
        )

        .replace(
            /^./,
            s =>
                s.toUpperCase()
        );

}

// =========================================
// CATEGORY MAPPING FALLBACK
// =========================================

function autoSuggestCategories(
    itemName
) {

    if (
        typeof CATEGORY_MAPPING ===
        "undefined"
    ) {

        return [];

    }

    const categories = [];

    Object.keys(
        CATEGORY_MAPPING
    ).forEach(key => {

        if (

            itemName
            .toLowerCase()
            .includes(
                key.toLowerCase()
            )

        ) {

            CATEGORY_MAPPING[
                key
            ].forEach(category => {

                if (
                    !categories.includes(
                        category
                    )
                ) {

                    categories.push(
                        category
                    );

                }

            });

        }

    });

    return categories;

}

// =========================================
// ITEM CHANGE
// =========================================



// =========================================
// INIT
// =========================================

populateCategoryDropdown();

console.log(
    "CHECKLIST CONFIG KEYS:",
    Object.keys(
        CHECKLIST_CONFIG
    )
);
