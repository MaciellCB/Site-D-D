import { POSITION, useToast } from "vue-toastification";

import type { Section } from "../../../core/components/contextMenu/types";
import { i18n } from "../../../i18n";
import { equippedDiceState } from "../../systems/dice/equipment";
import { roomState } from "../../systems/room/state";
import { diceTool } from "../../tools/variants/dice";

const toast = useToast();
const { t } = i18n.global;

const quickRolls = [4, 6, 8, 10, 12, 20, 100] as const;

async function roll(expression: string): Promise<boolean> {
    try {
        await diceTool.roll(expression, { label: expression, use3d: false });
        return true;
    } catch (error) {
        console.error("Could not roll dice from the context menu", error);
        toast.error(error instanceof Error ? error.message : t("game.ui.tools.EquippedDicePanel.roll_failed"), {
            position: POSITION.TOP_RIGHT,
        });
        return false;
    }
}

export function getDiceContextSections(): Section[] {
    if (!roomState.reactive.enableDice) return [];

    return [
        {
            title: t("game.ui.tools.DefaultContext.roll_dice"),
            subitems: quickRolls.map((sides) => ({
                title: `d${sides}`,
                action: () => roll(`1d${sides}`),
            })),
        },
        {
            title: t("game.ui.tools.DefaultContext.equipped_items"),
            action: () => {
                equippedDiceState.open = true;
                return true;
            },
        },
    ];
}
