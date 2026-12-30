<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import ColourPicker from "../../../core/components/ColourPicker.vue";
import { GridType } from "../../../core/grid";
import { baseAdjust } from "../../../core/http";
import type { LocalId } from "../../../core/id";
import { gameState } from "../../systems/game/state";
import { locationSettingsState } from "../../systems/settings/location/state";
import { SpellShape, spellTool } from "../../tools/variants/spell";

const { t } = useI18n();

const selected = spellTool.isActiveTool;

const isHexGrid = computed(() => locationSettingsState.reactive.gridType.value !== GridType.Square);

const shapes = computed(() => [
    SpellShape.Square,
    SpellShape.Circle,
    SpellShape.Cone,
    ...(isHexGrid.value ? [SpellShape.Hex] : []),
]);

const sizeInFeet = computed({
    get: () => Number(spellTool.getSizeInFeet().toFixed(1)),
    set: (value: number) => spellTool.setSizeInFeet(value),
});

const sizeInMeters = computed({
    get: () => Number(spellTool.getSizeInMeters().toFixed(1)),
    set: (value: number) => spellTool.setSizeInMeters(value),
});

function selectShape(shape: SpellShape): void {
    spellTool.setSpellShape(shape);
}

async function setInteractionMode(mode: "create" | "edit"): Promise<void> {
    await spellTool.setInteractionMode(mode);
}

// Tokens pegos pela area. Desenhar nao aplica nada: dano, cura e
// pedido de salvaguarda passam por confirmacao explicita aqui, e so o
// mestre de verdade ve os controles de aplicar.
const isDm = computed(() => gameState.reactive.isDm && !gameState.reactive.isFakePlayer);
const targets = computed(() => spellTool.state.targets);

// Fracao do valor por token: 1 cheio, 0.5 metade, 0 fora.
const picks = reactive(new Map<LocalId, number>());
watch(
    targets,
    (list) => {
        for (const target of list) {
            if (!picks.has(target.id)) picks.set(target.id, 1);
        }
    },
    { immediate: true },
);

const includedCount = computed(() => targets.value.filter((target) => (picks.get(target.id) ?? 0) > 0).length);

function toggleIncluded(id: LocalId): void {
    picks.set(id, (picks.get(id) ?? 0) > 0 ? 0 : 1);
}

function toggleHalf(id: LocalId): void {
    picks.set(id, (picks.get(id) ?? 1) === 0.5 ? 1 : 0.5);
}

const amount = ref<number | null>(null);
const saveAbility = ref("ability_dex");
const saveDc = ref<number | null>(null);
const abilities = ["ability_str", "ability_dex", "ability_con", "ability_int", "ability_wis", "ability_cha"];

type PendingAction = "damage" | "heal" | "save";
const pending = ref<PendingAction | undefined>(undefined);
const busy = ref(false);
const statusLines = ref<string[]>([]);

const canApply = computed(
    () =>
        isDm.value &&
        !busy.value &&
        includedCount.value > 0 &&
        amount.value !== null &&
        Number.isFinite(amount.value) &&
        amount.value > 0,
);
const canRequestSave = computed(
    () =>
        isDm.value &&
        !busy.value &&
        includedCount.value > 0 &&
        saveDc.value !== null &&
        Number.isFinite(saveDc.value) &&
        saveDc.value >= 1,
);

const pendingText = computed(() => {
    if (pending.value === "damage") {
        return t("game.ui.tools.SpellTool.confirm_damage", {
            amount: Math.floor(amount.value ?? 0),
            count: includedCount.value,
        });
    }
    if (pending.value === "heal") {
        return t("game.ui.tools.SpellTool.confirm_heal", {
            amount: Math.floor(amount.value ?? 0),
            count: includedCount.value,
        });
    }
    if (pending.value === "save") {
        return t("game.ui.tools.SpellTool.confirm_save", {
            ability: t(`game.ui.tools.SpellTool.${saveAbility.value}`),
            dc: Math.floor(saveDc.value ?? 0),
            count: includedCount.value,
        });
    }
    return "";
});

