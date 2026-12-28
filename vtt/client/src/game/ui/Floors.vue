<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../assets/utils";
import type { DropAssetInfo } from "../dropAsset";
import { getAllShapes } from "../id";
import type { IAsset } from "../interfaces/shapes/asset";
import { assetGameState } from "../systems/assets/state";
import { openAssetManagerSearch } from "../systems/assets/ui";
import { floorSystem } from "../systems/floors";
import { gameState } from "../systems/game/state";

import { assetCategoryDefinitions } from "./assets/categories";

const { t } = useI18n();
const toolbarCollapsed = ref(false);

const activeCategory = computed(() => assetGameState.reactive.activeCategory);

const recentAssets = computed(() => {
    const category = activeCategory.value;
    if (category === null) return [];

    const categoryAssets = assetGameState.reactive.categoryAssets.get(category) ?? [];
    const assetsById = new Map(categoryAssets.map((asset) => [asset.assetId, asset]));
    const seen = new Set<number>();
    const recent = [];

    for (const shape of [...getAllShapes()].toReversed()) {
        if (shape.type !== "assetrect") continue;
        const assetId = (shape as IAsset).assetId;
        if (seen.has(assetId) || assetsById.get(assetId) === undefined) continue;
        seen.add(assetId);
        recent.push(assetsById.get(assetId)!);
        if (recent.length === 8) break;
    }

    return recent;
});

function toggleCategory(category: string): void {
    assetGameState.mutableReactive.activeCategory = assetGameState.raw.activeCategory === category ? null : category;
    floorSystem.invalidateAllFloors();
}

function startAssetDrag(event: DragEvent, asset: (typeof recentAssets.value)[number]): void {
    if (event.dataTransfer === null) return;
    event.dataTransfer.setData(
        "text/plain",
        JSON.stringify({
            assetHash: asset.hash,
            assetId: asset.assetId,
            entryId: asset.entryId,
        } satisfies DropAssetInfo),
    );
    event.dataTransfer.effectAllowed = "move";
}
</script>

<template>
    <div v-if="gameState.isDmOrFake.value" id="floor-layer" :class="{ collapsed: toolbarCollapsed }">
        <button
            type="button"
            class="layer-toolbar-button collapse-button"
            :title="t(toolbarCollapsed ? 'game.ui.FloorSelect.expand_layers' : 'game.ui.FloorSelect.collapse_layers')"
            :aria-label="
                t(toolbarCollapsed ? 'game.ui.FloorSelect.expand_layers' : 'game.ui.FloorSelect.collapse_layers')
            "
            :aria-expanded="!toolbarCollapsed"
            @click="toolbarCollapsed = !toolbarCollapsed"
        >
            <font-awesome-icon :icon="toolbarCollapsed ? 'chevron-right' : 'chevron-left'" />
        </button>
        <button
            v-show="!toolbarCollapsed"
            type="button"
            class="layer-toolbar-button"
            :title="t('assets.search')"
            :aria-label="t('assets.search')"
            @click="openAssetManagerSearch"
        >
            <font-awesome-icon icon="magnifying-glass" />
        </button>
        <button
            v-for="category in assetCategoryDefinitions"
            v-show="!toolbarCollapsed"
            :key="category.folderName"
            type="button"
            class="layer-toolbar-button"
            :title="t(category.label)"
            :aria-label="t(category.label)"
            :aria-pressed="activeCategory === category.folderName"
            :class="{ active: activeCategory === category.folderName }"
            @click="toggleCategory(category.folderName)"
        >
            <font-awesome-icon :icon="category.icon" />
        </button>
        <div v-if="activeCategory !== null && !toolbarCollapsed" class="recent-assets" @click.stop>
            <div class="recent-assets-title">{{ t("assets.recent_in_category") }}</div>
            <div v-if="recentAssets.length > 0" class="recent-assets-grid">
                <img
                    v-for="asset in recentAssets"
                    :key="asset.assetId"
                    :src="getImageSrcFromHash(asset.hash, { thumbnailFormat: 'webp' })"
                    :alt="asset.name"
                    :title="asset.name"
                    draggable="true"
                    @dragstart="startAssetDrag($event, asset)"
                />
            </div>
            <div v-else class="recent-assets-empty">{{ t("assets.no_recent_in_category") }}</div>
        </div>
    </div>
</template>

<style scoped lang="scss">
#floor-layer {
    position: relative;
    display: flex;
    margin-top: 1rem;
    margin-left: 1.5rem;
    margin-bottom: 1.5rem;
    padding: 0.35rem;
    gap: 0.2rem;
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 0.65rem;
    background: rgba(15, 23, 42, 0.92);
    box-shadow: 0 0.35rem 1.1rem rgba(0, 0, 0, 0.35);
    -webkit-user-drag: none !important;

    * {
        user-select: none !important;
    }
}

.layer-toolbar-button {
    pointer-events: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.65rem;
    height: 2.65rem;
    border: 1px solid transparent;
    border-radius: 0.45rem;
    background: transparent;
    color: #94a3b8;
    cursor: pointer;
    font-size: 1.1rem;
    transition:
        background-color 0.2s ease,
        color 0.2s ease,
        border-color 0.2s ease;

    &:hover,
    &:focus-visible {
        border-color: rgba(167, 139, 250, 0.45);
        background: rgba(139, 92, 246, 0.22);
        color: #fff;
        outline: none;
    }
}

.layer-toolbar-button.active {
    border-color: rgba(167, 139, 250, 0.65);
    background: rgba(139, 92, 246, 0.34);
    color: #fff;
}

.recent-assets {
    position: absolute;
    bottom: calc(100% + 0.75rem);
    left: 0;
    width: min(22rem, calc(100vw - 3rem));
    box-sizing: border-box;
    padding: 0.75rem;
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 0.65rem;
    background: rgba(15, 23, 42, 0.96);
    box-shadow: 0 0.5rem 1.25rem rgba(0, 0, 0, 0.45);
    pointer-events: auto;
}

.recent-assets-title {
    margin-bottom: 0.65rem;
    color: #e2e8f0;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

.recent-assets-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.5rem;

    img {
        width: 100%;
        aspect-ratio: 1;
        object-fit: cover;
        border: 1px solid rgba(148, 163, 184, 0.32);
        border-radius: 0.45rem;
        background: #020617;
        cursor: grab;

        &:hover {
            border-color: #a78bfa;
            transform: translateY(-1px);
        }
    }
}

.recent-assets-empty {
    color: #94a3b8;
    font-size: 0.82rem;
}

.collapse-button {
    color: #c4b5fd;
}
</style>
