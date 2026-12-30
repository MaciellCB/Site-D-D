<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import ColourPicker from "../../../core/components/ColourPicker.vue";
import { arrToToggleGroup } from "../../../core/components/toggleGroup";
import ToggleGroup from "../../../core/components/ToggleGroup.vue";
import { useModal } from "../../../core/plugins/modals/plugin";
import { getColour } from "../../colour";
import { gameState } from "../../systems/game/state";
import { DOOR_TOGGLE_MODES } from "../../systems/logic/door/models";
import { VisionBlock, visionBlocks, visionBlockI18nLabels } from "../../systems/properties/types";
import { locationSettingsSystem } from "../../systems/settings/location";
import { locationSettingsState } from "../../systems/settings/location/state";
import { DrawCategory, DrawMode, DrawShape, drawTool, FogPaintMode } from "../../tools/variants/draw";
import LogicPermissions from "../settings/shape/LogicPermissions.vue";

const { t } = useI18n();
const modals = useModal();

drawTool.setPromptFunction(modals.prompt);

const hasBrushSize = drawTool.hasBrushSize;
const modes = Object.values(DrawMode);
const categories = Object.values(DrawCategory);
const selected = drawTool.isActiveTool;
const shapes = Object.values(DrawShape);
const visionShapes = [DrawShape.Brush, DrawShape.Circle, DrawShape.Square];
const fogPaintModes = [FogPaintMode.Dense, FogPaintMode.Illuminable, FogPaintMode.Erase, FogPaintMode.None];

const showPermissions = ref(false);

const defaultColoursApply = computed(
    () => drawTool.state.blocksMovement || drawTool.state.blocksVision !== VisionBlock.No || drawTool.state.isDoor,
);

const translationMapping = {
    modes: {
        [DrawMode.Normal]: t("game.ui.tools.DrawTool.normal"),
        [DrawMode.Reveal]: t("game.ui.tools.DrawTool.reveal"),
        [DrawMode.Hide]: t("game.ui.tools.DrawTool.hide"),
        [DrawMode.Erase]: t("game.ui.tools.DrawTool.erase"),
    },
    shapes: {
        [DrawShape.Square]: t("game.ui.tools.DrawTool.square"),
        [DrawShape.Circle]: t("game.ui.tools.DrawTool.circle"),
        [DrawShape.Polygon]: t("game.ui.tools.DrawTool.draw-polygon"),
        [DrawShape.Brush]: t("game.ui.tools.DrawTool.paint-brush"),
        [DrawShape.Text]: t("game.ui.tools.DrawTool.text"),
    },
    categories: {
        [DrawCategory.Shape]: t("game.ui.tools.DrawTool.shape-category"),
        [DrawCategory.Vision]: t("game.ui.tools.DrawTool.vision-category"),
        [DrawCategory.Logic]: t("game.ui.tools.DrawTool.logic-category"),
    },
    fogModes: {
        [FogPaintMode.Dense]: t("game.ui.tools.DrawTool.fog_dense"),
        [FogPaintMode.Illuminable]: t("game.ui.tools.DrawTool.fog_illuminable"),
        [FogPaintMode.Erase]: t("game.ui.tools.DrawTool.fog_erase"),
        [FogPaintMode.None]: t("game.ui.tools.DrawTool.fog_stop"),
    },
};

function setFogOpacity(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    locationSettingsSystem.setFowOpacity(Number(target.value), locationSettingsState.raw.activeLocation, true);
}

const showBorderColour = computed(() => {
    if (drawTool.state.selectedShape === DrawShape.Brush) return false;
    if (drawTool.state.selectedShape === DrawShape.Polygon && !drawTool.state.isClosedPolygon) return false;
    return true;
});

const alerts = computed(() => {
    const a = new Set<string>();
    if (drawTool.state.blocksMovement || drawTool.state.blocksVision !== VisionBlock.No) {
        a.add(DrawCategory.Vision);
    }
    if (drawTool.state.isDoor) {
        a.add(DrawCategory.Logic);
    }
    return a;
});
</script>

