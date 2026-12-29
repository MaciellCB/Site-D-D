<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";

import { getImageSrcFromHash } from "../../../assets/utils";
import { socket } from "../../api/socket";
import { gameState } from "../../systems/game/state";

const { t } = useI18n();
const handout = ref<{ hash: string; name: string } | null>(null);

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
onBeforeUnmount(() => {
    socket.off("Handout.Show", showHandout);
    socket.off("Handout.Hide", hideHandout);
});
</script>

<template>
    <div v-if="handout" class="handout-overlay" role="dialog" aria-modal="true" :aria-label="handout.name">
        <img :src="getImageSrcFromHash(handout.hash)" :alt="handout.name" />
        <div class="handout-actions">
            <button
                v-if="gameState.reactive.isDm"
                type="button"
                class="handout-button"
                @click="hideForEveryone"
            >
                {{ t("game.ui.shell.handout_hide_all") }}
            </button>
            <button type="button" class="handout-button" @click="hideHandout">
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
    min-height: 2.6rem;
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
