// =====================================
// SKU GFC VALIDATION TOOL V1
// APP.JS - PART 1
// =====================================

// =====================================
// GLOBALS
// =====================================

let validationQueue = [];

let currentQueueIndex = -1;

let currentSKU = null;

let selectedCategoryBasket = [];


// =====================================
// INITIALIZE
// =====================================

document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);

function initializeApp(){

    bindEvents();

}


// =====================================
// AFTER PROJECT MASTER IS SAVED
// =====================================

function initializeValidationQueue(){

    if(
        !projectMaster ||
        !projectMaster.validationQueue
    ){
        return;
    }

    validationQueue = projectMaster.validationQueue;
    renderValidationRoomSidebar();

    if(validationQueue.length){
        loadQueueItem(0);
    }

}

// ============================================================
// VALIDATION ROOM SIDEBAR
// Render the original left-hand room list from the Project Master
// validation queue. This is deliberately separate from SKU navigation.
// ============================================================
function renderValidationRoomSidebar(){
    const list = document.getElementById("validationRoomList");
    if (!list) return;

    const rooms = [...new Set((validationQueue || []).map(item => item.room).filter(Boolean))];
    const activeRoom = currentSKU?.room || "";
    const projectId = document.getElementById("validationProjectId");
    const projectInput = document.getElementById("gfcIdInput");
    if (projectId) projectId.textContent = projectInput?.value?.trim() || projectMaster?.gfcId || "";

    list.innerHTML = "";
    if (!rooms.length) {
        list.innerHTML = '<div class="muted-note">Save the Project Master to load rooms.</div>';
        return;
    }

    rooms.forEach(room => {
        const items = validationQueue.filter(item => item.room === room);
        const completed = items.filter(item => item.status === "Completed").length;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "validation-room-item" + (room === activeRoom ? " active" : "");
        button.setAttribute("aria-current", room === activeRoom ? "true" : "false");
        button.innerHTML = `
            <span class="room-name-wrap">
                <strong class="room-name"></strong>
                <small class="room-done">${completed} of ${items.length} completed</small>
            </span>
            <span class="room-count">${items.length} SKU${items.length === 1 ? "" : "s"}</span>`;
        button.querySelector(".room-name").textContent = room;
        button.addEventListener("click", () => {
            if (room === currentSKU?.room) return;
            if (typeof switchValidationRoom === "function") switchValidationRoom(room);
        });
        list.appendChild(button);
    });
}

function getCurrentQueueItem(){

    return projectMaster.validationQueue[currentQueueIndex];

}
// =====================================
// RENDER VALIDATION QUEUE
// =====================================




// =====================================
// LOAD BY ID
// =====================================


function updateQueueNavigator(){

    const item = getCurrentQueueItem();

    if(!item){
        return;
    }

    document.getElementById("navRoom").textContent =
        item.room;

    document.getElementById("navSku").textContent =
        item.item;

    document.getElementById("navProgress").textContent =
        `${currentQueueIndex + 1} / ${projectMaster.validationQueue.length} • ${item.status}`;

}





// =====================================
// LOAD CURRENT SKU
// =====================================

async function loadQueueItem(index){

    currentQueueIndex = index;

    currentSKU =
        validationQueue[index];

    renderCurrentSKU();

    if (typeof applyValidationRoomPageFilter === "function") {
        await applyValidationRoomPageFilter();
    }

    await applyPrediction();

    updateWindowTitle();

    updateQueueNavigator();
    renderValidationRoomSidebar();

    if (typeof renderSiteReferenceForCurrentRoom === "function") {
        renderSiteReferenceForCurrentRoom();
    }

}
function openJumpModal(){

    const modal = document.getElementById("jumpModal");
const closeBtn = document.getElementById("closeJumpBtn");

closeBtn.onclick = () => {
    modal.classList.add("hidden");
};

    const list =
        document.getElementById("jumpList");

    list.innerHTML="";

    projectMaster.validationQueue.forEach((item,index)=>{

        const row =
            document.createElement("div");

        row.className="jump-row";

        row.innerHTML=`

            <b>${item.room}</b><br>

            ${item.item}

            <div style="float:right">

                ${item.status}

            </div>

        `;

        row.onclick=()=>{

          
             saveCurrentValidation(false);

            loadQueueItem(index);

            document
                .getElementById("jumpModal")
                .classList.add("hidden");

        };

        list.appendChild(row);

    });

    document
        .getElementById("jumpModal")
        .classList.remove("hidden");

}

