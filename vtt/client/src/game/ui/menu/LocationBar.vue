<script setup lang="ts">
import type { SortableEvent } from "sortablejs";
import { computed, ref, toRef } from "vue";
import { VueDraggable } from "vue-draggable-plus";
import { useI18n } from "vue-i18n";

import { useModal } from "../../../core/plugins/modals/plugin";
import { coreStore } from "../../../store/core";
import { locationStore } from "../../../store/location";
import { sendLocationChange, sendNewLocation } from "../../api/emits/location";
import { Role } from "../../models/role";
import type { Location } from "../../models/settings";
import { gameState } from "../../systems/game/state";
import { playerSystem } from "../../systems/players";
import { playerState } from "../../systems/players/state";
import { locationSettingsState } from "../../systems/settings/location/state";
import { uiSystem } from "../../systems/ui";

const { t } = useI18n();
const modals = useModal();

const activeLocations = computed({
    get() {
        return locationStore.activeLocations.value;
    },
    set(locs: Location[]) {
        locationStore.setActiveLocations(locs, true);
    },
});

const expanded = ref<Set<number>>(new Set());

const hasArchivedLocations = computed(() => locationStore.archivedLocations.value.length > 0);

async function showArchivedLocations(): Promise<void> {
    const archivedLocations = locationStore.archivedLocations.value;
    if (archivedLocations.length === 0) return;

    const choices = await modals.selectionBox(
        "Select a location to restore",
        archivedLocations.map((l) => l.name),
    );
    const location = archivedLocations.find((l) => l.name === choices?.[0]);
    if (choices !== undefined && location !== undefined) {
        locationStore.unarchiveLocation(location.id, true);
    }
}

async function createLocation(): Promise<void> {
    const value = await modals.prompt(
        t("game.ui.menu.LocationBar.new_location_name"),
        t("game.ui.menu.LocationBar.create_new_location"),
    );
    if (value !== undefined) sendNewLocation(value);
}

function changeLocation(id: number): void {
    sendLocationChange({ location: id, users: [playerSystem.getCurrentPlayer()!.name] });
    coreStore.setLoading(true);
}

function openLocationSettings(location: number): void {
    uiSystem.showLocationSettings(location);
}

function toggleExpanded(id: number): void {
    if (expanded.value.has(id)) expanded.value.delete(id);
    else expanded.value.add(id);
}

function onDragAdd(event: SortableEvent): void {
    event.clone.replaceWith(event.item);
}

function endPlayerDrag(e: SortableEvent): void {
    e.item.style.removeProperty("transform");
    const fromLocation = Number.parseInt(e.from.dataset.loc!);
    const toLocation = Number.parseInt(e.to.dataset.loc!);
    if (Number.isNaN(toLocation) || fromLocation === toLocation) return;
    const targetPlayer = e.item.textContent.trim();

    for (const player of playerState.raw.players.values()) {
        if (player.name === targetPlayer) {
            playerSystem.updatePlayersLocation([player.name], toLocation, true);
            break;
        }
    }
}

function endPlayersDrag(e: SortableEvent): void {
    e.item.style.removeProperty("transform");
    const fromLocation = Number.parseInt(e.from.dataset.loc!);
    const toLocation = Number.parseInt(e.to.dataset.loc!);
    if (Number.isNaN(toLocation) || fromLocation === toLocation) return;

    const players = [];
    for (const player of playerState.raw.players.values()) {
        if (player.location === fromLocation && player.role !== Role.DM) {
            players.push(player.name);
        }
    }
    playerSystem.updatePlayersLocation(players, toLocation, true);

    if (expanded.value.has(fromLocation)) {
        expanded.value.delete(fromLocation);
        expanded.value.add(toLocation);
    }
}

const activeLocation = toRef(locationSettingsState.reactive, "activeLocation");

// Alternativas ao arrastar, para toque e teclado.
function moveScene(index: number, direction: -1 | 1): void {
    const locations = [...activeLocations.value];
    const target = index + direction;
    if (target < 0 || target >= locations.length) return;
    const [moved] = locations.splice(index, 1);
    locations.splice(target, 0, moved!);
    activeLocations.value = locations;
}

function movePlayer(player: string, event: Event): void {
    const target = Number.parseInt((event.target as HTMLSelectElement).value, 10);
    if (Number.isNaN(target)) return;
    playerSystem.updatePlayersLocation([player], target, true);
}
</script>