<template>
    <div v-if="selected" class="tool-detail draw-tool-detail">
        <div id="draw-tool-categories">
            <div
                v-for="category in categories"
                :key="category"
                class="draw-category-option"
                :class="{
                    'draw-category-option-selected': drawTool.state.selectedCategory === category,
                    'draw-category-alert': drawTool.state.selectedCategory !== category && alerts.has(category),
                }"
                :title="translationMapping.categories[category]"
                @click="drawTool.state.selectedCategory = category"
            >
                <font-awesome-icon :icon="category" />
            </div>
        </div>
        <template v-if="drawTool.state.selectedCategory === DrawCategory.Shape">
            <div class="draw-center-header">{{ t("common.shape") }}</div>
            <div class="draw-select-group">
                <div
                    v-for="shape in shapes"
                    :key="shape"
                    class="draw-select-option"
                    :class="{ 'draw-select-option-selected': drawTool.state.selectedShape === shape }"
                    :title="translationMapping.shapes[shape]"
                    @click="drawTool.state.selectedShape = shape"
                >
                    <font-awesome-icon :icon="shape" />
                </div>
            </div>
            <div id="draw-colour-header">
                <div>{{ t("common.fill_color_short") }}</div>
                <div v-show="showBorderColour">{{ t("common.stroke_color_short") }}</div>
            </div>
            <div class="draw-select-group">
                <ColourPicker
                    v-if="!(drawTool.state.preferDefaultColours && defaultColoursApply)"
                    v-model:colour="drawTool.state.fillColour"
                    class="draw-select-option"
                    :class="{ 'radius-right': !showBorderColour }"
                    :title="t('game.ui.tools.DrawTool.foreground_color')"
                />
                <ColourPicker
                    v-else
                    :colour="getColour(drawTool.colours.value.fill, undefined)"
                    class="draw-select-option"
                    :class="{ 'radius-right': !showBorderColour }"
                    :disabled="true"
                    :title="t('game.ui.tools.DrawTool.prefer_default_colours_title')"
                />
                <ColourPicker
                    v-if="!(drawTool.state.preferDefaultColours && defaultColoursApply)"
                    v-model:colour="drawTool.state.borderColour"
                    class="draw-select-option"
                    :v-show="showBorderColour"
                    :title="t('game.ui.tools.DrawTool.background_color')"
                />
                <ColourPicker
                    v-else
                    :colour="getColour(drawTool.colours.value.stroke, undefined)"
                    class="draw-select-option"
                    :v-show="showBorderColour"
                    :disabled="true"
                    :title="t('game.ui.tools.DrawTool.prefer_default_colours_title')"
                />
            </div>
            <div v-show="drawTool.state.selectedShape === DrawShape.Polygon" class="draw-checkbox-line">
                <label for="polygon-close">{{ t("game.ui.tools.DrawTool.closed_polygon") }}</label>
                <input id="polygon-close" v-model="drawTool.state.isClosedPolygon" type="checkbox" />
            </div>
            <div v-show="hasBrushSize" class="draw-input-line">
                <label for="brush-size">{{ t("game.ui.tools.DrawTool.brush_size") }}</label>
                <input id="brush-size" v-model="drawTool.state.brushSize" type="input" />
            </div>
            <div v-show="drawTool.state.selectedShape === DrawShape.Text" class="draw-input-line">
                <label for="font-size">{{ t("game.ui.tools.DrawTool.font_size") }}</label>
                <input id="font-size" v-model="drawTool.state.fontSize" type="number" />
            </div>
        </template>
        <template v-else-if="drawTool.state.selectedCategory === DrawCategory.Vision">
            <div class="draw-center-header">{{ t("common.shape") }}</div>
            <div class="draw-select-group">
                <div
                    v-for="shape in visionShapes"
                    :key="shape"
                    class="draw-select-option"
                    :class="{ 'draw-select-option-selected': drawTool.state.selectedShape === shape }"
                    :title="translationMapping.shapes[shape]"
                    @click="drawTool.state.selectedShape = shape"
                >
                    <font-awesome-icon :icon="shape" />
                </div>
            </div>
            <section class="fog-zone-tool">
                <div v-if="gameState.reactive.isDm" class="draw-center-header">
                    {{ t("game.ui.tools.DrawTool.fog_zones") }}
                </div>
                <div v-if="gameState.reactive.isDm" class="fog-mode-group">
                    <button
                        v-for="mode in fogPaintModes"
                        :key="mode"
                        type="button"
                        :class="{ 'fog-mode-selected': drawTool.state.fogPaintMode === mode }"
                        @click="drawTool.state.fogPaintMode = mode"
                    >
                        {{ translationMapping.fogModes[mode] }}
                    </button>
                </div>
                <template v-if="drawTool.state.fogPaintMode !== FogPaintMode.None">
                    <div v-if="drawTool.state.selectedShape === DrawShape.Brush" class="draw-input-line">
                        <label for="fog-brush-size">{{ t("game.ui.tools.DrawTool.brush_size") }}</label>
                        <input id="fog-brush-size" v-model.number="drawTool.state.brushSize" type="number" min="1" />
                    </div>
                    <label v-if="gameState.reactive.isDm" class="fog-opacity-control">
                        <span>{{ t("game.ui.tools.VisionTool.dm_opacity") }}</span>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            :value="locationSettingsState.reactive.fowOpacity.value"
                            @input="setFogOpacity"
                        />
                    </label>
                    <small>{{ t("game.ui.tools.DrawTool.fog_zone_hint") }}</small>
                </template>
                <details v-else class="vision-blocker-settings">
                    <summary>{{ t("game.ui.tools.DrawTool.vision_blocker_settings") }}</summary>
                    <div class="draw-center-header">{{ t("game.ui.tools.DrawTool.mode") }}</div>
                    <div v-show="gameState.reactive.isDm" class="draw-select-group">
                        <ToggleGroup
                            v-model="drawTool.state.selectedMode"
                            :options="arrToToggleGroup(modes, translationMapping.modes)"
                            active-color="#8b5cf6"
                            color="rgba(139, 92, 246, 0.15)"
                            style="width: max-content"
                            :multi-select="false"
                        />
                    </div>
                    <div class="draw-checkbox-line">
                        <div>{{ t("game.ui.selection.edit_dialog.dialog.block_vision_light") }}</div>
                    </div>
                    <div style="display: flex">
                        <div style="flex-grow: 1"></div>
                        <ToggleGroup
                            v-model="drawTool.state.blocksVision"
                            :options="
                                visionBlocks.map((v) => ({
                                    label: t(
                                        `game.ui.selection.edit_dialog.properties.block_toggle.${visionBlockI18nLabels[v]}`,
                                    ),
                                    value: v,
                                }))
                            "
                            :disabled="drawTool.state.selectedMode !== 'normal'"
                            :multi-select="false"
                            active-color="#8b5cf6"
                            color="rgba(139, 92, 246, 0.15)"
                            style="width: max-content"
                        />
                    </div>
                    <small v-if="drawTool.state.blocksVision !== VisionBlock.No" class="draw-vision-hint">
                        {{ t("game.ui.tools.DrawTool.vision_blocker_hint") }}
                    </small>

                    <div class="draw-checkbox-line">
                        <label for="vision-dialog-movement-block-toggle">
                            {{ t("game.ui.selection.edit_dialog.dialog.block_movement") }}
                        </label>
                        <div>
                            <input
                                id="vision-dialog-movement-block-toggle"
                                v-model="drawTool.state.blocksMovement"
                                type="checkbox"
                                :disabled="drawTool.state.selectedMode !== 'normal'"
                                @click="drawTool.state.blocksMovement = !drawTool.state.blocksMovement"
                            />
                        </div>
                    </div>

                    <div class="draw-checkbox-line">
                        <label
                            for="vision-dialog-colour-override-toggle"
                            :title="t('game.ui.tools.DrawTool.prefer_default_colours_title')"
                        >
                            {{ t("game.ui.tools.DrawTool.prefer_default_colours") }}
                        </label>
                        <div>
                            <input
                                id="vision-dialog-colour-override-toggle"
                                v-model="drawTool.state.preferDefaultColours"
                                :disabled="!defaultColoursApply"
                                type="checkbox"
                            />
                        </div>
                    </div>
                </details>
            </section>
        </template>
        <template v-else>
            <teleport to="#teleport-modals">
                <LogicPermissions
                    v-model:visible="showPermissions"
                    v-model:permissions="drawTool.state.doorPermissions"
                />
            </teleport>
            <div class="draw-center-header">{{ t("game.ui.selection.edit_dialog.logic.logic") }}</div>
            <div class="header">{{ t("game.ui.selection.edit_dialog.logic.door") }}</div>
            <div class="draw-logic-flex">
                <label class="draw-logic-label" for="logic-dialog-door-toggle">{{ t("common.enabled") }}</label>
                <input
                    id="logic-dialog-door-toggle"
                    v-model="drawTool.state.isDoor"
                    class="draw-logic-checkbox"
                    type="checkbox"
                    @click="drawTool.state.isDoor = !drawTool.state.isDoor"
                />
            </div>
            <div class="draw-logic-flex">
                <label for="logic-dialog-door-toggles">{{ t("common.toggle") }}</label>
                <div class="selection-box">
                    <template v-for="mode of DOOR_TOGGLE_MODES" :key="mode">
                        <div
                            :class="{ 'selection-box-active': mode === drawTool.state.toggleMode }"
                            style="text-transform: capitalize"
                            @click="drawTool.state.toggleMode = mode"
                        >
                            {{ t(`common.${mode}`) }}
                        </div>
                    </template>
                </div>
            </div>
            <div class="draw-logic-flex">
                <label for="logic-dialog-door-config">{{ t("common.permission") }}</label>
                <font-awesome-icon id="logic-dialog-door-config" icon="cog" @click="showPermissions = true" />
            </div>
        </template>
    </div>
