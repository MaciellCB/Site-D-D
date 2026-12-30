<script setup lang="ts">
import { useDebounceFn } from "@vueuse/core";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import type { GlobalId } from "../../../core/id";
import { socket } from "../../api/socket";
import { getGlobalId, getLocalId, getShape } from "../../id";
import { accessState } from "../../systems/access/state";
import { noteState } from "../../systems/notes/state";
import { getProperties } from "../../systems/properties/state";
import { selectedState } from "../../systems/selected/state";
import HpAdjust from "../HpAdjust.vue";

interface NoteTopic {
    id: string;
    title: string;
    text: string;
}

interface LinkedFicha {
    vidaAtual?: number;
    vidaTotalCalculada?: number;
    vidaTempAtual?: number;
    classeArmadura?: number | string | null;
    exhaustionLevel?: number;
    inventarioRapido?: string[];
    anotacoes?: string;
    anotacoesTopicos?: NoteTopic[];
}

interface LinkedShape {
    id: GlobalId;
    characterId: string;
    name: string;
    ficha: LinkedFicha;
}

const { t } = useI18n();
const revision = ref(0);
const activeTopicId = ref("base");
const topicText = ref("");
const saveStatus = ref<"idle" | "saving" | "saved" | "site-unavailable" | "error">("idle");
const notesCollapsed = ref(false);
const quickSheetCollapsed = ref(false);

const linkedShape = computed<LinkedShape | undefined>(() => {
    void revision.value;
    const shapeId = selectedState.reactive.focus;
    if (shapeId === undefined) return undefined;

    const shape = getShape(shapeId);
    const characterId = shape?.options.dndchanCharacterId;
    const globalId = getGlobalId(shapeId);
    const properties = getProperties(shapeId);
    if (!shape || typeof characterId !== "string" || !globalId || !properties) return undefined;

    return {
        id: globalId,
        characterId,
        name: properties.name,
        ficha: shape.options.dndchanFicha ?? {},
    };
});

function normalizedTopics(ficha: LinkedFicha): NoteTopic[] {
    const topics = Array.isArray(ficha.anotacoesTopicos)
        ? ficha.anotacoesTopicos.filter(
              (topic): topic is NoteTopic =>
                  typeof topic?.id === "string" && typeof topic.title === "string" && typeof topic.text === "string",
          )
        : [];
    const base = topics.find((topic) => topic.id === "base") ?? {
        id: "base",
        title: t("game.ui.notes.CharacterSheetPanel.base"),
        text: ficha.anotacoes ?? "",
    };
    return [
        { ...base, title: t("game.ui.notes.CharacterSheetPanel.base") },
        ...topics.filter((topic) => topic.id !== "base"),
    ];
}

const topics = computed(() => (linkedShape.value ? normalizedTopics(linkedShape.value.ficha) : []));
const selectedTopic = computed(() => topics.value.find((topic) => topic.id === activeTopicId.value) ?? topics.value[0]);
const canEditNotes = computed(() => accessState.hasEditAccess.value);
const inventoryItems = computed(() => linkedShape.value?.ficha.inventarioRapido ?? []);

watch(
    () => linkedShape.value?.characterId,
    () => {
        activeTopicId.value = "base";
        saveStatus.value = "idle";
    },
);

watch(
    () => noteState.reactive.managerOpen,
    (open) => {
        if (open) activeTopicId.value = "base";
    },
);

watch(
    [selectedTopic, () => revision.value],
    ([topic]) => {
        topicText.value = topic?.text ?? "";
    },
    { immediate: true },
);

function applyFichaSync(data: { shape: GlobalId; characterId: string; ficha: LinkedFicha }): void {
    const localId = getLocalId(data.shape, false);
    if (localId === undefined) return;
    const shape = getShape(localId);
    if (!shape || shape.options.dndchanCharacterId !== data.characterId) return;

    shape.options.dndchanFicha = data.ficha;
    shape.invalidate(false);
    revision.value++;
}

