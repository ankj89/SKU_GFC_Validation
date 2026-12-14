// =====================================
// GLOBAL STORE
// =====================================

let validationStore = [];

// Used by the existing Excel export module for quantity mismatch reporting.
let qtyValidationData = [];

function refreshQtyValidationData() {
    qtyValidationData = validationStore.map(record => {
        const boqQty = Number(record.boqQty || 0);
        const gfcQty = Number(record.gfcQty || 0);
        let status = "Pending";
        if (record.gfcQty !== "" && record.gfcQty !== null && record.gfcQty !== undefined) {
            if (gfcQty < boqQty) status = "Short";
            else if (gfcQty > boqQty) status = "More";
            else status = "Match";
        }
        return {
            page: record.drawingPage || "",
            room: record.room || "",
            item: record.item || "",
            boqQty,
            gfcQty,
            status
        };
    });
}


function saveCurrentSKUValidation(record){

    const existingIndex =

        validationStore.findIndex(

            x=>x.queueId===record.queueId

        );

    if(existingIndex>=0){

        validationStore[existingIndex]=record;

    }

    else{

        validationStore.push(record);

    }

    refreshQtyValidationData();

}

function getValidation(queueId){

    return validationStore.find(

        x=>x.queueId===queueId

    );

}

// =====================================
// EXPORT ACCESS
// =====================================

function getValidationStore() {

    return validationStore;

}