// =====================================
// HIGHLIGHT ACTIVE SKU
// =====================================




// =====================================
// CURRENT SKU PANEL
// =====================================

function renderCurrentSKU(){

    if(!currentSKU){
        return;
    }

    document.getElementById("currentRoom").innerText =
        currentSKU.room;

    document.getElementById("currentSKU").innerText =
        currentSKU.item;

    document.getElementById("currentDescription").innerText =
        currentSKU.description || "-";

    document.getElementById("currentQty").innerText =
        currentSKU.qty;

    document.getElementById("currentPrice").innerText =
        currentSKU.price;

    loadExistingValidation();

}


// =====================================
// EVENT BINDINGS
// =====================================

function bindEvents(){

    document
    .getElementById(
        "saveProjectMasterBtn"
    )
    ?.addEventListener(

        "click",

        ()=>{

            setTimeout(

                initializeValidationQueue,

                200

            );

        }

    );

}
// =====================================
// APP.JS - PART 2
// CATEGORY + CHECKLIST + SAVE/RESTORE
// =====================================


// =====================================
// CATEGORY DROPDOWN
// =====================================

function populateCategoryDropdown(){

    const dropdown =
        document.getElementById(
            "categoryDropdown"
        );

    if(!dropdown){
        return;
    }

    dropdown.innerHTML="";

    Object.keys(CHECKLIST_CONFIG)
    .forEach(category=>{

        const option =
            document.createElement("option");

        option.value=category;

        option.textContent=
            formatCategoryName(category);

        dropdown.appendChild(option);
        const datalist = document.getElementById("categoryOptions");
        if (datalist) {
            const suggestion = document.createElement("option");
            suggestion.value = option.textContent;
            datalist.appendChild(suggestion);
        }

    });

}


// =====================================
// CATEGORY SELECTED
// =====================================

document
.getElementById("categoryDropdown")
?.addEventListener(

    "change",

    function(){

        const value=this.value;

        if(!value){
            return;
        }

        // A SKU is associated with one category only.
        selectedCategoryBasket = [value];
        const search = document.getElementById("categorySearch");
        if (search) {
            const option = Array.from(this.options).find(item => item.value === value);
            if (option) search.value = option.textContent;
        }
        renderSelectedCategories();
        generateChecklist();

    }

);

async function applyPrediction(){

    if(!currentSKU) return;

    const mappedPages =
        typeof getMappedPagesForRoom === "function"
            ? getMappedPagesForRoom(currentSKU.room)
            : [];

    // Strict boundary: no room mapping means no SKU-to-page search.
    if(!mappedPages.length){
        const pageInput = document.getElementById("drawingPage");
        if(pageInput){
            pageInput.value = "";
            pageInput.classList.remove("suggested");
        }
        const message = document.getElementById("predictionMessage");
        if(message){
            message.textContent =
                `No GFC pages are mapped to ${currentSKU.room}. Map the relevant pages in Room Configuration before running SKU page matching.`;
        }
        return;
    }

    // Already validated pages are also checked against the room's allowed pages.
    const saved = getValidation(currentSKU.id);
    if(saved && saved.drawingPage){
        const savedPage = Number(saved.drawingPage);
        if(mappedPages.includes(savedPage)){
            return;
        }
    }

    // 1. Previously learned room + SKU, but only if its page is mapped to this room.
    const learned = predictDrawing(currentSKU);
    if(learned && learned.page && mappedPages.includes(Number(learned.page))){
        const pageInput = document.getElementById("drawingPage");
        if(pageInput){
            pageInput.value = learned.page;
            pageInput.classList.add("suggested");
        }
        await goToPDFPage(learned.page);
        showPredictionMessage(learned);
        return;
    }

    if(!isGFCPageIndexReady()){
        console.log("GFC page index not ready.");
        return;
    }

    // 2. Search ONLY the pages selected for this room. Never pass null / all-pages fallback.
    const result = findBestGFCPage(currentSKU, mappedPages);

    if(!result){
        showPredictionMessage(null);
        return;
    }

    if(!mappedPages.includes(Number(result.page))){
        console.warn("Blocked out-of-scope GFC page suggestion:", result.page);
        showPredictionMessage(null);
        return;
    }

    if(result.source === "LOW_CONFIDENCE"){
        showPredictionMessage(result);
        return;
    }

    const pageInput = document.getElementById("drawingPage");
    if(pageInput){
        pageInput.value = result.page;
        pageInput.classList.add("suggested");
    }

    await goToPDFPage(result.page);
    showPredictionMessage(result);

    console.log("GFC AUTO LOOKUP (ROOM-MAPPED PAGES ONLY)", {
        room: currentSKU.room,
        allowedPages: mappedPages,
        result
    });
}

