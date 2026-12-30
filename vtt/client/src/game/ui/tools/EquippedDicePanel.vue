<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from "vue";
import { useI18n } from "vue-i18n";
import { POSITION, useToast } from "vue-toastification";

import { criticalExpression, equippedDiceState } from "../../systems/dice/equipment";
import type { EquippedDiceAction, EquippedDiceItem } from "../../systems/dice/equipment";
import { diceTool } from "../../tools/variants/dice";

const { embedded = false } = defineProps<{ embedded?: boolean }>();

const { t } = useI18n();
const toast = useToast();
const messageType = "MAPA_GRID_EQUIPPED_DICE";
const requestType = "MAPA_GRID_REQUEST_EQUIPPED_DICE";

function getSheetOrigin(): string | undefined {
    const raw = new URLSearchParams(window.location.search).get("sheetOrigin");
    if (raw === null) return undefined;
    if (raw === "null") return raw;

    try {
        const url = new URL(raw);
        if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== raw) return undefined;
        return url.origin;
    } catch {
        console.warn("Ignoring an invalid character sheet origin");
        return undefined;
    }
}

const sheetOrigin = getSheetOrigin();

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function parseAction(value: unknown): EquippedDiceAction | undefined {
    if (!isRecord(value) || typeof value.label !== "string" || typeof value.expression !== "string") return undefined;
    if (value.label.length > 40 || value.expression.length > 64) return undefined;
    if (!/^[\d dD+\-*/().]+$/.test(value.expression)) return undefined;
    return { label: value.label, expression: value.expression };
}

function parseItems(value: unknown): EquippedDiceItem[] | undefined {
    if (!Array.isArray(value) || value.length > 100) return undefined;

    const items: EquippedDiceItem[] = [];
    for (const entry of value) {
        if (
            !isRecord(entry) ||
            typeof entry.id !== "string" ||
            typeof entry.name !== "string" ||
            entry.id.length > 80 ||
            entry.name.length > 120
        ) {
            console.warn("Ignoring an invalid equipped item from the character sheet", entry);
            continue;
        }

        const attack = parseAction(entry.attack);
        const damage = parseAction(entry.damage);
        let critical = parseAction(entry.critical);
        const critRange =
            typeof entry.critRange === "number" &&
            Number.isInteger(entry.critRange) &&
            entry.critRange >= 2 &&
            entry.critRange <= 20
                ? entry.critRange
                : undefined;
        const critBonus =
            typeof entry.critBonus === "number" &&
            Number.isInteger(entry.critBonus) &&
            entry.critBonus >= -20 &&
            entry.critBonus <= 100
                ? entry.critBonus
                : undefined;
        // Ficha antiga pode mandar so o bonus: o critico nasce do dano.
        if (critical === undefined && damage !== undefined && critBonus !== undefined && critBonus !== 0) {
            const expression = criticalExpression(damage.expression, 2, critBonus);
            if (expression !== undefined) {
                critical = { label: t("game.ui.tools.EquippedDicePanel.critical_damage"), expression };
            }
        }
        if (entry.attack !== undefined && attack === undefined) {
            console.warn("Ignoring an invalid attack roll from the character sheet", entry.id);
        }
        if (entry.damage !== undefined && damage === undefined) {
            console.warn("Ignoring an invalid damage roll from the character sheet", entry.id);
        }
        if (attack === undefined && damage === undefined && critical === undefined) continue;

        items.push({
            id: entry.id,
            name: entry.name,
            ...(attack === undefined ? {} : { attack }),
            ...(damage === undefined ? {} : { damage }),
            ...(critical === undefined ? {} : { critical }),
            ...(critRange === undefined ? {} : { critRange }),
            ...(critBonus === undefined ? {} : { critBonus }),
        });
    }
    return items;
}

function receiveSheetData(event: MessageEvent<unknown>): void {
    if (
        window.opener === null ||
        event.source !== window.opener ||
        sheetOrigin === undefined ||
        event.origin !== sheetOrigin ||
        !isRecord(event.data) ||
        event.data.type !== messageType
    ) {
        return;
    }

    const items = parseItems(event.data.items);
    if (items === undefined) {
        console.error("The character sheet sent an invalid equipped dice payload");
        toast.error(t("game.ui.tools.EquippedDicePanel.invalid_data"), { position: POSITION.TOP_RIGHT });
        return;
    }
    equippedDiceState.items = items;
    equippedDiceState.received = true;
}

function requestSheetData(): void {
    if (window.opener === null || sheetOrigin === undefined) return;
    window.opener.postMessage({ type: requestType }, sheetOrigin === "null" ? "*" : sheetOrigin);
}

onMounted(() => {
    window.addEventListener("message", receiveSheetData);
    requestSheetData();
});

onBeforeUnmount(() => window.removeEventListener("message", receiveSheetData));

watch(
    () => equippedDiceState.open,
    (open) => {
        if (open) requestSheetData();
    },
);

function close(): void {
    equippedDiceState.open = false;
}

async function roll(item: EquippedDiceItem, action: EquippedDiceAction): Promise<void> {
    try {
        await diceTool.roll(action.expression, { label: `${item.name} - ${action.label}`, use3d: false });
    } catch (error) {
        console.error("Could not roll an equipped item", error);
        toast.error(error instanceof Error ? error.message : t("game.ui.tools.EquippedDicePanel.roll_failed"), {
            position: POSITION.TOP_RIGHT,
        });
    }
}
</script>

