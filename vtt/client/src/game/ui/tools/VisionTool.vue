<script setup lang="ts">
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../../assets/utils";
import type { LocalId } from "../../../core/id";
import { getShape } from "../../id";
import type { IShape } from "../../interfaces/shape";
import type { IAsset } from "../../interfaces/shapes/asset";
import { ToolName } from "../../models/tools";
import { accessSystem } from "../../systems/access";
import { accessState } from "../../systems/access/state";
import { gameState } from "../../systems/game/state";
import { getProperties } from "../../systems/properties/state";
import { VisionBlock } from "../../systems/properties/types";
import { locationSettingsSystem } from "../../systems/settings/location";
import { locationSettingsState } from "../../systems/settings/location/state";
import { activeTool } from "../../tools/tools";
import { DrawCategory, DrawMode, DrawShape, drawTool, FogPaintMode } from "../../tools/variants/draw";
import { visionTool } from "../../tools/variants/vision";

const { t } = useI18n();
const selected = visionTool.isActiveTool;

const tokens = computed(() => {
    const tokenIds = accessState.reactive.ownedTokens.get("vision") ?? new Set<LocalId>();
    return [...tokenIds]
        .map((id) => getShape(id))
        .filter((shape): shape is IShape => shape !== undefined && !(shape.options.skipDraw ?? false));
});
const selection = computed(() => {
    const activeTokens = accessState.reactive.activeTokenFilters.get("vision");
    if (activeTokens) return new Set(activeTokens);
    return new Set(accessState.reactive.ownedTokens.get("vision") ?? []);
});

function enableFogForVision(): void {
    if (!gameState.reactive.isDm) return;

    const location = locationSettingsState.raw.activeLocation;
    const maxRange = locationSettingsState.reactive.visionMaxRange.value;
    if (maxRange <= 0) {
        locationSettingsSystem.setVisionMaxRange(locationSettingsState.reactive.unitSize.value * 12, location, true);
    }
    if (!locationSettingsState.reactive.fowLos.value) {
        locationSettingsSystem.setFowLos(true, location, true);
    }
    if (!locationSettingsState.reactive.fullFow.value) {
        locationSettingsSystem.setFullFow(true, location, true);
    }
}

function toggleFog(): void {
    if (!gameState.reactive.isDm) return;

    const location = locationSettingsState.raw.activeLocation;
    if (locationSettingsState.reactive.fullFow.value) {
        locationSettingsSystem.setFullFow(false, location, true);
    } else {
        enableFogForVision();
    }
}

function setFogOpacity(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    locationSettingsSystem.setFowOpacity(Number(target.value), locationSettingsState.raw.activeLocation, true);
}

function openFogPainter(): void {
    if (!gameState.reactive.isDm) return;
    drawTool.state.fogPaintMode = FogPaintMode.Dense;
    drawTool.state.selectedMode = DrawMode.Normal;
    drawTool.state.selectedCategory = DrawCategory.Vision;
    drawTool.state.selectedShape = DrawShape.Brush;
    drawTool.state.blocksVision = VisionBlock.No;
    drawTool.state.blocksMovement = false;
    activeTool.value = ToolName.Draw;
}

function toggle(token: LocalId): void {
    if (selection.value.has(token)) accessSystem.removeActiveToken(token, "vision");
    else {
        accessSystem.addActiveToken(token, "vision");
        enableFogForVision();
    }
}

function getImageSrc(token: IShape): string {
    if (token.type === "assetrect") {
        return getImageSrcFromHash((token as IAsset).assetHash);
    }
    return "";
}

function getTokenName(token: IShape): string {
    return getProperties(token.id)?.name ?? t("game.ui.tools.VisionTool.unnamed_token");
}

watch(
    selected,
    (isSelected) => {
        if (isSelected && selection.value.size > 0) enableFogForVision();
    },
    { immediate: true },
);
</script>