function showPredictionMessage(
    prediction
){

    const div =
        document.getElementById(
            "predictionMessage"
        );


    if(!div){
        return;
    }


    if(!prediction){

        div.innerHTML =
            "⚠ No confident GFC page found.";

        return;

    }


    if(
        prediction.source ===
        "ROOM_SKU"
    ){

        div.innerHTML =
            "💡 Learned page for this Room + SKU.";

        return;

    }


    if(
        prediction.source ===
        "SKU"
    ){

        div.innerHTML =
            "💡 Learned page for this SKU.";

        return;

    }


    if(
        prediction.source ===
        "ROOM"
    ){

        div.innerHTML =
            "💡 Suggested from this room.";

        return;

    }


    if(
        prediction.source ===
        "LOW_CONFIDENCE"
    ){

        div.innerHTML =
            `⚠ Low-confidence match. Candidate page: ${prediction.page}`;

        return;

    }


    if(
        prediction.source ===
        "SEARCH"
    ){

        div.innerHTML =
            `🔎 GFC page suggested: ${prediction.page}
             | Match score: ${prediction.score}`;

        return;

    }


    div.innerHTML = "";

}


// =====================================
// CATEGORY SEARCH
// =====================================

document
.getElementById("categorySearch")
?.addEventListener("change", function () {
    const text = this.value.trim().toLowerCase();
    const dropdown = document.getElementById("categoryDropdown");
    if (!dropdown || !text) return;
    const option = Array.from(dropdown.options).find(item =>
        item.textContent.trim().toLowerCase() === text || item.value.trim().toLowerCase() === text
    );
    if (option) {
        dropdown.value = option.value;
        dropdown.dispatchEvent(new Event("change", { bubbles: true }));
    }
});

// =====================================
// RENDER CATEGORY CHIPS
// =====================================

function renderSelectedCategories(){

    const container =
        document.getElementById(
            "selectedCategoryContainer"
        );

    if(!container){
        return;
    }

    container.innerHTML="";
    const categorySearch = document.getElementById("categorySearch");
    if (categorySearch) {
        const selected = selectedCategoryBasket[0];
        const option = Array.from(document.getElementById("categoryDropdown")?.options || [])
            .find(item => item.value === selected);
        categorySearch.value = option ? option.textContent : (selected || "");
    }

    selectedCategoryBasket
    .slice(0, 1)
    .forEach(category=>{

        const chip =
            document.createElement("span");

        chip.className="selected-chip";

        chip.innerHTML=`

            ${formatCategoryName(category)}

            <button
                data-category="${category}"
                type="button">

                ×

            </button>

        `;

        container.appendChild(chip);

    });

    container
    .querySelectorAll("button")
    .forEach(btn=>{

        btn.onclick=()=>{

            selectedCategoryBasket=

                selectedCategoryBasket.filter(

                    x=>x!==btn.dataset.category

                );

            renderSelectedCategories();

            generateChecklist();

        };

    });

}


// =====================================
// LOAD EXISTING VALIDATION
// =====================================