async function confirmPending(): Promise<void> {
    const action = pending.value;
    pending.value = undefined;
    if (action === undefined || busy.value) return;
    statusLines.value = [];

    if (action === "save") {
        const names = targets.value
            .filter((target) => (picks.get(target.id) ?? 0) > 0)
            .map((target) => target.name)
            .join(", ");
        spellTool.requestSavingThrow(
            t("game.ui.tools.SpellTool.save_message", {
                ability: t(`game.ui.tools.SpellTool.${saveAbility.value}`),
                dc: Math.floor(saveDc.value ?? 0),
                names,
            }),
        );
        statusLines.value = [t("game.ui.tools.SpellTool.save_sent")];
        return;
    }

    busy.value = true;
    try {
        const result = await spellTool.applyHpToTargets(action, Math.floor(amount.value ?? 0), picks);
        const lines: string[] = [];
        if (result.applied.length > 0) {
            lines.push(t("game.ui.tools.SpellTool.applied_result", { names: result.applied.join(", ") }));
        }
        if (result.skipped.length > 0) {
            lines.push(t("game.ui.tools.SpellTool.skipped_result", { names: result.skipped.join(", ") }));
        }
        if (result.failed.length > 0) {
            lines.push(t("game.ui.tools.SpellTool.failed_result", { names: result.failed.join(", ") }));
        }
        statusLines.value = lines;
    } finally {
        busy.value = false;
    }
}

function shapeLabel(shape: SpellShape): string {
    switch (shape) {
        case SpellShape.Square:
            return t("game.ui.tools.DrawTool.square");
        case SpellShape.Circle:
            return t("game.ui.tools.DrawTool.circle");
        case SpellShape.Cone:
            return t("game.ui.tools.DrawTool.cone");
        case SpellShape.Hex:
            return t("game.ui.tools.SpellTool.hexagon");
    }
}
</script>

