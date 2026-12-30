<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { uuidv4 } from "../../core/utils";
import { chatSystem } from "../systems/chat";
import { chatState } from "../systems/chat/state";
import { clientSystem } from "../systems/client";
import { compendiumSystem } from "../systems/compendium";
import { playerSystem } from "../systems/players";
import { playerState } from "../systems/players/state";
import { closeChat, shellState } from "../systems/ui/shell";

import RuleSuggest from "./compendium/RuleSuggest.vue";

const { t } = useI18n();

// Check for URL that starts at word boundary && does not follow ]( as this is likely already wrapped in markdown syntax in that case
const URL_REGEX =
    /\b(?<!\]\()https?:\/\/(www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&/=]*)/g;

const chatContainer = ref<HTMLElement | null>(null);
const enlargedUrl = ref<string | null>(null);
const dialog = ref<HTMLDialogElement | null>(null);
const textInput = ref<HTMLTextAreaElement | null>(null);
const whisperTo = ref("");

const currentPlayerName = computed(() => playerSystem.getCurrentPlayer()?.name ?? "");

// Sussurro so para quem esta na sala agora: ele nao fica salvo.
const presentPlayers = computed(() => {
    const names: string[] = [];
    for (const [playerId, player] of playerState.reactive.players) {
        if (player.name === currentPlayerName.value) continue;
        if ([...clientSystem.getClients(playerId)].length === 0) continue;
        if (!names.includes(player.name)) names.push(player.name);
    }
    return names.sort((a, b) => a.localeCompare(b));
});

watch(presentPlayers, (names) => {
    if (whisperTo.value && !names.includes(whisperTo.value)) whisperTo.value = "";
});

function whisperLabel(message: { author: string; to?: string }): string {
    if (!message.to) return "";
    return message.to === currentPlayerName.value
        ? t("game.ui.chat.whisper_from", { name: message.author })
        : t("game.ui.chat.whisper_for", { name: message.to });
}

watch(
    () => shellState.chatOpen,
    async (open) => {
        if (!open) return;
        await nextTick();
        scrollToBottom();
        textInput.value?.focus();
    },
);

// MutationObserver to detect new images and add onload & onClick handlers

const observer = new MutationObserver(mutationHandler);

function mutationHandler(childList: MutationRecord[]): void {
    for (const child of childList) {
        if (child.addedNodes.length === 0) continue;
        for (const add of child.addedNodes) {
            if (add instanceof HTMLElement) {
                const img = add.querySelector("img");
                if (img) {
                    // oxlint-disable-next-line unicorn/prefer-add-event-listener
                    img.onload = scrollToBottom;
                    // oxlint-disable-next-line unicorn/prefer-add-event-listener
                    img.onclick = () => showDialog(img.src);
                }
            }
        }
    }
}

onMounted(() => {
    observer.observe(chatContainer.value!, { childList: true, subtree: true });
});

onBeforeUnmount(() => {
    observer.disconnect();
});

// Scroll to bottom when new messages are added

watch(
    () => chatState.reactive.messages,
    async () => {
        if (shellState.chatOpen) {
            await nextTick();
            scrollToBottom();
        }
    },
    { deep: true },
);

function scrollToBottom(): void {
    chatContainer.value?.lastElementChild?.scrollIntoView({ behavior: "smooth" });
}

// Dialog handling

function showDialog(url: string): void {
    enlargedUrl.value = url;
    dialog.value?.showModal();
}

function closeDialog(): void {
    enlargedUrl.value = null;
    dialog.value?.close();
}

// Core message handling & parsing

function* parseMessage(data: string): Generator<string> {
    const urlHits = [...data.matchAll(URL_REGEX)];

    yield data.slice(0, urlHits[0]?.index);
    for (let i = 0; i < urlHits.length; i++) {
        yield urlHits[i]![0];
        yield data.slice(urlHits[i]!.index + urlHits[i]![0].length, urlHits[i + 1]?.index);
    }
}

function handleMessage(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    if (!input.value.trim()) return;
    const data = [...parseMessage(input.value)];

    input.value = "";

    chatSystem.addMessage(
        uuidv4(),
        playerSystem.getCurrentPlayer()?.name ?? "?",
        data,
        true,
        whisperTo.value || undefined,
    );
}
</script>