<template>
    <div v-if="gameState.reactive.isDm" id="location-bar" class="shell-surface">
        <div class="location-bar-header">
            <h2>{{ t("game.ui.shell.scenes") }}</h2>
            <div class="location-bar-actions">
                <button
                    type="button"
                    class="shell-icon-button"
                    :title="t('game.ui.menu.LocationBar.add_new_location')"
                    :aria-label="t('game.ui.menu.LocationBar.add_new_location')"
                    @click="createLocation"
                >
                    <font-awesome-icon icon="plus" />
                </button>
                <button
                    type="button"
                    class="shell-icon-button"
                    title="Cenas arquivadas"
                    aria-label="Cenas arquivadas"
                    :disabled="!hasArchivedLocations"
                    @click="showArchivedLocations"
                >
                    <font-awesome-icon icon="archive" />
                </button>
            </div>
        </div>
        <VueDraggable id="locations" v-model="activeLocations" handle=".drag-handle">
            <template v-for="(location, locationIndex) of activeLocations" :key="location.id">
                <div class="location" :class="{ 'is-active': activeLocation === location.id }">
                    <div class="location-name">
                        <div class="drag-handle" aria-hidden="true">
                            <font-awesome-icon icon="grip-vertical" />
                        </div>
                        <button
                            type="button"
                            class="location-name-label"
                            :title="location.name"
                            @click="changeLocation(location.id)"
                        >
                            {{ location.name }}
                        </button>
                        <button
                            type="button"
                            class="location-icon-button"
                            :aria-label="t('game.ui.shell.move_up', {}, { default: 'Mover para cima' })"
                            :title="t('game.ui.shell.move_up', {}, { default: 'Mover para cima' })"
                            :disabled="locationIndex === 0"
                            @click="moveScene(locationIndex, -1)"
                        >
                            <font-awesome-icon icon="chevron-up" />
                        </button>
                        <button
                            type="button"
                            class="location-icon-button"
                            :aria-label="t('game.ui.shell.move_down', {}, { default: 'Mover para baixo' })"
                            :title="t('game.ui.shell.move_down', {}, { default: 'Mover para baixo' })"
                            :disabled="locationIndex === activeLocations.length - 1"
                            @click="moveScene(locationIndex, 1)"
                        >
                            <font-awesome-icon icon="chevron-down" />
                        </button>
                        <button
                            type="button"
                            class="location-icon-button"
                            :title="t('game.ui.shell.settings')"
                            :aria-label="t('game.ui.shell.settings')"
                            @click="openLocationSettings(location.id)"
                        >
                            <font-awesome-icon icon="cog" />
                        </button>
                    </div>
                    <VueDraggable
                        v-show="locationStore.state.playerLocations.has(location.id)"
                        class="location-players"
                        :model-value="[{ id: location.id }]"
                        :data-loc="location.id"
                        :group="{ name: 'players', pull: 'clone' }"
                        handle=".player-collapse-header"
                        @add="onDragAdd"
                        @end="endPlayersDrag"
                    >
                        <div :key="location.id" class="player-collapse-header">
                            <span>{{ t("common.players") }}</span>
                            <button
                                type="button"
                                class="location-icon-button"
                                :title="t('game.ui.menu.LocationBar.show_specific_pl')"
                                :aria-label="t('game.ui.menu.LocationBar.show_specific_pl')"
                                :aria-expanded="expanded.has(location.id)"
                                @click="toggleExpanded(location.id)"
                            >
                                <font-awesome-icon :icon="expanded.has(location.id) ? 'chevron-up' : 'chevron-down'" />
                            </button>
                        </div>
                    </VueDraggable>
                    <VueDraggable
                        v-show="expanded.has(location.id)"
                        class="player-collapse-content"
                        :model-value="[...(locationStore.state.playerLocations.get(location.id) ?? [])]"
                        :data-loc="location.id"
                        group="player"
                        @end="endPlayerDrag"
                    >
                        <div
                            v-for="player of locationStore.state.playerLocations.get(location.id)"
                            :key="player"
                            class="player-collapse-item"
                        >
                            <span>{{ player }}</span>
                            <select
                                v-if="activeLocations.length > 1"
                                class="player-move-select"
                                :aria-label="`${t('game.ui.shell.move_player_to', {}, { default: 'Mover jogador para a cena' })}: ${player}`"
                                @change="movePlayer(player, $event)"
                            >
                                <option value="" selected>
                                    {{ t("game.ui.shell.move_to", {}, { default: "Mover para..." }) }}
                                </option>
                                <option
                                    v-for="target of activeLocations.filter((l) => l.id !== location.id)"
                                    :key="target.id"
                                    :value="target.id"
                                >
                                    {{ target.name }}
                                </option>
                            </select>
                        </div>
                    </VueDraggable>
                    <VueDraggable
                        v-show="!locationStore.state.playerLocations.has(location.id)"
                        class="location-players-empty"
                        :group="{ name: 'empty-players', put: ['players', 'player'] }"
                        :model-value="[{ id: location.id }]"
                        :data-loc="location.id"
                        @add="onDragAdd"
                    >
                        <div :key="location.id"></div>
                    </VueDraggable>
                </div>
            </template>
        </VueDraggable>
    </div>