function applyNotesSync(data: { shape: GlobalId; characterId: string; topics: NoteTopic[] }): void {
    const localId = getLocalId(data.shape, false);
    if (localId === undefined) return;
    const shape = getShape(localId);
    if (!shape || shape.options.dndchanCharacterId !== data.characterId) return;

    const ficha = shape.options.dndchanFicha ?? {};
    ficha.anotacoesTopicos = data.topics;
    ficha.anotacoes = data.topics.find((topic) => topic.id === "base")?.text ?? "";
    shape.options.dndchanFicha = ficha;
    shape.invalidate(false);
    revision.value++;
}

socket.on("Character.Ficha.Sync", applyFichaSync);
socket.on("Character.Notes.Sync", applyNotesSync);

onBeforeUnmount(() => {
    socket.off("Character.Ficha.Sync", applyFichaSync);
    socket.off("Character.Notes.Sync", applyNotesSync);
});

async function persistTopics(nextTopics: NoteTopic[]): Promise<void> {
    const target = linkedShape.value;
    const shapeId = selectedState.raw.focus;
    if (!target || shapeId === undefined || !canEditNotes.value) return;
    const previousTopics = normalizedTopics(target.ficha);
    const shape = getShape(shapeId);
    if (!shape) return;

    const ficha = shape.options.dndchanFicha ?? {};
    ficha.anotacoesTopicos = nextTopics;
    ficha.anotacoes = nextTopics.find((topic) => topic.id === "base")?.text ?? "";
    shape.options.dndchanFicha = ficha;
    shape.invalidate(false);
    revision.value++;
    saveStatus.value = "saving";

    try {
        const result = (await socket.emitWithAck("Character.Notes.Update", {
            shape: target.id,
            characterId: target.characterId,
            topics: nextTopics,
        })) as { ok?: boolean; siteSynced?: boolean };
        if (!result?.ok) {
            applyNotesSync({ shape: target.id, characterId: target.characterId, topics: previousTopics });
            saveStatus.value = "error";
            return;
        }
        saveStatus.value = result.siteSynced ? "saved" : "site-unavailable";
    } catch (error) {
        applyNotesSync({ shape: target.id, characterId: target.characterId, topics: previousTopics });
        saveStatus.value = "error";
        console.error("Não foi possível salvar as anotações da ficha.", error);
    }
}

const saveTopicText = useDebounceFn(async (topicId: string, text: string) => {
    const nextTopics = topics.value.map((topic) => (topic.id === topicId ? { ...topic, text } : topic));
    await persistTopics(nextTopics);
}, 600);

function onTopicInput(): void {
    if (canEditNotes.value) {
        saveStatus.value = "idle";
        void saveTopicText(activeTopicId.value, topicText.value);
    }
}

function createTopic(): void {
    if (!canEditNotes.value) return;
    const title = window.prompt(t("game.ui.notes.CharacterSheetPanel.new_topic_prompt"))?.trim();
    if (!title) return;
    if (topics.value.some((topic) => topic.title.toLocaleLowerCase() === title.toLocaleLowerCase())) {
        saveStatus.value = "error";
        return;
    }

    const topic = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, title, text: "" };
    activeTopicId.value = topic.id;
    topicText.value = "";
    void persistTopics([...topics.value, topic]);
}

function removeTopic(topicId: string): void {
    if (!canEditNotes.value || topicId === "base") return;
    const remaining = topics.value.filter((topic) => topic.id !== topicId);
    if (activeTopicId.value === topicId) {
        activeTopicId.value = "base";
        topicText.value = topics.value.find((topic) => topic.id === "base")?.text ?? "";
    }
    void persistTopics(remaining);
}

function displayValue(value: number | string | null | undefined): string {
    return value === undefined || value === null || value === "" ? "—" : String(value);
}
</script>

