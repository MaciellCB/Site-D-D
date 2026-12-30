<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";
import { useI18n } from "vue-i18n";
import { POSITION, useToast } from "vue-toastification";

import { g2l, l2g } from "../../../core/conversions";
import { toGP, toLP } from "../../../core/geometry";
import type { GlobalPoint } from "../../../core/geometry";
import { getAllShapes } from "../../id";
import { LayerName } from "../../models/floor";
import { floorState } from "../../systems/floors/state";
import { focusSystem } from "../../systems/focus";
import { focusState } from "../../systems/focus/state";
import { positionState } from "../../systems/position/state";

/**
 * Anel do ponto de foco do mestre e escolha do ponto.
 *
 * O anel e so visual, em coordenadas do mapa: acompanha a camera,
 * pulsa com escurecimento leve ao redor e some em poucos segundos.
 * Quem pausou o foco nesta tela ve o anel se o ponto estiver na
 * tela, mas a camera dele nao anda. Movimento reduzido desliga o
 * pulso pelo CSS.
 *
 * Na escolha, uma camada captura o clique do mestre: ponto solto
 * vale o ponto, clique em token foca o centro do token. Esc ou
 * clique direito cancela antes de disparar.
 */

const { t } = useI18n();
const toast = useToast();

const spotlight = computed(() => {
    const spot = focusState.spotlight;
    if (spot === null) return null;
    if (spot.floor !== null && spot.floor !== floorState.currentFloor.value?.name) return null;
    // Recalcula a posicao na tela a cada movimento da camera.
    void positionState.reactive.viewRevision;
    const screen = g2l(toGP(spot.x, spot.y));
    return {
        key: spot.startedAt,
        x: screen.x,
        y: screen.y,
        durationMs: Math.max(0, spot.expiresAt - spot.startedAt),
    };
});

function snapToToken(point: GlobalPoint): GlobalPoint {
    let best: { center: GlobalPoint; area: number } | null = null;
    for (const shape of getAllShapes()) {
        if (shape.floorId !== floorState.currentFloor.value?.id) continue;
        if (shape.layerName !== LayerName.Tokens && shape.layerName !== LayerName.Dm) continue;
        if (shape.options.skipDraw ?? false) continue;
        if (!shape.contains(point)) continue;
        const box = shape.getAABB();
        const area = Math.abs(box.w * box.h);
        if (best === null || area < best.area) best = { center: shape.center, area };
    }
    return best?.center ?? point;
}

async function onPick(event: MouseEvent): Promise<void> {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const point = snapToToken(l2g(toLP(event.clientX, event.clientY)));
    const floor = floorState.currentFloor.value?.name ?? null;
    try {
        const result = await focusSystem.sendPoint(point, floor);
        if (!result.ok) {
            toast.error(
                t(
                    result.error === "rate_limited"
                        ? "game.ui.shell.focus_point_rate"
                        : "game.ui.shell.focus_point_error",
                ),
                { position: POSITION.TOP_RIGHT },
            );
        }
    } catch (error) {
        console.error("Não foi possível focar todo mundo no ponto escolhido.", error);
        toast.error(t("game.ui.shell.focus_point_error"), { position: POSITION.TOP_RIGHT });
    }
}

function onPickContextMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    focusSystem.cancelPicking();
}

function onKeyDown(event: KeyboardEvent): void {
    if (!focusState.picking || event.key !== "Escape") return;
    // Esc cancela so a escolha do ponto, sem fechar painel junto.
    event.preventDefault();
    event.stopPropagation();
    focusSystem.cancelPicking();
}

watch(
    () => focusState.picking,
    (picking) => {
        if (picking) window.addEventListener("keydown", onKeyDown, true);
        else window.removeEventListener("keydown", onKeyDown, true);
    },
);

onBeforeUnmount(() => {
    window.removeEventListener("keydown", onKeyDown, true);
});
</script>

<template>
    <div
        v-if="spotlight"
        :key="spotlight.key"
        class="focus-spotlight"
        aria-hidden="true"
        :style="{
            background: `radial-gradient(circle at ${spotlight.x}px ${spotlight.y}px, transparent 5.5rem, rgba(4, 5, 10, 0.42) 11rem)`,
            animationDuration: `${spotlight.durationMs}ms`,
        }"
    >
        <div class="focus-ring" :style="{ left: `${spotlight.x}px`, top: `${spotlight.y}px` }"></div>
    </div>

    <div
        v-if="focusState.picking"
        class="focus-picking"
        role="dialog"
        aria-modal="true"
        :aria-label="t('game.ui.shell.focus_point_hint')"
        @click="onPick"
        @contextmenu="onPickContextMenu"
    >
        <div class="focus-picking-hint shell-surface">
            <font-awesome-icon icon="arrows-to-circle" />
            <span>{{ t("game.ui.shell.focus_point_hint") }}</span>
            <button type="button" class="focus-picking-cancel" @click.stop="focusSystem.cancelPicking()">
                {{ t("common.cancel") }}
            </button>
        </div>
    </div>
</template>

<style scoped lang="scss">
.focus-spotlight {
    position: fixed;
    inset: 0;
    z-index: 40;
    pointer-events: none;
    animation-name: focus-spotlight-fade;
    animation-timing-function: ease;
    animation-fill-mode: forwards;
}

.focus-ring {
    position: absolute;
    width: 11rem;
    height: 11rem;
    border: 3px solid rgba(196, 181, 253, 0.95);
    border-radius: 50%;
    box-shadow:
        0 0 0 2px rgba(76, 29, 149, 0.55),
        0 0 34px rgba(139, 92, 246, 0.75),
        inset 0 0 34px rgba(139, 92, 246, 0.35);
    transform: translate(-50%, -50%);

    &::after {
        position: absolute;
        inset: -3px;
        border: 2px solid rgba(196, 181, 253, 0.8);
        border-radius: 50%;
        content: "";
        animation: focus-ring-pulse 1.15s ease-out infinite;
    }
}

@keyframes focus-spotlight-fade {
    0% {
        opacity: 0;
    }
    8% {
        opacity: 1;
    }
    82% {
        opacity: 1;
    }
    100% {
        opacity: 0;
    }
}

@keyframes focus-ring-pulse {
    0% {
        opacity: 0.85;
        transform: scale(1);
    }
    100% {
        opacity: 0;
        transform: scale(1.28);
    }
}

.focus-picking {
    position: fixed;
    inset: 0;
    z-index: 60;
    cursor: crosshair;
    pointer-events: auto;
}

.focus-picking-hint {
    position: fixed;
    top: 4.6rem;
    left: 50%;
    display: flex;
    max-width: calc(100vw - 1.5rem);
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem 0.8rem;
    color: var(--shell-text);
    font-size: 0.88rem;
    font-weight: 650;
    transform: translateX(-50%);
}

.focus-picking-cancel {
    min-height: 2.75rem;
    padding: 0.4rem 0.8rem;
    border: 1px solid var(--shell-border);
    border-radius: 0.6rem;
    background: var(--shell-bg-soft);
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-weight: 650;

    &:hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.6);
        color: #fff;
        outline: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .focus-ring::after {
        animation: none;
        opacity: 0;
    }
}
</style>