</template>

<style lang="scss">
#draw-tool-categories {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.15rem;
    font-size: 0.85rem;

    .draw-category-option {
        display: flex;
        justify-content: center;
        align-items: center;
        width: 1.85rem;
        height: 1.85rem;
        padding: 0.25rem;
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 0.45rem;
        background: rgba(255, 255, 255, 0.035);
        color: #cbd1df;

        &:hover {
            cursor: pointer;
            border-color: rgba(167, 139, 250, 0.55);
            background: rgba(99, 102, 241, 0.2);
            color: #fff;
        }
    }

    .draw-category-option-selected {
        border-color: rgba(167, 139, 250, 0.65);
        background: rgba(99, 102, 241, 0.3);
        color: #fff;
    }

    .draw-category-alert {
        border-color: rgba(255, 112, 82, 0.7);
        color: #ff9a85;
    }
}

.draw-center-header {
    display: none;
}

#draw-colour-header {
    display: none;
}

.draw-checkbox-line {
    display: grid;
    grid-template-columns: auto 25px;
    margin-top: 5px;
}

.draw-input-line {
    display: grid;
    grid-template-columns: auto 50px;
    margin-top: 5px;
}

.draw-vision-hint {
    display: block;
    margin-top: 0.35rem;
    color: #b6a8bb;
    font-size: 0.68rem;
    line-height: 1.3;
}