<template>
    <div class="character-sheet-workspace">
        <section class="sheet-panel">
            <header>
                <span>{{ t("game.ui.notes.CharacterSheetPanel.notes") }}</span>
                <button
                    type="button"
                    :title="
                        t(
                            notesCollapsed
                                ? 'game.ui.notes.CharacterSheetPanel.expand'
                                : 'game.ui.notes.CharacterSheetPanel.collapse',
                        )
                    "
                    :aria-expanded="!notesCollapsed"
                    @click="notesCollapsed = !notesCollapsed"
                >
                    <font-awesome-icon :icon="notesCollapsed ? 'chevron-down' : 'chevron-up'" />
                </button>
            </header>
            <div v-if="!notesCollapsed" class="sheet-panel-body">
                <div v-if="!linkedShape" class="linked-empty">
                    {{ t("game.ui.notes.CharacterSheetPanel.select_linked_token") }}
                </div>
                <template v-else>
                    <div class="linked-character">{{ linkedShape.name }}</div>
                    <div class="topic-tabs">
                        <div v-for="topic of topics" :key="topic.id" class="topic-tab">
                            <button
                                type="button"
                                :class="{ active: activeTopicId === topic.id }"
                                @click="activeTopicId = topic.id"
                            >
                                {{ topic.title }}
                            </button>
                            <button
                                v-if="topic.id !== 'base' && canEditNotes"
                                type="button"
                                class="topic-remove"
                                :title="t('game.ui.notes.CharacterSheetPanel.remove_topic')"
                                @click="removeTopic(topic.id)"
                            >
                                <font-awesome-icon icon="xmark" />
                            </button>
                        </div>
                        <button
                            v-if="canEditNotes"
                            type="button"
                            class="topic-add"
                            :title="t('game.ui.notes.CharacterSheetPanel.add_topic')"
                            @click="createTopic"
                        >
                            <font-awesome-icon icon="plus" />
                        </button>
                    </div>
                    <textarea
                        v-model="topicText"
                        :disabled="!canEditNotes"
                        :placeholder="t('game.ui.notes.CharacterSheetPanel.note_placeholder')"
                        @input="onTopicInput"
                    />
                    <div class="save-status" role="status">
                        <template v-if="saveStatus === 'saving'">{{
                            t("game.ui.notes.CharacterSheetPanel.saving")
                        }}</template>
                        <template v-else-if="saveStatus === 'saved'">{{
                            t("game.ui.notes.CharacterSheetPanel.saved")
                        }}</template>
                        <template v-else-if="saveStatus === 'site-unavailable'">
                            {{ t("game.ui.notes.CharacterSheetPanel.site_sync_warning") }}
                        </template>
                        <template v-else-if="saveStatus === 'error'">{{
                            t("game.ui.notes.CharacterSheetPanel.save_error")
                        }}</template>
                    </div>
                </template>
            </div>
        </section>

        <section class="sheet-panel quick-sheet">
            <header>
                <span>{{ t("game.ui.notes.CharacterSheetPanel.quick_sheet") }}</span>
                <button
                    type="button"
                    :title="
                        t(
                            quickSheetCollapsed
                                ? 'game.ui.notes.CharacterSheetPanel.expand'
                                : 'game.ui.notes.CharacterSheetPanel.collapse',
                        )
                    "
                    :aria-expanded="!quickSheetCollapsed"
                    @click="quickSheetCollapsed = !quickSheetCollapsed"
                >
                    <font-awesome-icon :icon="quickSheetCollapsed ? 'chevron-down' : 'chevron-up'" />
                </button>
            </header>
            <div v-if="!quickSheetCollapsed" class="sheet-panel-body">
                <div v-if="!linkedShape" class="linked-empty">
                    {{ t("game.ui.notes.CharacterSheetPanel.select_linked_token") }}
                </div>
                <template v-else>
                    <div class="linked-character">{{ linkedShape.name }}</div>
                    <dl class="quick-stats">
                        <div>
                            <dt>{{ t("game.ui.notes.CharacterSheetPanel.hit_points") }}</dt>
                            <dd>
                                {{ displayValue(linkedShape.ficha.vidaAtual) }} /
                                {{ displayValue(linkedShape.ficha.vidaTotalCalculada) }}
                            </dd>
                        </div>
                        <div>
                            <dt>{{ t("game.ui.notes.CharacterSheetPanel.temporary_hit_points") }}</dt>
                            <dd>{{ displayValue(linkedShape.ficha.vidaTempAtual) }}</dd>
                        </div>
                        <div>
                            <dt>{{ t("game.ui.notes.CharacterSheetPanel.armor_class") }}</dt>
                            <dd>{{ displayValue(linkedShape.ficha.classeArmadura) }}</dd>
                        </div>
                        <div v-if="(linkedShape.ficha.exhaustionLevel ?? 0) > 0">
                            <dt>{{ t("game.ui.notes.CharacterSheetPanel.exhaustion") }}</dt>
                            <dd>{{ linkedShape.ficha.exhaustionLevel }}</dd>
                        </div>
                    </dl>
                    <HpAdjust
                        :shape="linkedShape.id"
                        :character-id="linkedShape.characterId"
                        :disabled="!canEditNotes"
                    />
                    <div class="inventory-quick">
                        <strong>{{ t("game.ui.notes.CharacterSheetPanel.quick_inventory") }}</strong>
                        <ul v-if="inventoryItems.length">
                            <li v-for="(item, index) of inventoryItems" :key="`${index}-${item}`">{{ item }}</li>
                        </ul>
                        <p v-else>{{ t("game.ui.notes.CharacterSheetPanel.inventory_placeholder") }}</p>
                    </div>
                </template>
            </div>
        </section>
    </div>
