<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { positionSystem } from "../../systems/position";
import { positionState } from "../../systems/position/state";

const { t } = useI18n();

// zoomDisplay vai de 0 (bem perto) a 1 (bem longe); a porcentagem é o
// fator de zoom real da mesma curva usada em core/conversions.
const percent = computed(() => {
    const display = positionState.reactive.zoomDisplay;
    return Math.round(100 / (-5 / 3 + (28 / 15) * Math.exp(1.83 * display)));
});

function step(direction: 1 | -1): void {
    const next = positionState.reactive.zoomDisplay - direction * 0.08;
    positionSystem.updateZoom(Math.min(1, Math.max(0, next)), positionSystem.screenCenter);
}

function reset(): void {
    positionSystem.setZoomDisplay(0.5, { invalidate: true, updateSectors: true, sync: true });
    positionSystem.returnToBounds();
}
</script>

<template>
    <div id="shell-zoom" class="shell-surface">
        <button
            type="button"
            class="zoom-button"
            :aria-label="t('game.ui.shell.zoom_out')"
            :title="t('game.ui.shell.zoom_out')"
            @click="step(-1)"
        >
            <font-awesome-icon icon="minus" />
        </button>
        <button
            type="button"
            class="zoom-percent"
            :aria-label="t('game.ui.shell.zoom_reset')"
            :title="t('game.ui.shell.zoom_reset')"
            @click="reset"
        >
            {{ percent }}%
        </button>
        <button
            type="button"
            class="zoom-button"
            :aria-label="t('game.ui.shell.zoom_in')"
            :title="t('game.ui.shell.zoom_in')"
            @click="step(1)"
        >
            <font-awesome-icon icon="plus" />
        </button>
    </div>
</template>

<style scoped lang="scss">
#shell-zoom {
    position: fixed;
    right: 0.75rem;
    bottom: 0.75rem;
    z-index: 47;
    display: flex;
    height: 3.5rem;
    align-items: center;
    gap: 0.15rem;
    padding: 0.375rem;
}

.zoom-button,
.zoom-percent {
    display: grid;
    height: 2.75rem;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0.65rem;
    background: transparent;
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;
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
}

.zoom-button {
    width: 2.75rem;
    font-size: 0.95rem;
}

.zoom-percent {
    min-width: 3.6rem;
    padding: 0 0.4rem;
    color: var(--shell-text);
    font-size: 0.85rem;
    font-weight: 750;
    font-variant-numeric: tabular-nums;
}

@media (max-width: 1100px) {
    #shell-zoom {
        bottom: calc(var(--shell-dock-height) + 1.5rem);
    }
}

@media (max-width: 700px) {
    #shell-zoom {
        right: 0.5rem;
        bottom: calc(var(--shell-dock-height) + 1rem);
        height: 3.25rem;
        padding: 0.25rem;
    }

    .zoom-button,
    .zoom-percent {
        height: 2.75rem;
    }

    .zoom-button {
        width: 2.5rem;
    }

    .zoom-percent {
        min-width: 3.2rem;
    }
}
</style>
