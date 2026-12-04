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
        <header class="vision-header">
            <strong>{{ t("game.ui.tools.VisionTool.title") }}</strong>
            <span>{{ t("game.ui.tools.VisionTool.description") }}</span>
        </header>
        <button
            v-if="gameState.reactive.isDm"
            type="button"
            class="fog-toggle"
            :class="{ active: locationSettingsState.reactive.fullFow.value }"
            :aria-pressed="locationSettingsState.reactive.fullFow.value"
            @click="toggleFog"
        >
            <span>{{ t("game.ui.tools.VisionTool.fog") }}</span>
            <span>{{
                locationSettingsState.reactive.fullFow.value
                    ? t("game.ui.tools.VisionTool.fog_enabled")
                    : t("game.ui.tools.VisionTool.fog_disabled")
            }}</span>
        </button>
        <section v-if="gameState.reactive.isDm" class="fog-zone-panel">
            <header>{{ t("game.ui.tools.VisionTool.zones_title") }}</header>
            <p>{{ t("game.ui.tools.VisionTool.zones_description") }}</p>
            <label class="fog-opacity">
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
            <button type="button" class="fog-edit-button" @click="openFogPainter">
                {{ t("game.ui.tools.VisionTool.paint_zones") }}
            </button>
        </section>
        <p v-else class="fog-hint">{{ t("game.ui.tools.VisionTool.fog_dm_only") }}</p>
        <button
            v-for="token in tokens"
            :key="token.id"
            type="button"
            class="token"
            :class="{ selected: selection.has(token.id) }"
            :aria-pressed="selection.has(token.id)"
            @click="toggle(token.id)"
        >
            <img v-if="getImageSrc(token) !== ''" :src="getImageSrc(token)" width="30px" height="30px" alt="" />
            <span v-else class="token-placeholder">{{ getTokenName(token).slice(0, 1).toUpperCase() }}</span>
            <span class="token-name">{{ getTokenName(token) }}</span>
            <span class="token-state">{{
                selection.has(token.id) ? t("game.ui.tools.VisionTool.active") : t("game.ui.tools.VisionTool.inactive")
            }}</span>
        </button>
        <p v-if="tokens.length === 0" class="vision-empty">
            {{ t("game.ui.tools.VisionTool.empty") }}
        </p>
    </div>
</template>

<style scoped lang="scss">
.vision-tool {
    display: block;
    width: 17rem;
    min-width: 0;
    padding: 0.7rem;
}

.vision-header {
    display: grid;
    gap: 0.2rem;
    margin-bottom: 0.5rem;

    strong {
        color: #f5eafa;
        font-size: 0.88rem;
    }

    span {
        color: #b6a8bb;
        font-size: 0.7rem;
        line-height: 1.3;
    }
}

.fog-toggle {
    display: flex;
    width: 100%;
    min-height: 2.2rem;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 0.45rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid rgba(139, 92, 246, 0.32);
    border-radius: 0.5rem;
    background: rgba(99, 102, 241, 0.1);
    color: #e5e7eb;
    cursor: pointer;
    font: inherit;
    font-size: 0.72rem;
    text-align: left;

    &:hover,
    &.active {
        border-color: rgba(196, 181, 253, 0.65);
        background: rgba(139, 92, 246, 0.22);
    }

    > span:last-child {
        color: #c4b5fd;
        font-size: 0.66rem;
    }
}

.fog-hint {
    margin: 0 0 0.45rem;
    color: #a5a3b8;
    font-size: 0.66rem;
}

.fog-zone-panel {
    display: grid;
    gap: 0.35rem;
    margin-bottom: 0.45rem;
    padding: 0.55rem;
    border: 1px solid rgba(139, 92, 246, 0.25);
    border-radius: 0.5rem;
    background: rgba(99, 102, 241, 0.07);

    header {
        color: #eee3f3;
        font-size: 0.74rem;
        font-weight: 650;
    }

    p {
        margin: 0;
        color: #b6a8bb;
        font-size: 0.66rem;
        line-height: 1.3;
    }
}

.fog-opacity {
    display: grid;
    gap: 0.15rem;
    color: #d7cbdc;
    font-size: 0.66rem;

    input {
        width: 100%;
        accent-color: #b66bd0;
    }
}

.fog-edit-button {
    min-height: 1.9rem;
    padding: 0.3rem 0.5rem;
    border: 1px solid rgba(192, 132, 212, 0.3);
    border-radius: 0.4rem;
    background: rgba(156, 39, 176, 0.16);
    color: #f5eafa;
    cursor: pointer;
    font: inherit;
    font-size: 0.68rem;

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
        flex: 0 0 auto;
        color: #aa99b1;
        font-size: 0.65rem;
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

    .token-state {
        color: #e0aaff;
    }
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