<template>
    <div v-if="selected" class="tool-detail spell-tool-detail">
        <div class="spell-tool">
            <div class="spell-mode-toggle" role="group" :aria-label="t('game.ui.tools.SpellTool.mode')">
                <button
                    type="button"
                    :title="t('game.ui.tools.SpellTool.create_area')"
                    :aria-label="t('game.ui.tools.SpellTool.create_area')"
                    :class="{ 'mode-active': spellTool.state.interactionMode === 'create' }"
                    :aria-pressed="spellTool.state.interactionMode === 'create'"
                    @click="setInteractionMode('create')"
                >
                    <font-awesome-icon icon="plus" />
                </button>
                <button
                    type="button"
                    :title="t('game.ui.tools.SpellTool.edit_area')"
                    :aria-label="t('game.ui.tools.SpellTool.edit_area')"
                    :class="{ 'mode-active': spellTool.state.interactionMode === 'edit' }"
                    :aria-pressed="spellTool.state.interactionMode === 'edit'"
                    @click="setInteractionMode('edit')"
                >
                    <font-awesome-icon icon="pencil-alt" />
                </button>
            </div>
            <div class="selectgroup" role="group" :aria-label="t('game.ui.tools.SpellTool.shape')">
                <button
                    v-for="shape in shapes"
                    :key="shape"
                    type="button"
                    class="option"
                    :class="{ 'option-selected': spellTool.state.selectedSpellShape === shape }"
                    :aria-pressed="spellTool.state.selectedSpellShape === shape"
                    :aria-label="shapeLabel(shape)"
                    :title="shapeLabel(shape)"
                    @click="selectShape(shape)"
                >
                    <font-awesome-icon v-if="shape !== SpellShape.Cone && shape !== SpellShape.Hex" :icon="shape" />
                    <img v-else-if="shape === SpellShape.Cone" :src="baseAdjust('static/img/cone.svg')" alt="" />
                    <span v-else class="shape-hex-icon" aria-hidden="true"></span>
                </button>
            </div>
            <div class="spell-size-inputs">
                <div class="spell-input-with-unit">
                    <input
                        id="size-ft"
                        v-model.number="sizeInFeet"
                        type="number"
                        min="0.1"
                        step="1"
                        :aria-label="t('game.ui.tools.SpellTool.size_ft')"
                        :title="t('game.ui.tools.SpellTool.size_ft')"
                    />
                    <span>ft</span>
                </div>
                <div class="spell-input-with-unit">
                    <input
                        id="size-meters"
                        v-model.number="sizeInMeters"
                        type="number"
                        min="0.1"
                        step="0.1"
                        :aria-label="t('game.ui.tools.SpellTool.size_meters')"
                        :title="t('game.ui.tools.SpellTool.size_meters')"
                    />
                    <span>m</span>
                </div>
            </div>
            <div class="spell-appearance">
                <template v-if="isHexGrid">
                    <input
                        id="oddHexOrientation"
                        v-model="spellTool.state.oddHexOrientation"
                        type="checkbox"
                        :aria-label="t('game.ui.tools.SpellTool.alternate_hexes')"
                        :title="t('game.ui.tools.SpellTool.alternate_hexes')"
                        :disabled="spellTool.state.isEditing"
                    />
                </template>
                <ColourPicker
                    id="colour"
                    v-model:colour="spellTool.state.colour"
                    class="colour-option"
                    :title="t('game.ui.tools.DrawTool.background_color')"
                />
                <button
                    id="public"
                    type="button"
                    class="slider-checkbox"
                    :title="t('game.ui.tools.SpellTool.show_publicly')"
                    :aria-label="t('game.ui.tools.SpellTool.show_publicly')"
                    :aria-pressed="spellTool.state.showPublic"
                    @click="spellTool.state.showPublic = !spellTool.state.showPublic"
                ></button>
            </div>
        </div>
        <section v-if="spellTool.state.areaActive" class="spell-targets">
            <div class="spell-targets-title">
                {{ t("game.ui.tools.SpellTool.targets_title", { count: targets.length }) }}
            </div>
            <p v-if="targets.length === 0" class="spell-targets-empty">
                {{ t("game.ui.tools.SpellTool.targets_empty") }}
            </p>
            <ul v-else class="spell-targets-list">
                <li v-for="target in targets" :key="target.id" class="spell-target-row">
                    <label v-if="isDm" class="spell-target-check">
                        <input
                            type="checkbox"
                            :checked="(picks.get(target.id) ?? 0) > 0"
                            :aria-label="t('game.ui.tools.SpellTool.include_target', { name: target.name })"
                            @change="toggleIncluded(target.id)"
                        />
                    </label>
                    <span class="spell-target-name">
                        {{ target.name }}
                        <span v-if="target.isInvisible" class="spell-target-badge">
                            {{ t("game.ui.tools.SpellTool.target_invisible") }}
                        </span>
                    </span>
                    <span class="spell-target-hp">
                        <template v-if="target.hp">
                            {{ target.hp.value }}<template v-if="target.hp.max > 0"> / {{ target.hp.max }}</template>
                        </template>
                        <template v-else-if="target.hpSource === 'none'">
                            {{ t("game.ui.tools.SpellTool.target_no_hp") }}
                        </template>
                    </span>
                    <button
                        v-if="isDm"
                        type="button"
                        class="spell-target-half"
                        :class="{ 'is-half': picks.get(target.id) === 0.5 }"
                        :disabled="(picks.get(target.id) ?? 0) === 0"
                        :aria-pressed="picks.get(target.id) === 0.5"
                        @click="toggleHalf(target.id)"
                    >
                        {{
                            picks.get(target.id) === 0.5
                                ? t("game.ui.tools.SpellTool.half_damage")
                                : t("game.ui.tools.SpellTool.full_damage")
                        }}
                    </button>
                </li>
            </ul>
            <template v-if="isDm && targets.length > 0">
                <div class="spell-apply-row">
                    <input
                        v-model.number="amount"
                        type="number"
                        min="1"
                        inputmode="numeric"
                        :placeholder="t('game.ui.tools.SpellTool.amount')"
                        :aria-label="t('game.ui.tools.SpellTool.amount')"
                    />
                    <button type="button" class="is-damage" :disabled="!canApply" @click="pending = 'damage'">
                        {{ t("game.ui.tools.SpellTool.apply_damage") }}
                    </button>
                    <button type="button" class="is-heal" :disabled="!canApply" @click="pending = 'heal'">
                        {{ t("game.ui.tools.SpellTool.apply_heal") }}
                    </button>
                </div>
                <div class="spell-apply-row">
                    <select
                        v-model="saveAbility"
                        :aria-label="t('game.ui.tools.SpellTool.save_ability')"
                        :title="t('game.ui.tools.SpellTool.save_title')"
                    >
                        <option v-for="ability in abilities" :key="ability" :value="ability">
                            {{ t(`game.ui.tools.SpellTool.${ability}`) }}
                        </option>
                    </select>
                    <input
                        v-model.number="saveDc"
                        type="number"
                        min="1"
                        inputmode="numeric"
                        :placeholder="t('game.ui.tools.SpellTool.save_dc')"
                        :aria-label="t('game.ui.tools.SpellTool.save_dc')"
                    />
                    <button type="button" :disabled="!canRequestSave" @click="pending = 'save'">
                        {{ t("game.ui.tools.SpellTool.request_save") }}
                    </button>
                </div>
                <div v-if="pending" class="spell-confirm" role="alertdialog" :aria-label="pendingText">
                    <span>{{ pendingText }}</span>
                    <div class="spell-confirm-actions">
                        <button type="button" class="is-confirm" :disabled="busy" @click="confirmPending">
                            {{ t("game.ui.tools.SpellTool.confirm") }}
                        </button>
                        <button type="button" :disabled="busy" @click="pending = undefined">
                            {{ t("game.ui.tools.SpellTool.cancel") }}
                        </button>
                    </div>
                </div>
                <p v-for="line in statusLines" :key="line" class="spell-targets-status" role="status">{{ line }}</p>
            </template>
        </section>
    </div>