.fog-zone-tool {
    display: grid;
    gap: 0.4rem;
    margin-top: 0.55rem;
    padding-top: 0.45rem;
    border-top: 1px solid rgba(167, 139, 250, 0.2);

    > small {
        color: #b6a8bb;
        font-size: 0.66rem;
        line-height: 1.3;
    }
}

.fog-mode-group {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.25rem;

    button {
        min-height: 1.8rem;
        padding: 0.25rem 0.35rem;
        border: 1px solid rgba(167, 139, 250, 0.28);
        border-radius: 0.35rem;
        background: rgba(255, 255, 255, 0.03);
        color: #d7cbdc;
        cursor: pointer;
        font: inherit;
        font-size: 0.67rem;
    }

    .fog-mode-selected {
        border-color: rgba(129, 200, 160, 0.7);
        background: rgba(130, 200, 160, 0.16);
        color: #f5eafa;
    }
}

.fog-opacity-control {
    display: grid;
    gap: 0.15rem;
    color: #d7cbdc;
    font-size: 0.66rem;

    input {
        width: 100%;
        accent-color: #b66bd0;
    }
}

.vision-blocker-settings {
    margin-top: 0.2rem;
    padding-top: 0.35rem;
    border-top: 1px solid rgba(167, 139, 250, 0.2);

    > summary {
        margin-bottom: 0.35rem;
        color: #d7cbdc;
        cursor: pointer;
        font-size: 0.68rem;
    }
}

