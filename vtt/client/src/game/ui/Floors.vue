<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../assets/utils";
import type { DropAssetInfo } from "../dropAsset";
import { getAllShapes } from "../id";
import type { IAsset } from "../interfaces/shapes/asset";
import { assetGameState } from "../systems/assets/state";
import { openAssetManagerSearch } from "../systems/assets/ui";
import { floorSystem } from "../systems/floors";
import { gameState } from "../systems/game/state";
import { closeDrawer, placeAtScreenCenter } from "../systems/ui/shell";

import { assetCategoryDefinitions } from "./assets/categories";

const { t } = useI18n();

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

// Toque ou clique coloca no centro do mapa, sem precisar arrastar.
function placeAsset(asset: (typeof recentAssets.value)[number]): void {
    placeAtScreenCenter({ assetHash: asset.hash, assetId: asset.assetId, entryId: asset.entryId });
    closeDrawer();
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
    <div v-if="gameState.isDmOrFake.value" id="assets-drawer-content">
        <button type="button" class="assets-search-button" @click="openAssetManagerSearch">
            <font-awesome-icon icon="magnifying-glass" />
            <span>{{ t("assets.search") }}</span>
        </button>
        <div class="assets-section-label">{{ t("game.ui.shell.categories") }}</div>
        <div class="assets-categories">
            <button
                v-for="category in assetCategoryDefinitions"
                :key="category.folderName"
                type="button"
                class="assets-category-button"
                :aria-pressed="activeCategory === category.folderName"
                :class="{ active: activeCategory === category.folderName }"
                @click="toggleCategory(category.folderName)"
            >
                <font-awesome-icon :icon="category.icon" />
                <span>{{ t(category.label) }}</span>
            </button>
        </div>
        <div v-if="activeCategory !== null" class="recent-assets">
            <div class="assets-section-label">{{ t("assets.recent_in_category") }}</div>
            <div v-if="recentAssets.length > 0" class="recent-assets-grid">
                <button
                    v-for="asset in recentAssets"
                    :key="asset.assetId"
                    type="button"
                    class="recent-asset-button"
                    :aria-label="`${t('game.ui.shell.place_on_map', {}, { default: 'Colocar no centro do mapa' })}: ${asset.name}`"
                    :title="asset.name"
                    @click="placeAsset(asset)"
                >
                    <img
                        :src="getImageSrcFromHash(asset.hash, { thumbnailFormat: 'webp' })"
                        :alt="asset.name"
                        draggable="true"
                        @dragstart="startAssetDrag($event, asset)"
                    />
                </button>
            </div>
            <div v-else class="recent-assets-empty">{{ t("assets.no_recent_in_category") }}</div>
        </div>
    </div>
</template>

<style scoped lang="scss">
#assets-drawer-content {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;

    * {
        user-select: none !important;
    }
}

.assets-search-button {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem 0.85rem;
    border: 1px solid rgba(139, 92, 246, 0.4);
    border-radius: 0.65rem;
    background: rgba(99, 102, 241, 0.16);
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-size: 0.88rem;
    font-weight: 650;
    text-align: left;

    &:hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.65);
        background: rgba(139, 92, 246, 0.28);
        color: #fff;
        outline: none;
    }
}

.assets-section-label {
    color: var(--shell-text-dim);
    font-size: 0.72rem;
    font-weight: 750;
    letter-spacing: 0.06em;
    text-transform: uppercase;
}

.assets-categories {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;
}

.assets-category-button {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.55rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.65rem;
    background: var(--shell-bg-soft);
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 0.84rem;
    font-weight: 650;
    text-align: left;
    transition:
        background-color 140ms ease,
        border-color 140ms ease,
        color 140ms ease;

    &:hover,
    &:focus-visible {
        border-color: var(--shell-border);
        background: var(--shell-accent-soft);
        color: #fff;
        outline: none;
    }

    &.active {
        border-color: rgba(196, 181, 253, 0.6);
        background: linear-gradient(145deg, rgba(99, 102, 241, 0.42), rgba(139, 92, 246, 0.28));
        color: #fff;
    }
}

.recent-assets {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
}

.recent-assets-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.5rem;

    .recent-asset-button {
        min-height: 2.75rem;
        padding: 0;
        border: 0;
        border-radius: 0.5rem;
        background: transparent;
        cursor: pointer;

        &:focus-visible {
            outline: 2px solid var(--shell-accent-light);
            outline-offset: 2px;
        }
    }

    img {
        display: block;
        width: 100%;
        aspect-ratio: 1;
        object-fit: cover;
        border: 1px solid var(--shell-border-soft);
        border-radius: 0.5rem;
        background: #070912;
        cursor: grab;

        &:hover {
            border-color: var(--shell-accent-light);
            transform: translateY(-1px);
        }
    }
}

.recent-assets-empty {
    color: var(--shell-text-dim);
    font-size: 0.84rem;
}
</style>