<template>
    <div v-if="selected" class="tool-detail vision-tool">
        <button
            v-if="gameState.reactive.isDm"
            type="button"
            class="fog-toggle"
            :class="{ active: locationSettingsState.reactive.fullFow.value }"
            :title="t('game.ui.tools.VisionTool.fog')"
            :aria-label="t('game.ui.tools.VisionTool.fog')"
            :aria-pressed="locationSettingsState.reactive.fullFow.value"
            @click="toggleFog"
        >
            <font-awesome-icon icon="eye" />
        </button>
        <section v-if="gameState.reactive.isDm" class="fog-zone-panel">
            <label class="fog-opacity" :title="t('game.ui.tools.VisionTool.dm_opacity')">
                <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    :value="locationSettingsState.reactive.fowOpacity.value"
                    :aria-label="t('game.ui.tools.VisionTool.dm_opacity')"
                    @input="setFogOpacity"
                />
            </label>
            <button
                type="button"
                class="fog-edit-button"
                :title="t('game.ui.tools.VisionTool.paint_zones')"
                :aria-label="t('game.ui.tools.VisionTool.paint_zones')"
                @click="openFogPainter"
            >
                <font-awesome-icon icon="paint-brush" />
            </button>
        </section>
        <button
            v-for="token in tokens"
            :key="token.id"
            type="button"
            class="token"
            :class="{ selected: selection.has(token.id) }"
            :aria-label="`${getTokenName(token)}: ${
                selection.has(token.id) ? t('game.ui.tools.VisionTool.active') : t('game.ui.tools.VisionTool.inactive')
            }`"
            :aria-pressed="selection.has(token.id)"
            @click="toggle(token.id)"
        >
            <img v-if="getImageSrc(token) !== ''" :src="getImageSrc(token)" width="30px" height="30px" alt="" />
            <span v-else class="token-placeholder">{{ getTokenName(token).slice(0, 1).toUpperCase() }}</span>
            <span class="token-name">{{ getTokenName(token) }}</span>
            <span class="token-state" :class="{ active: selection.has(token.id) }" aria-hidden="true"></span>
        </button>
        <p v-if="tokens.length === 0" class="vision-empty">
            {{ t("game.ui.tools.VisionTool.empty") }}
        </p>
    </div>
</template>

<style scoped lang="scss">
.vision-tool {
    display: grid;
    width: 13rem;
    min-width: 0;
    gap: 0.35rem;
    padding: 0.7rem;
}

.fog-toggle {
    display: flex;
    width: 2.2rem;
    height: 2.2rem;
    align-items: center;
    justify-content: center;
    padding: 0.4rem;
    border: 1px solid rgba(139, 92, 246, 0.32);
    border-radius: 0.5rem;
    background: rgba(99, 102, 241, 0.1);
    color: #e5e7eb;
    cursor: pointer;
    font: inherit;
    font-size: 0.9rem;

    &:hover,
    &.active {
        border-color: rgba(196, 181, 253, 0.65);
        background: rgba(139, 92, 246, 0.22);
    }
}

.fog-zone-panel {
    display: flex;
    align-items: center;
    gap: 0.4rem;
}

.fog-opacity {
    flex: 1 1 auto;

    input {
        width: 100%;
        accent-color: #b66bd0;
    }
}

.fog-edit-button {
    display: grid;
    width: 2.2rem;
    height: 2.2rem;
    flex: 0 0 2.2rem;
    place-items: center;
    padding: 0;
    border: 1px solid rgba(192, 132, 212, 0.3);
    border-radius: 0.4rem;
    background: rgba(156, 39, 176, 0.16);
    color: #f5eafa;
    cursor: pointer;
    font: inherit;
    font-size: 0.9rem;

    &:hover {
        border-color: rgba(224, 170, 255, 0.65);
        background: rgba(156, 39, 176, 0.28);
    }
}

.token {
    display: flex;
    width: 100%;
    min-height: 2.5rem;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.35rem;
    padding: 0.35rem 0.45rem;
    border: 1px solid rgba(192, 132, 212, 0.24);
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.025);
    color: #d7cbdc;
    cursor: pointer;
    font: inherit;
    text-align: left;
    transition:
        background-color 150ms ease,
        border-color 150ms ease,
        color 150ms ease;

    &:hover {
        border-color: rgba(224, 170, 255, 0.55);
        background: rgba(156, 39, 176, 0.14);
        color: #fff;
    }

    &:last-child {
        margin-bottom: 0;
    }

    > img,
    .token-placeholder {
        width: 1.7rem;
        height: 1.7rem;
        flex: 0 0 1.7rem;
        border-radius: 0.4rem;
        object-fit: cover;
    }

    .token-name {
        min-width: 0;
        flex: 1 1 auto;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .token-state {
        width: 0.45rem;
        height: 0.45rem;
        flex: 0 0 0.45rem;
        border-radius: 50%;
        background: rgba(170, 153, 177, 0.55);
    }

    .token-state.active {
        background: #e0aaff;
        box-shadow: 0 0 0.5rem rgba(224, 170, 255, 0.65);
    }
}

.token-placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    background: #35213f;
    color: #e0aaff;
    font-size: 0.95rem;
    font-weight: 700;
}

.token.selected {
    border-color: rgba(224, 170, 255, 0.64);
    background: linear-gradient(105deg, rgba(126, 35, 148, 0.4), rgba(73, 34, 88, 0.3));
    color: #fff;
}

.vision-empty {
    margin: 0;
    padding: 0.6rem;
    border: 1px dashed rgba(192, 132, 212, 0.28);
    border-radius: 0.55rem;
    color: #aa99b1;
    font-size: 0.8rem;
}

@media (max-width: 520px) {
    .vision-tool {
        min-width: 0;
    }
}
</style>