</template>

<style scoped lang="scss">
.character-sheet-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(16rem, 0.8fr);
    gap: 1rem;
    min-height: 0;
    height: 100%;
}

.sheet-panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid rgba(139, 92, 246, 0.28);
    border-radius: 0.65rem;
    background: rgba(255, 255, 255, 0.035);
    color: #ece9f7;

    > header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0.75rem 1rem;
        border-bottom: 1px solid rgba(148, 163, 184, 0.18);
        font-weight: 700;

        button {
            display: grid;
            width: 2.25rem;
            height: 2.25rem;
            place-items: center;
            border: 0;
            border-radius: 0.5rem;
            background: transparent;
            color: inherit;
            cursor: pointer;

            &:hover {
                background: rgba(139, 92, 246, 0.22);
                color: #fff;
            }
        }
    }
}

.sheet-panel-body {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
    padding: 1rem;
    overflow: auto;
}

.linked-character {
    font-weight: 700;
    color: #c4b5fd;
}

.linked-empty,
.inventory-quick p {
    color: #a7a3c0;
}

.topic-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
}

.topic-tab {
    display: flex;
    border: 1px solid rgba(139, 92, 246, 0.35);
    border-radius: 0.4rem;
    overflow: hidden;

    button {
        border: 0;
        padding: 0.4rem 0.6rem;
        background: rgba(255, 255, 255, 0.05);
        color: #ece9f7;
        cursor: pointer;

        &.active {
            background: linear-gradient(145deg, rgba(99, 102, 241, 0.55), rgba(139, 92, 246, 0.4));
            color: #fff;
        }
    }

    .topic-remove {
        border-left: 1px solid rgba(139, 92, 246, 0.35);
        padding-inline: 0.45rem;
    }
}

.topic-add {
    border: 1px dashed rgba(139, 92, 246, 0.45);
    border-radius: 0.4rem;
    padding: 0.4rem 0.65rem;
    background: rgba(255, 255, 255, 0.035);
    color: #ece9f7;
    cursor: pointer;
}

textarea {
    flex: 1;
    min-height: 12rem;
    resize: vertical;
    border: 1px solid rgba(139, 92, 246, 0.35);
    border-radius: 0.4rem;
    padding: 0.75rem;
    font: inherit;
    color: #ece9f7;
    background: #0c0e18;

    &:disabled {
        background: rgba(255, 255, 255, 0.04);
    }
}

.save-status {
    min-height: 1.2em;
    color: #a7a3c0;
    font-size: 0.85rem;
}

.quick-stats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
    margin: 0;

    > div {
        padding: 0.7rem;
        border-radius: 0.45rem;
        background: rgba(139, 92, 246, 0.14);
    }

    dt {
        color: #a7a3c0;
        font-size: 0.85rem;
    }

    dd {
        margin: 0.25rem 0 0;
        font-size: 1.25rem;
        font-weight: 700;
    }
}

.inventory-quick {
    border-top: 1px solid rgba(148, 163, 184, 0.18);
    padding-top: 0.75rem;

    ul {
        padding-left: 1.25rem;
    }
}

@media (max-width: 800px) {
    .character-sheet-workspace {
        grid-template-columns: 1fr;
        overflow-y: auto;
    }

    .sheet-panel {
        min-height: 16rem;
    }
}
</style>