function loadExistingValidation(){

    if(!currentSKU){
        return;
    }

   const saved =
    getValidation(currentSKU.id);

    clearValidationForm();

    if(!saved){
        return;
    }

    document.getElementById("drawingPage").value =
        saved.drawingPage || "";

    if(saved.drawingPage){

    goToPDFPage(saved.drawingPage);

}

    document.getElementById("gfcQty").value =
        saved.gfcQty || "";

const radio = document.querySelector(

`input[name="drawingStatus"][value="${saved.drawingStatus}"]`

);

if(radio){

    radio.checked = true;

}

toggleDrawingStatus();
    
    document.getElementById("overallRemarks").value =
        saved.overallRemarks || "";
    document.getElementById("elevationNo").value =
    saved.elevationNo || "";

document.getElementById("qtyValidation").value =
    saved.qtyValidation || "";

document.getElementById("missingElevation").value =
    saved.missingElevation || "";

document.getElementById("missingRemarks").value =
    saved.missingRemarks || "";

    
    selectedCategoryBasket = (saved.categories || []).slice(0, 1);

    renderSelectedCategories();

    generateChecklist();
    
console.log("CHECKLIST LOADED", saved.checklist);
    restoreChecklist(saved);

  

}


// =====================================
// RESTORE CHECKLIST
// =====================================

function restoreChecklist(saved){

    if(!saved.checklist){
        return;
    }

    saved.checklist.forEach(item=>{

        let wrapper = null;

        // NEW METHOD
        if(item.id){

            const radios =
                document.getElementsByName(item.id);

            if(radios.length){

                radios.forEach(r=>{

                    r.checked =
                        (r.value===item.status);

                });

                wrapper =
                    radios[0].closest(".checklist-item");

            }

        }

        // OLD METHOD (fallback)
        if(!wrapper){

            document
            .querySelectorAll(".checklist-item")
            .forEach(row=>{

                const title =
                    row.querySelector(".checklist-title")
                    .innerText
                    .trim();

                if(title===item.title?.trim()){

                    row.querySelectorAll(
                        'input[type="radio"]'
                    ).forEach(r=>{

                        r.checked =
                            (r.value===item.status);

                    });

                    wrapper = row;

                }

            });

        }

        if(wrapper){

            wrapper.querySelector(".item-remark").value =
                item.remark || "";

        }

    });

}

// =====================================
// UPDATE CURRENT SKU PANEL
// =====================================

const oldRenderCurrentSKU =
    renderCurrentSKU;

renderCurrentSKU=function(){

    oldRenderCurrentSKU();

    loadExistingValidation();

}


// =====================================
// INITIAL POPULATION
// =====================================

populateCategoryDropdown();

// Project Master sidebar collapse / expand control.
(() => {
    const workspace = document.querySelector("#validationSection > .workspace");
    const toggle = document.getElementById("projectMasterToggleBtn");
    if (!workspace || !toggle) return;
    toggle.addEventListener("click", () => {
        const collapsed = workspace.classList.toggle("project-master-collapsed");
        toggle.setAttribute("aria-expanded", String(!collapsed));
        toggle.title = collapsed ? "Expand Project Master" : "Collapse Project Master";
        toggle.textContent = collapsed ? "☰ Project Master" : "☰ Project Master";
        requestAnimationFrame(() => {
            if (typeof renderValidationDrawings === "function") renderValidationDrawings();
        });
    });
})();

// =====================================
// APP.JS - PART 3
// SAVE + NEXT + QUEUE STATUS
// =====================================


// =====================================
// SAVE CURRENT SKU
// =====================================

