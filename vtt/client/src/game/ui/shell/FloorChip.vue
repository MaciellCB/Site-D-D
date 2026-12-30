<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { floorSystem } from "../../systems/floors";
import { floorState } from "../../systems/floors/state";
import { gameState } from "../../systems/game/state";

const { t } = useI18n();

/**
 * Seletor visual de andar, além do PageUp e PageDown. Player só vê os
 * andares visíveis para ele; o mestre vê todos, com marca nos escondidos.
 * A ordem na tela é de cima para baixo, como os andares de um prédio.
 */
const visibleFloors = computed(() =>
    floorState.reactive.floors
        .map((floor, index) => ({ floor, index }))
        .filter(({ floor }) => gameState.reactive.isDm || floor.playerVisible)
        .toReversed(),
);

const showSelector = computed(() => visibleFloors.value.length > 1);

function selectFloor(index: number): void {
    floorSystem.selectFloor({ position: index }, true);
}
</script>

<template>
    <nav
        v-if="showSelector"
        id="shell-floors"
        class="shell-surface"
        :aria-label="t('game.ui.shell.floors', {}, { default: 'Andares' })"
    >
        <button
            v-for="{ floor, index } of visibleFloors"
            :key="floor.id"
            type="button"
            class="floor-button"
            :class="{ 'is-active': floorState.reactive.floorIndex === index }"
            :aria-label="`${t('common.floor')}: ${floor.name}`"
            :aria-current="floorState.reactive.floorIndex === index ? 'true' : undefined"
            :title="floor.name"
            @click="selectFloor(index)"
        >
            <font-awesome-icon v-if="!floor.playerVisible" icon="eye-slash" class="floor-hidden-icon" />
            <span class="floor-name">{{ floor.name }}</span>
        </button>
    </nav>
</template>

<style scoped lang="scss">
#shell-floors {
    position: fixed;
    bottom: 0.75rem;
    left: 0.75rem;
    z-index: 47;
    display: flex;
    max-height: min(50vh, 22rem);
    flex-direction: column;
    gap: 0.15rem;
    overflow-y: auto;
    padding: 0.375rem;
    scrollbar-width: none;

    &::-webkit-scrollbar {
        display: none;
    }
}

.floor-button {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.65rem;
    border: 1px solid transparent;
    border-radius: 0.65rem;
    background: transparent;
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 0.82rem;
    font-weight: 650;
    text-align: left;

    &:hover,
    &:focus-visible {
        border-color: var(--shell-border);
        background: var(--shell-accent-soft);
        color: #fff;
        outline: none;
    }

    &.is-active {
        border-color: rgba(196, 181, 253, 0.55);
        background: linear-gradient(145deg, rgba(99, 102, 241, 0.45), rgba(139, 92, 246, 0.32));
        color: #fff;
    }
}

.floor-hidden-icon {
    flex: 0 0 auto;
    font-size: 0.72rem;
    opacity: 0.75;
}

.floor-name {
    max-width: 9rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

@media (max-width: 1100px) {
    #shell-floors {
        bottom: calc(var(--shell-dock-height) + 1.5rem);
    }
}

@media (max-width: 700px) {
    #shell-floors {
        bottom: calc(var(--shell-dock-height) + 1rem);
        left: 0.5rem;
        max-height: 38vh;
        padding: 0.25rem;
    }

    .floor-name {
        max-width: 6.5rem;
    }
}
</style>