</template>

<style scoped lang="scss">
#location-bar {
    position: fixed;
    top: 4.25rem;
    left: 0.75rem;
    z-index: 46;
    display: flex;
    width: min(22.5rem, calc(100vw - 1.5rem));
    max-height: min(70vh, 36rem);
    flex-direction: column;
    overflow: hidden;
}

.location-bar-header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.4rem 0.4rem 0.4rem 1rem;
    border-bottom: 1px solid var(--shell-border-soft);

    h2 {
        margin: 0;
        color: #fff;
        font-size: 0.92rem;
        font-weight: 700;
    }
}

.location-bar-actions {
    display: flex;
    gap: 0.15rem;

    .shell-icon-button {
        width: 2.75rem;
        height: 2.75rem;
        font-size: 0.95rem;
    }
}

#locations {
    display: flex;
    min-height: 0;
    flex-direction: column;
    gap: 0.45rem;
    overflow-y: auto;
    padding: 0.65rem;
    scrollbar-color: #5b4ca0 transparent;
}

.location {
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.7rem;
    background: var(--shell-bg-soft);
    user-select: none;

    &.is-active {
        border-color: rgba(196, 181, 253, 0.55);
        background: linear-gradient(120deg, rgba(99, 102, 241, 0.32), rgba(139, 92, 246, 0.14));
        box-shadow: inset 3px 0 var(--shell-accent-light);
    }
}

.location-name {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.25rem;
    padding: 0.2rem 0.35rem 0.2rem 0.5rem;
}

.drag-handle {
    display: grid;
    width: 1.5rem;
    height: 2.25rem;
    flex: 0 0 auto;
    place-items: center;
    color: var(--shell-text-dim);
    cursor: grab;

    &:active {
        cursor: grabbing;
    }
}

.location-name-label {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    padding: 0.45rem 0.25rem;
    border: 0;
    background: transparent;
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-size: 0.9rem;
    font-weight: 650;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;

    &:hover,
    &:focus-visible {
        color: #fff;
        outline: none;
    }
}

.location-icon-button {
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    flex: 0 0 auto;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0.55rem;
    background: transparent;
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 0.85rem;

    &:hover,
    &:focus-visible {
        border-color: var(--shell-border);
        background: var(--shell-accent-soft);
        color: #fff;
        outline: none;
    }
}

.player-collapse-header {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: space-between;
    padding: 0 0.35rem 0.25rem 1rem;
    color: var(--shell-text-dim);
    font-size: 0.78rem;
    font-weight: 650;
}

.player-collapse-content {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0 0.65rem 0.65rem 1rem;
}

.player-collapse-item {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.65rem;
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.05);
    color: var(--shell-text);
    font-size: 0.82rem;
    cursor: grab;
}

.player-move-select {
    min-height: 2.75rem;
    max-width: 9rem;
    padding: 0.3rem 0.4rem;
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.5rem;
    background: var(--shell-bg-solid);
    color: var(--shell-text);
    font: inherit;
    font-size: 0.8rem;
}

.location-players-empty {
    min-height: 0.35rem;
}

@media (max-width: 700px) {
    #location-bar {
        top: 3.9rem;
        left: 0.5rem;
        width: calc(100vw - 1rem);
        max-height: 62vh;
    }
}
</style>