function saveCurrentValidation(showMessage = true){

    if(!currentSKU){
        return;
    }

   const record = {

    queueId: currentSKU.id,

    room: currentSKU.room,

    item: currentSKU.item,
         description: currentSKU.description,

    boqQty: currentSKU.qty,

    price: currentSKU.price,

    category: currentSKU.category,

  drawingStatus:

document.querySelector(
'input[name="drawingStatus"]:checked'
)?.value || "",
    

    drawingPage:
        document.getElementById("drawingPage").value,
       
    elevationNo:
        document.getElementById("elevationNo").value,

    gfcQty:
        document.getElementById("gfcQty").value,
       
    

    missingRemarks:
        document.getElementById("missingRemarks").value,

qtyValidation:
    document.getElementById("qtyValidation").value,

missingElevation:
    document.getElementById("missingElevation").value,
       
    overallRemarks:
        document.getElementById("overallRemarks").value,
    categories:
        JSON.parse(
            JSON.stringify(
                selectedCategoryBasket
            )
        ),

 checklist:
        JSON.parse(
            JSON.stringify(
                collectChecklist()
            )
        ),

   

    savedOn:
        new Date().toISOString()

   
};
    
learnDrawing(record);
   saveCurrentSKUValidation(record);
    
console.log("FULL RECORD", record);

   if(showMessage){

    currentSKU.status = "Completed";

    updateQueueStatus();

}

    if(showMessage){

        alert("Validation Saved");

    }

}


// =====================================
// SAVE & NEXT
// =====================================

function saveAndNext(){

    // Save current SKU
    saveCurrentValidation(false);

    // Mark completed only after Save & Next
    currentSKU.status = "Completed";

    updateQueueNavigator();

    // Move to next SKU
    if(currentQueueIndex < validationQueue.length - 1){

        loadQueueItem(currentQueueIndex + 1);

    }

}


// =====================================
// UPDATE QUEUE STATUS
// =====================================

function updateQueueStatus(){

    document
    .querySelectorAll(
        ".queue-item"
    )
    .forEach(row=>{

        const id=
            Number(row.dataset.id);

        const sku=

            validationQueue.find(

                x=>x.id===id

            );

        if(!sku){
            return;
        }

        const status=

            row.querySelector(
                ".queue-status"
            );

        status.innerText=
            sku.status;

    });

}


// =====================================
// PREVIOUS SKU
// =====================================

function previousSKU(){

    if(

        currentQueueIndex<=0

    ){

        return;

    }

    loadQueueItem(

        currentQueueIndex-1

    );

}


// =====================================
// NEXT SKU
// =====================================

function nextSKU(){

    if(

        currentQueueIndex>=

        validationQueue.length-1

    ){

        return;

    }

    loadQueueItem(

        currentQueueIndex+1

    );

}


// =====================================
// QUEUE SUMMARY
// =====================================

function getQueueProgress(){

    const completed=

        validationQueue.filter(

            x=>x.status==="Completed"

        ).length;

    return{

        completed,

        total:

            validationQueue.length

    };

}


// =====================================
// OPTIONAL TITLE UPDATE
// =====================================

function updateWindowTitle(){

    const progress=

        getQueueProgress();

    document.title=

        `(${progress.completed}/${progress.total}) SKU Validation`;

}
document
.getElementById(
    "saveValidationBtn"
)
?.addEventListener(

    "click",

    saveAndNext

);

// =====================================
// APP.JS - PART 4
// HELPERS + PROGRESS + RESET
// =====================================


// =====================================
// CLEAR CURRENT VALIDATION
// =====================================

function clearValidationForm(){

    const drawingPage =
        document.getElementById("drawingPage");
    const elevation =
    document.getElementById("elevationNo");

if(elevation)
    elevation.value="";

    if(drawingPage)
        drawingPage.value="";

    const gfcQty =
        document.getElementById("gfcQty");

    if(gfcQty)
        gfcQty.value="";

    const remarks =
        document.getElementById("overallRemarks");

    if(remarks)
        remarks.value="";

    // Clear Drawing Status selection
    document
    .querySelectorAll(
        'input[name="drawingStatus"]'
    )
    .forEach(r => r.checked = false);

    // Clear new fields
    document.getElementById("qtyValidation").value = "";

    document.getElementById("missingElevation").value = "";

    document.getElementById("missingRemarks").value = "";

    // Update UI
    toggleDrawingStatus();

    // Clear categories
    selectedCategoryBasket = [];

    renderSelectedCategories();

    generateChecklist();

}


// =====================================
// GO TO FIRST PENDING SKU
// =====================================

function goToFirstPending(){

    const index =

        validationQueue.findIndex(

            sku=>sku.status!=="Completed"

        );

    if(index>=0){

        loadQueueItem(index);

    }

}


