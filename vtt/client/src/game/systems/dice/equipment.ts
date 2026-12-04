import { reactive } from "vue";

export interface EquippedDiceAction {
    label: string;
    expression: string;
}

export interface EquippedDiceItem {
    id: string;
    name: string;
    attack?: EquippedDiceAction;
    damage?: EquippedDiceAction;
}

export const equippedDiceState = reactive({
    open: false,
    received: false,
    items: [] as EquippedDiceItem[],
});
