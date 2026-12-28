<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import ColourPicker from "../../../core/components/ColourPicker.vue";
import { GridType } from "../../../core/grid";
import { baseAdjust } from "../../../core/http";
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
        width: 1.85rem;
        min-width: 1.85rem;
        align-items: center;
        justify-content: center;
        min-height: 1.85rem;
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
    width: 1.85rem;
    min-height: 1.85rem;
    flex: 0 0 1.85rem;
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
    padding: 0.2rem 0.3rem;
    border: 1px solid rgba(148, 163, 184, 0.22);
    border-radius: 0.45rem;
    background: rgba(255, 255, 255, 0.035);

    input {
        width: 100%;
        min-width: 0;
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
        width: 0.95rem;
        height: 0.95rem;
        flex: 0 0 auto;
        margin: 0;
        accent-color: #9c27b0;
    }
}

.colour-option {
    margin-left: auto;
}

@media (max-width: 520px) {
    .spell-tool {
        min-width: 0;
    }
}
</style>
