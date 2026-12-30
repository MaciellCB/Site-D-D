<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useI18n } from "vue-i18n";

import type { GlobalId } from "../../core/id";
import type { ReactionKind } from "../systems/speaking/logic";
import { closeReactionWheel, reactionWheelState } from "../systems/tokenFx/state";
import { sendReactionLimited } from "../systems/tokenFx/wheel";

/**
 * Roda radial de reacoes sobre o token. Icones desenhados em SVG, sem
 * depender de emoji do sistema. Esc e clicar fora fecham sem reagir.
 * Tocar numa opcao mostra a reacao grande sobre o token para a sala
 * inteira e ela some sozinha em poucos segundos.
 */

const { t } = useI18n();

const options: { kind: ReactionKind; labelKey: string }[] = [
    { kind: "exclamation", labelKey: "game.ui.shell.reaction_exclamation" },
    { kind: "heart", labelKey: "game.ui.shell.reaction_heart" },
    { kind: "question", labelKey: "game.ui.shell.reaction_question" },
    { kind: "skull", labelKey: "game.ui.shell.reaction_skull" },
    { kind: "sleep", labelKey: "game.ui.shell.reaction_sleep" },
    { kind: "star", labelKey: "game.ui.shell.reaction_star" },
    { kind: "laugh", labelKey: "game.ui.shell.reaction_laugh" },
    { kind: "anger", labelKey: "game.ui.shell.reaction_anger" },
];

const RADIUS = 76;

const placed = computed(() =>
    options.map((option, index) => {
        const angle = (index / options.length) * 2 * Math.PI - Math.PI / 2;
        return {
            ...option,
            left: reactionWheelState.x + Math.cos(angle) * RADIUS,
            top: reactionWheelState.y + Math.sin(angle) * RADIUS,
        };
    }),
);

function pick(kind: ReactionKind): void {
    const shape = reactionWheelState.shape as GlobalId | undefined;
    closeReactionWheel();
    if (shape !== undefined) sendReactionLimited(shape, kind);
}

function onKeyDown(event: KeyboardEvent): void {
    if (reactionWheelState.shape === undefined) return;
    if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeReactionWheel();
    }
}

onMounted(() => window.addEventListener("keydown", onKeyDown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeyDown, true));
</script>

<template>
    <div
        v-if="reactionWheelState.shape !== undefined"
        class="reaction-wheel-backdrop"
        @pointerdown.self="closeReactionWheel"
    >
        <div
            class="reaction-wheel-center"
            :style="{ left: `${reactionWheelState.x}px`, top: `${reactionWheelState.y}px` }"
            aria-hidden="true"
        ></div>
        <button
            v-for="option in placed"
            :key="option.kind"
            type="button"
            class="reaction-wheel-option"
            :style="{ left: `${option.left}px`, top: `${option.top}px` }"
            :title="t(option.labelKey)"
            :aria-label="t(option.labelKey)"
            @click="pick(option.kind)"
        >
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <template v-if="option.kind === 'exclamation'">
                    <rect x="10.6" y="3" width="2.8" height="12" rx="1.4" />
                    <circle cx="12" cy="19.5" r="1.9" />
                </template>
                <template v-else-if="option.kind === 'question'">
                    <path
                        d="M8.5 8.2c.4-2.3 2-3.7 4-3.7 2.2 0 3.9 1.5 3.9 3.5 0 2.8-3.2 3.1-3.2 5.6"
                        fill="none"
                        stroke-width="2.6"
                        stroke-linecap="round"
                    />
                    <circle cx="12.2" cy="19.3" r="1.8" />
                </template>
                <path
                    v-else-if="option.kind === 'heart'"
                    d="M12 20.5C6 16.5 3.5 13.2 3.5 9.6 3.5 6.7 5.6 4.8 8 4.8c1.6 0 3.1.9 4 2.3.9-1.4 2.4-2.3 4-2.3 2.4 0 4.5 1.9 4.5 4.8 0 3.6-2.5 6.9-8.5 10.9z"
                />
                <template v-else-if="option.kind === 'skull'">
                    <path
                        d="M12 3.5c-4.4 0-7.5 3-7.5 7.2 0 2.7 1.3 4.7 3.3 5.9v3.9h8.4v-3.9c2-1.2 3.3-3.2 3.3-5.9 0-4.2-3.1-7.2-7.5-7.2z"
                    />
                    <circle cx="8.8" cy="11.4" r="1.9" class="reaction-wheel-hole" />
                    <circle cx="15.2" cy="11.4" r="1.9" class="reaction-wheel-hole" />
                    <path d="M12 14.2l-1.1 2h2.2z" class="reaction-wheel-hole" />
                </template>
                <text
                    v-else-if="option.kind === 'sleep'"
                    x="12"
                    y="17"
                    text-anchor="middle"
                    class="reaction-wheel-text"
                >
                    Zzz
                </text>
                <path
                    v-else-if="option.kind === 'star'"
                    d="M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"
                />
                <text
                    v-else-if="option.kind === 'laugh'"
                    x="12"
                    y="17.5"
                    text-anchor="middle"
                    class="reaction-wheel-text"
                >
                    XD
                </text>
                <template v-else>
                    <path
                        d="M12 4v6M12 14v6M4 12h6M14 12h6M6.3 6.3l4.2 4.2M13.5 13.5l4.2 4.2M17.7 6.3l-4.2 4.2M10.5 13.5l-4.2 4.2"
                        fill="none"
                        stroke-width="2.4"
                        stroke-linecap="round"
                    />
                </template>
            </svg>
        </button>
    </div>
</template>

<style scoped>
.reaction-wheel-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1200;
    background: rgba(4, 5, 12, 0.35);
}

.reaction-wheel-center {
    position: absolute;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid rgba(196, 181, 253, 0.9);
    transform: translate(-50%, -50%);
    pointer-events: none;
}

.reaction-wheel-option {
    position: absolute;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    border: 1px solid rgba(196, 181, 253, 0.6);
    background: rgba(16, 19, 31, 0.95);
    color: #c4b5fd;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    cursor: pointer;
    padding: 0;
}

.reaction-wheel-option:hover,
.reaction-wheel-option:focus-visible {
    border-color: #c4b5fd;
    background: rgba(76, 29, 149, 0.92);
    color: #fff;
}

.reaction-wheel-option svg {
    width: 30px;
    height: 30px;
    fill: currentColor;
    stroke: currentColor;
}

.reaction-wheel-hole {
    fill: rgba(16, 19, 31, 0.95);
    stroke: none;
}

.reaction-wheel-text {
    font-size: 11px;
    font-weight: 800;
    fill: currentColor;
    stroke: none;
}
</style>
