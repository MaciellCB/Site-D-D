<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../../assets/utils";
import { useModal } from "../../../core/plugins/modals/plugin";
import { DropAssetInfo } from "../../dropAsset";
import { setCenterPosition } from "../../position";
import { characterSystem } from "../../systems/characters";
import { sendRemoveCharacter } from "../../systems/characters/emits";
import type { CharacterId } from "../../systems/characters/models";
import { characterState } from "../../systems/characters/state";
import { gameState } from "../../systems/game/state";
import { placeAtScreenCenter } from "../../systems/ui/shell";

const { t } = useI18n();

const modals = useModal();

const characterId = ref<CharacterId | undefined>(undefined);

const charAsset = computed(() => {
    if (characterId.value === undefined) return undefined;

    const char = characterState.reactive.characters.get(characterId.value);
    if (char === undefined) return undefined;

    return { assetHash: char.assetHash, assetId: char.assetId };
});

function dragStart(event: DragEvent): void {
    if (!gameState.isDmOrFake.value) return;
    if (event.dataTransfer === null) return;
    if (charAsset.value === undefined) return;
    const { assetHash, assetId } = charAsset.value;

    event.dataTransfer.setDragImage(new Image(), 0, 0);
    event.dataTransfer.setData(
        "text/plain",
        JSON.stringify({ assetHash, assetId, characterId: characterId.value } as DropAssetInfo),
    );

    characterId.value = undefined;
}

// Toque coloca o personagem no centro do mapa, sem precisar arrastar.
function place(charId: CharacterId): void {
    const char = characterState.raw.characters.get(charId);
    if (char === undefined) return;
    placeAtScreenCenter({ assetHash: char.assetHash, assetId: char.assetId, characterId: charId });
}

function focus(charId: CharacterId): void {
    const shape = characterSystem.getShape(charId);
    if (shape) setCenterPosition(shape.center);
}

async function remove(charId: CharacterId): Promise<void> {
    const name = characterState.raw.characters.get(charId)?.name ?? "??";
    const confirmed = await modals.confirm("Character Removal", `Are you sure you wish to remove character ${name}?`);
    if (confirmed ?? false) {
        sendRemoveCharacter(charId);
    }
}
</script>

<template>
    <div class="characters-list">
        <div
            v-for="[charId, char] of characterState.reactive.characters"
            :key="charId"
            class="character"
            :draggable="gameState.isDmOrFake.value"
            @dragstart="dragStart"
            @mouseover="characterId = charId"
            @mouseout="characterId = undefined"
            @click="focus(charId)"
        >
            <span class="character-name">{{ char.name }}</span>
            <button
                v-if="gameState.isDmOrFake.value"
                type="button"
                class="character-place"
                :title="t('game.ui.shell.place_on_map', {}, { default: 'Colocar no centro do mapa' })"
                :aria-label="`${t('game.ui.shell.place_on_map', {}, { default: 'Colocar no centro do mapa' })}: ${char.name}`"
                @click.stop="place(charId)"
            >
                <font-awesome-icon icon="crosshairs" />
            </button>
            <button
                type="button"
                class="character-remove"
                title="Remover personagem"
                aria-label="Remover personagem"
                @click.stop="remove(charId)"
            >
                <font-awesome-icon icon="xmark" />
            </button>
        </div>
        <div v-if="!characterState.reactive.characters.size" class="characters-empty">
            {{ t("game.ui.shell.no_characters") }}
        </div>
        <div v-if="charAsset !== undefined" class="preview shell-surface">
            <img class="asset-preview-image" :src="getImageSrcFromHash(charAsset.assetHash)" alt="" />
        </div>
    </div>
</template>

<style scoped lang="scss">
.characters-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
}

.character {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding: 0.35rem 0.35rem 0.35rem 0.75rem;
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.6rem;
    background: var(--shell-bg-soft);
    color: var(--shell-text);
    cursor: pointer;
    font-size: 0.88rem;

    &:hover {
        border-color: var(--shell-border);
        background: var(--shell-accent-soft);
        color: #fff;
    }
}

.character-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.character-place,
.character-remove {
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    flex: 0 0 auto;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;

    &:hover,
    &:focus-visible {
        border-color: rgba(248, 113, 113, 0.5);
        background: rgba(177, 52, 72, 0.25);
        color: #fff;
        outline: none;
    }
}

.characters-empty {
    color: var(--shell-text-dim);
    font-size: 0.85rem;
}

.preview {
    position: fixed;
    bottom: calc(var(--shell-dock-height) + 1.5rem);
    left: calc(50% + 12.5rem);
    z-index: 50;
    padding: 0.5rem;
    pointer-events: none;
}

.asset-preview-image {
    display: block;
    width: 11rem;
    max-height: 14rem;
    object-fit: contain;
    border-radius: 0.5rem;
}

@media (max-width: 1100px) {
    .preview {
        display: none;
    }
}
</style>