// =====================================
// VALIDATION SUMMARY
// =====================================

function refreshProgress(){

    const completed =

        validationQueue.filter(

            x=>x.status==="Completed"

        ).length;

    const total =
        validationQueue.length;

    console.log(

        `Progress : ${completed}/${total}`

    );

    updateWindowTitle();

}


// =====================================
// OVERRIDE SAVE
// =====================================

const originalSaveAndNext =
    saveAndNext;

saveAndNext=function(){

    originalSaveAndNext();

    refreshProgress();

};


// =====================================
// AUTO SCROLL ACTIVE ITEM
// =====================================



    const active =

        document.querySelector(
            ".queue-item.active"
        );

    if(active){

        active.scrollIntoView({

            behavior:"smooth",

            block:"nearest"

        });

    

};


// =====================================
// PROJECT START
// =====================================

const oldInitializeValidationQueue =
    initializeValidationQueue;

initializeValidationQueue=function(){

    oldInitializeValidationQueue();

    refreshProgress();

};


// =====================================
// VALIDATION COMPLETE
// =====================================

function isValidationComplete(){

    return validationQueue.every(

        sku=>sku.status==="Completed"

    );

}


// =====================================
// FINISH MESSAGE
// =====================================

function checkCompletion(){

    if(

        isValidationComplete()

    ){

        alert(

            "Project Validation Completed."

        );

    }

}





// =====================================
// OVERRIDE SAVE AGAIN
// =====================================

const oldSave =
    saveCurrentValidation;

saveCurrentValidation=function(show=true){

    oldSave(show);

    checkCompletion();

};

function toggleDrawingStatus(){

    const status =
        document.querySelector(
            'input[name="drawingStatus"]:checked'
        )?.value;

    document
        .getElementById("foundSection")
        .classList.toggle(
            "hidden",
            status!=="FOUND"
        );

    document
        .getElementById("notFoundSection")
        .classList.toggle(
            "hidden",
            status!=="NOT_FOUND"
        );

    document
        .querySelector(".category-panel")
        .classList.toggle(
            "hidden",
            status!=="FOUND"
        );

}

document
.querySelectorAll(
    'input[name="drawingStatus"]'
)
.forEach(r=>{

    r.addEventListener(
        "change",
        toggleDrawingStatus
    );

});

toggleDrawingStatus();

function updateQtyValidation(){

    if(!currentSKU){
        return;
    }

    const boq =
        Number(currentSKU.qty);

    const gfc =
        Number(
            document.getElementById("gfcQty").value || 0
        );

    let status="OK";

    if(gfc<boq){

        status="LOW";

    }

    else if(gfc>boq){

        status="HIGH";

    }

    document
        .getElementById("qtyValidation")
        .value =

        `BOQ:${boq} | GFC:${gfc} | ${status}`;

}
document
.getElementById("gfcQty")
.addEventListener(
    "input",
    updateQtyValidation
);





document
.getElementById("prevSkuBtn")
.addEventListener("click",()=>{

    saveCurrentValidation(false);

    if(currentQueueIndex>0){

        loadQueueItem(currentQueueIndex-1);

    }

});

document
.getElementById("nextSkuBtn")
.addEventListener("click",()=>{

    saveCurrentValidation(false);

    if(

        currentQueueIndex <
        validationQueue.length-1

    ){

        loadQueueItem(currentQueueIndex+1);

    }

});

document
.getElementById("skuNavigator")
.onclick=openJumpModal;



const jumpSearch =
    document.getElementById("jumpSearch");

if (jumpSearch) {

    jumpSearch.addEventListener("input", function () {

        const text = this.value.toLowerCase();

        document
            .querySelectorAll(".jump-row")
            .forEach(row => {

                row.style.display =
                    row.innerText
                        .toLowerCase()
                        .includes(text)
                        ? "block"
                        : "none";

            });

    });

}

document
.querySelectorAll(
    'input[name="drawingStatus"]'
)
.forEach(radio => {

    radio.addEventListener(
        "change",
        toggleDrawingStatus
    );

});

document
.getElementById("drawingPage")
.addEventListener("input",function(){

    this.classList.remove("suggested");

});

