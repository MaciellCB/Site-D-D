<script setup lang="ts">
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { noteState } from "../../systems/notes/state";
import { NoteManagerMode } from "../../systems/notes/types";

import CharacterSheetPanel from "./CharacterSheetPanel.vue";
import NoteList from "./NoteList.vue";

const emit = defineEmits<(e: "mode", mode: NoteManagerMode) => void>();
const { t } = useI18n();
const activeTab = ref<"character" | "map">("character");

watch(
    () => noteState.reactive.managerOpen,
    (open) => {
        if (open) activeTab.value = "character";
    },
);
</script>

<template>
    <div class="notes-workspace">
        <nav class="notes-workspace-tabs" :aria-label="t('game.ui.notes.NoteWorkspace.tabs')">
            <button type="button" :class="{ active: activeTab === 'character' }" @click="activeTab = 'character'">
                {{ t("game.ui.notes.NoteWorkspace.character_notes") }}
            </button>
            <button type="button" :class="{ active: activeTab === 'map' }" @click="activeTab = 'map'">
                {{ t("game.ui.notes.NoteWorkspace.map_notes") }}
            </button>
        </nav>
        <CharacterSheetPanel v-if="activeTab === 'character'" />
        <NoteList v-else @mode="emit('mode', $event)" />
    </div>
</template>

<style scoped lang="scss">
.notes-workspace {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    gap: 0.75rem;
}

.notes-workspace-tabs {
    display: flex;
    gap: 0.5rem;
    border-bottom: 1px solid rgba(148, 163, 184, 0.2);

    button {
        border: 0;
        border-bottom: 3px solid transparent;
        min-height: 2.75rem;
        padding: 0.65rem 0.9rem;
        background: transparent;
        color: #a7a3c0;
        font: inherit;
        cursor: pointer;

        &.active {
            border-bottom-color: #c4b5fd;
            color: #fff;
            font-weight: 700;
        }
    }
}
</style>