<template>
    <dialog v-show="enlargedUrl" ref="dialog" @click="closeDialog">
        <img v-if="enlargedUrl" :src="enlargedUrl" alt="Enlarged chat image" />
    </dialog>
    <section v-show="shellState.chatOpen" id="chat" class="shell-surface" :aria-label="t('game.ui.chat.title')">
        <header class="chat-header">
            <h2>{{ t("game.ui.chat.title") }}</h2>
            <button
                type="button"
                class="shell-close-button"
                :aria-label="t('common.close')"
                :title="t('common.close')"
                @click="closeChat"
            >
                <font-awesome-icon icon="xmark" />
            </button>
        </header>
        <div id="chat-container" ref="chatContainer" @click="compendiumSystem.ruleClick">
            <template
                v-for="message of chatState.reactive.messages"
                :key="message.id"
            >
                <div class="author" :title="message.author">
                    {{ message.author }}
                    <span v-if="message.to" class="whisper-tag">{{ whisperLabel(message) }}</span>
                </div>
                <!-- eslint-disable-next-line vue/no-v-html -->
                <div class="message" v-html="message.content"></div>
            </template>
            <template v-if="chatState.reactive.messages.length === 0">
                <div></div>
                <div class="chat-empty shell-empty">{{ t("game.ui.chat.no_messages") }}</div>
            </template>
        </div>
        <RuleSuggest :input="textInput" />
        <div class="chat-whisper-row">
            <label for="chat-whisper-to">{{ t("game.ui.chat.whisper_to") }}</label>
            <select id="chat-whisper-to" v-model="whisperTo">
                <option value="">{{ t("game.ui.chat.everyone") }}</option>
                <option v-for="name of presentPlayers" :key="name" :value="name">{{ name }}</option>
            </select>
        </div>
        <div v-if="whisperTo" class="chat-whisper-note">{{ t("game.ui.chat.whisper_note") }}</div>
        <textarea ref="textInput" rows="2" @keydown.enter="handleMessage" />
    </section>
</template>

<style scoped lang="scss">
dialog {
    position: absolute;
    z-index: 90;
    pointer-events: auto;

    img {
        max-width: 80vw;
        max-height: 80vh;
    }
}

#chat {
    position: fixed;
    bottom: calc(var(--shell-dock-height) + 1.5rem);
    left: 0.75rem;
    z-index: 44;
    display: flex;
    width: min(22.5rem, calc(100vw - 1.5rem));
    height: min(60vh, 34rem);
    flex-direction: column;
    overflow: hidden;
}

.chat-header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.45rem 0.45rem 0.45rem 1rem;
    border-bottom: 1px solid var(--shell-border-soft);

    h2 {
        margin: 0;
        color: #fff;
        font-size: 0.92rem;
        font-weight: 700;
    }
}

#chat-container {
    display: grid;
    min-height: 0;
    flex: 1;
    grid-template-columns: minmax(3.5rem, 5rem) minmax(0, 1fr);
    align-content: start;
    gap: 0.55rem 0.7rem;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 0.85rem 1rem;
    background: rgba(6, 8, 15, 0.55);
    overflow-wrap: anywhere;
    scrollbar-color: #5b4ca0 transparent;

    .author {
        min-width: 0;
        overflow: hidden;
        color: var(--shell-accent-light);
        font-size: 0.78rem;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .message {
        min-width: 0;
        color: var(--shell-text);
        font-size: 0.85rem;
        line-height: 1.45;

        :deep(p) {
            &:first-child {
                margin-top: 0;
            }
            &:last-child {
                margin-bottom: 0;
            }
        }

        :deep(img) {
            max-width: 100%;

            &:hover {
                cursor: pointer;
            }
        }
    }

    .chat-empty {
        grid-column: 1 / -1;
    }
}

.chat-whisper-row {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.5rem;
    margin: 0.6rem 0.6rem 0;
    color: var(--shell-text-dim);
    font-size: 0.8rem;

    select {
        min-width: 0;
        flex: 1;
        min-height: 2.75rem;
        padding: 0.4rem 0.5rem;
        border: 1px solid rgba(139, 92, 246, 0.32);
        border-radius: 0.5rem;
        background: #0c0e18;
        color: var(--shell-text);
        font: inherit;
        font-size: 0.85rem;
    }
}

.chat-whisper-note {
    margin: 0.35rem 0.6rem 0;
    color: var(--shell-text-dim);
    font-size: 0.75rem;
    font-style: italic;
}

.whisper-tag {
    display: block;
    color: #c4b5fd;
    font-size: 0.68rem;
    font-weight: 600;
    white-space: normal;
}

#chat textarea {
    flex: 0 0 auto;
    margin: 0.6rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid rgba(139, 92, 246, 0.32);
    border-radius: 0.6rem;
    background: #0c0e18;
    color: var(--shell-text);
    font: inherit;
    font-size: 0.88rem;
    resize: none;

    &:focus {
        border-color: var(--shell-accent-light);
        outline: 2px solid rgba(139, 92, 246, 0.25);
    }
}

@media (max-width: 700px) {
    #chat {
        right: 0.5rem;
        bottom: calc(var(--shell-dock-height) + 1rem);
        left: 0.5rem;
        width: auto;
        height: 55vh;
    }
}
</style>