<template>
    <section
        v-if="embedded || equippedDiceState.open"
        class="equipped-dice-panel"
        :class="{ 'is-embedded': embedded }"
        role="dialog"
        aria-modal="false"
        :aria-label="t('game.ui.tools.EquippedDicePanel.title')"
    >
        <header v-if="!embedded" class="panel-header">
            <div>
                <strong>{{ t("game.ui.tools.EquippedDicePanel.title") }}</strong>
                <span>{{ t("game.ui.tools.EquippedDicePanel.subtitle") }}</span>
            </div>
            <button type="button" class="close-button" :aria-label="t('common.close')" @click="close">×</button>
        </header>

        <p v-if="!equippedDiceState.received" class="panel-message">
            {{ t("game.ui.tools.EquippedDicePanel.not_linked") }}
        </p>
        <p v-else-if="equippedDiceState.items.length === 0" class="panel-message">
            {{ t("game.ui.tools.EquippedDicePanel.no_items") }}
        </p>
        <ul v-else class="item-list">
            <li v-for="item in equippedDiceState.items" :key="item.id" class="item">
                <strong class="item-name">{{ item.name }}</strong>
                <span v-if="item.critRange !== undefined && item.critRange < 20" class="crit-info">
                    {{ t("game.ui.tools.EquippedDicePanel.crit_range", { range: `${item.critRange}-20` }) }}
                </span>
                <span v-if="item.critBonus" class="crit-info">
                    {{
                        t("game.ui.tools.EquippedDicePanel.crit_bonus", {
                            bonus: `${item.critBonus > 0 ? "+" : ""}${item.critBonus}`,
                        })
                    }}
                </span>
                <div class="roll-actions">
                    <button v-if="item.attack" type="button" @click="roll(item, item.attack)">
                        {{ item.attack.label }} <span>{{ item.attack.expression }}</span>
                    </button>
                    <button v-if="item.damage" type="button" @click="roll(item, item.damage)">
                        {{ item.damage.label }} <span>{{ item.damage.expression }}</span>
                    </button>
                    <button v-if="item.critical" type="button" class="critical-button" @click="roll(item, item.critical)">
                        {{ item.critical.label }} <span>{{ item.critical.expression }}</span>
                    </button>
                </div>
            </li>
        </ul>
    </section>
</template>

<style scoped lang="scss">
.equipped-dice-panel {
    position: fixed;
    z-index: 1000;
    right: 18rem;
    bottom: 1rem;
    width: min(22rem, calc(100vw - 2rem));
    max-height: min(70vh, 36rem);
    overflow: auto;
    padding: 1rem;
    border: 1px solid rgba(139, 92, 246, 0.3);
    border-radius: 1rem;
    background: rgba(15, 20, 32, 0.92);
    color: #e5e7eb;
    box-shadow:
        0 12px 40px rgba(0, 0, 0, 0.55),
        inset 0 1px rgba(255, 255, 255, 0.06);
    backdrop-filter: blur(14px);
}

.panel-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.8rem;

    > div {
        display: grid;
        gap: 0.25rem;
    }

    strong {
        color: #f5f3ff;
        font-size: 0.95rem;
    }

    span {
        color: #a5a3b8;
        font-size: 0.75rem;
    }
}

.close-button {
    width: 1.8rem;
    height: 1.8rem;
    border: 1px solid rgba(196, 181, 253, 0.25);
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.04);
    color: #ddd6fe;
    cursor: pointer;
    font: inherit;
    font-size: 1.25rem;
    line-height: 1;
}

.panel-message {
    margin: 0;
    padding: 0.9rem;
    border: 1px dashed rgba(139, 92, 246, 0.35);
    border-radius: 0.65rem;
    color: #c4c0d0;
    font-size: 0.82rem;
    line-height: 1.5;
}

.item-list {
    display: grid;
    gap: 0.55rem;
    margin: 0;
    padding: 0;
    list-style: none;
}

.item {
    display: grid;
    gap: 0.55rem;
    padding: 0.7rem;
    border: 1px solid rgba(139, 92, 246, 0.2);
    border-radius: 0.7rem;
    background: rgba(255, 255, 255, 0.035);
}

.item-name {
    overflow: hidden;
    color: #f4f1fb;
    font-size: 0.82rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.crit-info {
    justify-self: start;
    padding: 0.15rem 0.45rem;
    border: 1px solid rgba(224, 170, 255, 0.4);
    border-radius: 999px;
    color: #c4b5fd;
    font-size: 0.7rem;
    font-weight: 600;
}

.roll-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;

    button {
        min-height: 2.25rem;
        padding: 0.35rem 0.55rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.5rem;
        background: rgba(99, 102, 241, 0.14);
        color: #e9e5ff;
        cursor: pointer;
        font: inherit;
        font-size: 0.75rem;

        &:hover {
            border-color: rgba(196, 181, 253, 0.7);
            background: rgba(139, 92, 246, 0.28);
        }
    }

    span {
        margin-left: 0.25rem;
        color: #c4b5fd;
        font-family: ui-monospace, monospace;
    }

    .critical-button {
        border-color: rgba(224, 170, 255, 0.55);
        background: rgba(139, 92, 246, 0.22);
        color: #f3e8ff;
    }
}

.equipped-dice-panel.is-embedded {
    position: static;
    width: auto;
    max-height: none;
    overflow: visible;
    padding: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
}
</style>
