<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../../assets/utils";
import { socket } from "../../api/socket";
import { gameState } from "../../systems/game/state";

const { t } = useI18n();
const handout = ref<{ hash: string; name: string } | null>(null);
const overlay = ref<HTMLElement>();
const closeButton = ref<HTMLButtonElement>();
let previouslyFocused: HTMLElement | null = null;

function showHandout(data: { hash?: unknown; name?: unknown }): void {
    if (typeof data?.hash !== "string" || data.hash.length === 0) return;
    handout.value = {
        hash: data.hash,
        name: typeof data.name === "string" ? data.name : "",
    };
}

function hideHandout(): void {
    handout.value = null;
}

// Esc fecha só o handout, e o Tab fica preso nos botões dele enquanto
// ele está aberto. Ao fechar, o foco volta para onde estava.
function onKeyDown(event: KeyboardEvent): void {
    if (handout.value === null) return;
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hideHandout();
        return;
    }
    if (event.key !== "Tab" || overlay.value === undefined) return;
    const focusable = [...overlay.value.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

watch(handout, async (current, previous) => {
    if (current !== null && previous === null) {
        previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        await nextTick();
        closeButton.value?.focus();
    } else if (current === null && previous !== null) {
        previouslyFocused?.focus();
        previouslyFocused = null;
    }
});

async function hideForEveryone(): Promise<void> {
    hideHandout();
    try {
        await socket.emitWithAck("Handout.Hide", {});
    } catch (error) {
        console.error("Não foi possível fechar a imagem para todos.", error);
    }
}

socket.on("Handout.Show", showHandout);
socket.on("Handout.Hide", hideHandout);
window.addEventListener("keydown", onKeyDown, true);
onBeforeUnmount(() => {
    socket.off("Handout.Show", showHandout);
    socket.off("Handout.Hide", hideHandout);
    window.removeEventListener("keydown", onKeyDown, true);
});
</script>

<template>
    <div
        v-if="handout"
        ref="overlay"
        class="handout-overlay"
        role="dialog"
        aria-modal="true"
        :aria-label="handout.name || t('game.ui.shell.handout_image', {}, { default: 'Imagem mostrada pelo mestre' })"
    >
        <img :src="getImageSrcFromHash(handout.hash)" :alt="handout.name" />
        <div class="handout-actions">
            <button v-if="gameState.reactive.isDm" type="button" class="handout-button" @click="hideForEveryone">
                {{ t("game.ui.shell.handout_hide_all") }}
            </button>
            <button ref="closeButton" type="button" class="handout-button" @click="hideHandout">
                <font-awesome-icon icon="xmark" />
                {{ t("common.close") }}
            </button>
        </div>
    </div>
</template>

<style scoped lang="scss">
.handout-overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: rgba(4, 5, 10, 0.92);
    pointer-events: auto;

    img {
        max-width: min(96vw, 110rem);
        max-height: 92vh;
        border-radius: 0.6rem;
        box-shadow: 0 18px 60px rgba(0, 0, 0, 0.65);
        object-fit: contain;
    }
}

.handout-actions {
    position: fixed;
    top: 1rem;
    right: 1rem;
    display: flex;
    gap: 0.5rem;
}

.handout-button {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
    padding: 0.55rem 0.9rem;
    border: 1px solid rgba(196, 181, 253, 0.5);
    border-radius: 0.65rem;
    background: rgba(21, 18, 36, 0.92);
    color: #fff;
    cursor: pointer;
    font: inherit;
    font-weight: 650;

    &:hover,
    &:focus-visible {
        background: rgba(76, 29, 149, 0.85);
        outline: none;
    }
}
</style>