</template>

<style scoped lang="scss">
.spell-tool {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
}

.spell-mode-toggle {
    display: flex;
    gap: 0.2rem;

    button {
        display: flex;
        width: 2.75rem;
        min-width: 2.75rem;
        align-items: center;
        justify-content: center;
        min-height: 2.75rem;
        padding: 0.25rem;
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 0.45rem;
        background: rgba(255, 255, 255, 0.035);
        color: #cbd1df;
        cursor: pointer;
        font: inherit;
        font-size: 0.8rem;
    }

    button:hover,
    button.mode-active {
        border-color: rgba(167, 139, 250, 0.55);
        background: rgba(99, 102, 241, 0.28);
        color: #fff;
    }
}

.option {
    display: flex;
    width: 2.75rem;
    min-height: 2.75rem;
    flex: 0 0 2.75rem;
    align-items: center;
    justify-content: center;
    padding: 0.3rem;
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.035);
    color: #cbd1df;
    cursor: pointer;
    font: inherit;
    font-size: 0.8rem;
    line-height: 1;
    text-align: center;

    &:hover {
        border-color: rgba(167, 139, 250, 0.55);
        background: rgba(99, 102, 241, 0.2);
        color: #fff;
    }

    > svg,
    > img,
    > .shape-hex-icon {
        width: 1.15rem;
        height: 1.15rem;
        align-self: center;
        object-fit: contain;
    }
}

.shape-hex-icon {
    clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);
    background: currentColor;
}

.option-selected {
    border-color: rgba(167, 139, 250, 0.65);
    background: rgba(99, 102, 241, 0.3);
    color: #fff;
    box-shadow: inset 0 -2px #c9ad6a;
}

.option:disabled {
    cursor: not-allowed;
    opacity: 0.45;
}

.selectgroup {
    display: flex;
    gap: 0.2rem;
}

.spell-size-inputs {
    display: flex;
    gap: 0.2rem;
}

.spell-input-with-unit {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    width: 4.6rem;
    min-width: 0;
    min-height: 2.75rem;
    padding: 0.2rem 0.3rem;
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.035);

    input {
        width: 100%;
        min-width: 0;
        min-height: 2.75rem;
        padding: 0.2rem 0;
        border: 0;
        background: transparent;
        text-align: right;
        font-size: 0.72rem;
    }

    span {
        color: #aab2c3;
        font-size: 0.65rem;
    }
}

.spell-appearance {
    display: flex;
    align-items: center;
    gap: 0.3rem;

    input[type="checkbox"] {
        width: 1.4rem;
        height: 1.4rem;
        flex: 0 0 auto;
        margin: 0;
        accent-color: #9c27b0;
    }
}

.colour-option {
    margin-left: auto;
}