.draw-checkbox-options-line {
    display: grid;
    grid-template-columns: auto 25px 25px;
    align-items: center;
    margin-top: 5px;
}

.draw-select-group {
    display: flex;

    > .draw-select-option:first-of-type {
        border-top-left-radius: 10px;
        border-bottom-left-radius: 10px;
    }

    > .draw-select-option:last-of-type {
        border-top-right-radius: 10px;
        border-bottom-right-radius: 10px;
    }

    .draw-select-option {
        width: 1.85rem;
        height: 1.85rem;
        padding: 0.3rem;
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 0.45rem;
        flex: 0 0 1.85rem;
        display: flex;
        justify-content: center;
        align-items: center;
        font-size: 0.8rem;
        min-width: 0;
        background: rgba(255, 255, 255, 0.035);
        color: #cbd1df;
    }

    .radius-right {
        border-top-right-radius: 10px;
        border-bottom-right-radius: 10px;
    }

    .draw-select-option-selected,
    .draw-select-option:hover {
        border-color: rgba(167, 139, 250, 0.65);
        background: rgba(99, 102, 241, 0.3);
        color: #fff;
        cursor: pointer;
    }
}

.draw-logic-flex {
    display: flex;
    align-items: center;
    justify-content: space-between;

    > label {
        margin-right: 25px;
    }

    > svg,
    > input {
        justify-self: center;
        width: 200px !important;
    }
}

.selection-box {
    display: flex;
    flex-direction: row;
    margin: 16px 0;
    margin-left: 50px;

    > div {
        border: solid 1px;
        border-left: 0;
        padding: 7px;

        &:first-child {
            border: solid 1px;
            border-top-left-radius: 8px;
            border-bottom-left-radius: 8px;
        }

        &:last-child {
            border-top-right-radius: 8px;
            border-bottom-right-radius: 8px;
        }
    }
}

.selection-box > div:hover,
.selection-box-active {
    background-color: #8b5cf6;
    cursor: pointer;
}
</style>

<style scoped lang="scss">
.tool-detail {
    display: flex;
    min-height: 0;
    align-items: center;
    gap: 0.2rem;
    flex-wrap: wrap;
}

.header {
    display: flex;
    line-height: 0.1em;
    font-style: italic;
    overflow: hidden;
    padding: 0.5em;

    &:after {
        position: relative;
        width: 100%;
        border-bottom: 1px solid #000;
        content: "";
        margin-right: -100%;
        margin-left: 10px;
        display: inline-block;
    }
}
</style>