document
.getElementById("drawingPage")
.addEventListener("input",()=>{

const prediction =
    document.getElementById("predictionMessage");

if(prediction){

    prediction.innerHTML = "";

}

    document
    .getElementById("drawingPage")
    .classList
    .remove("suggested");

});

// Room-scoped SKU navigation. The master validation queue remains the source of truth;
// navigation is restricted to the active room and preserves each SKU's saved state.
function getActiveRoomQueueIndexes(roomName = currentSKU?.room) {
    return validationQueue.map((item, index) => ({ item, index }))
        .filter(entry => entry.item.room === roomName).map(entry => entry.index);
}

async function switchValidationRoom(roomName) {
    if (!roomName) return;
    if (currentSKU) saveCurrentValidation(false);
    const indexes = getActiveRoomQueueIndexes(roomName);
    if (!indexes.length) return;
    const nextIndex = indexes.find(index => validationQueue[index].status !== "Completed");
    await loadQueueItem(nextIndex ?? indexes[0]);
    if (typeof renderValidationRoomSidebar === "function") renderValidationRoomSidebar();
}

async function navigateWithinActiveRoom(direction) {
    if (!currentSKU) return;
    saveCurrentValidation(false);
    const indexes = getActiveRoomQueueIndexes(currentSKU.room);
    const position = indexes.indexOf(currentQueueIndex);
    const target = indexes[position + direction];
    if (target !== undefined) {
        await loadQueueItem(target);
        return;
    }
    if (direction > 0) {
        const rooms = [...new Set(validationQueue.map(item => item.room))];
        const roomPosition = rooms.indexOf(currentSKU.room);
        const nextRoom = rooms.slice(roomPosition + 1).find(room => getActiveRoomQueueIndexes(room).length);
        if (nextRoom) {
            const nextRoomIndexes = getActiveRoomQueueIndexes(nextRoom);
            const firstPending = nextRoomIndexes.find(index => validationQueue[index].status !== "Completed");
            await loadQueueItem(firstPending ?? nextRoomIndexes[0]);
            if (typeof renderValidationRoomSidebar === "function") renderValidationRoomSidebar();
        } else {
            alert("All rooms have been reviewed.");
        }
    }
}

// Replace global-queue click handlers with room-scoped navigation.
["prevSkuBtn", "nextSkuBtn"].forEach(id => {
    const oldButton = document.getElementById(id);
    if (!oldButton) return;
    const button = oldButton.cloneNode(true);
    oldButton.replaceWith(button);
    button.addEventListener("click", () => navigateWithinActiveRoom(id === "prevSkuBtn" ? -1 : 1));
});

// Save & Next follows the current room, then advances to the next room.
const originalSaveNextButton = document.getElementById("saveValidationBtn");
if (originalSaveNextButton) {
    const saveNextButton = originalSaveNextButton.cloneNode(true);
    originalSaveNextButton.replaceWith(saveNextButton);
    saveNextButton.textContent = "Save & Next SKU";
    saveNextButton.addEventListener("click", event => {
        event.preventDefault();
        if (!currentSKU) return;
        saveCurrentValidation(false);
        currentSKU.status = "Completed";
        updateQueueNavigator();
        navigateWithinActiveRoom(1);
        if (typeof renderValidationRoomSidebar === "function") renderValidationRoomSidebar();
    });
}


// Display progress relative to the selected room, not the entire project queue.
const baseUpdateQueueNavigator = updateQueueNavigator;
updateQueueNavigator = function () {
    if (!currentSKU) return baseUpdateQueueNavigator();
    const roomIndexes = getActiveRoomQueueIndexes(currentSKU.room);
    const position = roomIndexes.indexOf(currentQueueIndex) + 1;
    const navRoom = document.getElementById("navRoom");
    const navSku = document.getElementById("navSku");
    const navProgress = document.getElementById("navProgress");
    if (navRoom) navRoom.textContent = currentSKU.room;
    if (navSku) navSku.textContent = currentSKU.item;
    if (navProgress) navProgress.textContent = `${position} / ${roomIndexes.length} • ${currentSKU.status}`;
};