.spell-targets {
    margin-top: 0.5rem;
    padding-top: 0.5rem;
    border-top: 1px solid rgba(148, 163, 184, 0.22);
}

.spell-targets-title {
    color: #aab2c3;
    font-size: 0.72rem;
    font-weight: 750;
    letter-spacing: 0.06em;
    text-transform: uppercase;
}

.spell-targets-empty,
.spell-targets-status {
    margin: 0.35rem 0 0;
    color: #aab2c3;
    font-size: 0.82rem;
}

.spell-targets-list {
    display: flex;
    max-height: 11rem;
    flex-direction: column;
    gap: 0.15rem;
    margin: 0.35rem 0 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
}

.spell-target-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
    padding: 0.15rem 0.3rem;
    border-radius: 0.45rem;
    background: rgba(245, 158, 11, 0.08);
    font-size: 0.85rem;
}

.spell-target-check {
    display: flex;
    width: 2.75rem;
    min-height: 2.75rem;
    flex: 0 0 2.75rem;
    align-items: center;
    justify-content: center;
    cursor: pointer;

    input {
        width: 1.3rem;
        height: 1.3rem;
        margin: 0;
        accent-color: #f59e0b;
    }
}

.spell-target-name {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.spell-target-badge {
    color: #fbbf24;
    font-size: 0.72rem;
}

.spell-target-hp {
    color: #cbd1df;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.spell-target-half {
    min-width: 3.4rem;
    min-height: 2.75rem;
    padding: 0.25rem 0.45rem;
    border: 1px solid rgba(148, 163, 184, 0.3);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.04);
    color: #cbd1df;
    cursor: pointer;
    font: inherit;
    font-size: 0.78rem;

    &.is-half {
        border-color: rgba(245, 158, 11, 0.65);
        background: rgba(245, 158, 11, 0.18);
        color: #fff;
    }

    &:disabled {
        cursor: not-allowed;
        opacity: 0.45;
    }
}

.spell-apply-row {
    display: flex;
    gap: 0.35rem;
    margin-top: 0.4rem;

    input,
    select {
        min-width: 0;
        min-height: 2.75rem;
        padding: 0.3rem 0.45rem;
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 0.45rem;
        background: rgba(255, 255, 255, 0.04);
        color: inherit;
        font: inherit;
        font-size: 0.85rem;
    }

    input {
        width: 4.6rem;
        flex: 0 1 4.6rem;
    }

    select {
        flex: 1;
    }

    button {
        min-height: 2.75rem;
        flex: 1;
        padding: 0.3rem 0.45rem;
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 0.45rem;
        background: rgba(99, 102, 241, 0.18);
        color: #fff;
        cursor: pointer;
        font: inherit;
        font-size: 0.85rem;
        font-weight: 650;

        &.is-damage {
            border-color: rgba(220, 38, 38, 0.5);
            background: rgba(220, 38, 38, 0.18);
        }

        &.is-heal {
            border-color: rgba(74, 222, 128, 0.45);
            background: rgba(74, 222, 128, 0.14);
        }

        &:disabled {
            cursor: not-allowed;
            opacity: 0.45;
        }
    }
}

.spell-confirm {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.45rem;
    padding: 0.5rem;
    border: 1px solid rgba(245, 158, 11, 0.55);
    border-radius: 0.5rem;
    background: rgba(245, 158, 11, 0.1);
    font-size: 0.85rem;
}

.spell-confirm-actions {
    display: flex;
    gap: 0.35rem;

    button {
        min-height: 2.75rem;
        flex: 1;
        padding: 0.3rem 0.45rem;
        border: 1px solid rgba(148, 163, 184, 0.3);
        border-radius: 0.45rem;
        background: rgba(255, 255, 255, 0.04);
        color: #fff;
        cursor: pointer;
        font: inherit;
        font-size: 0.85rem;
        font-weight: 650;

        &.is-confirm {
            border-color: rgba(245, 158, 11, 0.7);
            background: rgba(245, 158, 11, 0.25);
        }

        &:disabled {
            cursor: not-allowed;
            opacity: 0.45;
        }
    }
}

@media (max-width: 520px) {
    .spell-tool {
        min-width: 0;
    }
}
</style>
