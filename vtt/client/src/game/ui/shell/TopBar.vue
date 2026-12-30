<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { baseAdjust } from "../../../core/http";
import { coreStore } from "../../../store/core";
import { locationStore } from "../../../store/location";
import { ToolMode } from "../../models/tools";
import { floorSystem } from "../../systems/floors";
import { gameSystem } from "../../systems/game";
import { gameState } from "../../systems/game/state";
import { playerState } from "../../systems/players/state";
import { locationSettingsState } from "../../systems/settings/location/state";
import { shellState, toggleScenes } from "../../systems/ui/shell";
import { activeToolMode, toggleActiveMode } from "../../tools/tools";
import LocationBar from "../menu/LocationBar.vue";

const { t } = useI18n();

const currentSceneName = computed(
    () =>
        locationStore.activeLocations.value.find(
            (location) => location.id === locationSettingsState.reactive.activeLocation,
        )?.name ?? "Mapa Grid",
);

const releaseVersion = computed(() => coreStore.state.version.release);

// Jogadores na cena atual, para os avatares abaixo do chip de cena.
const scenePlayers = computed(() => {
    const activeLocation = locationSettingsState.reactive.activeLocation;
    return [...playerState.reactive.players.values()].filter((player) => player.location === activeLocation);
});

function initials(name: string): string {
    return name.trim().slice(0, 2).toUpperCase() || "?";
}

const toolModes = computed(() => [
    { name: t("tool.Build"), mode: ToolMode.Build, icon: "paint-brush" },
    { name: t("tool.Play"), mode: ToolMode.Play, icon: "play" },
]);

function setToolMode(mode: ToolMode): void {
    if (activeToolMode.value !== mode) toggleActiveMode();
}

function toggleFakePlayer(): void {
    gameSystem.setFakePlayer(!gameState.raw.isFakePlayer);
}

function toggleLoS(): void {
    locationSettingsState.mutableReactive.losOverwritten = !locationSettingsState.raw.losOverwritten;
    floorSystem.invalidateLightAllFloors();
}
</script>

<template>
    <div id="shell-topbar">
        <div id="shell-scene-cluster">
            <button
                id="shell-scene-chip"
                type="button"
                class="shell-surface"
                :disabled="!gameState.reactive.isDm"
                :aria-expanded="gameState.reactive.isDm ? shellState.scenesOpen : undefined"
                :aria-label="
                    gameState.reactive.isDm
                        ? t(shellState.scenesOpen ? 'game.ui.shell.close_scenes' : 'game.ui.shell.open_scenes')
                        : currentSceneName
                "
                :title="currentSceneName"
                @click="toggleScenes"
            >
                <img :src="baseAdjust('/static/favicon.png')" alt="" />
                <span class="scene-chip-text">
                    <strong>{{ currentSceneName }}</strong>
                    <small>Mapa Grid<span v-if="releaseVersion"> · {{ releaseVersion }}</span></small>
                </span>
                <font-awesome-icon
                    v-if="gameState.reactive.isDm"
                    class="scene-chip-arrow"
                    :icon="shellState.scenesOpen ? 'chevron-up' : 'chevron-down'"
                />
            </button>
            <div
                v-if="scenePlayers.length > 0"
                id="shell-player-avatars"
                :aria-label="t('game.ui.shell.players_online')"
            >
                <span
                    v-for="player of scenePlayers.slice(0, 6)"
                    :key="player.id"
                    class="player-avatar"
                    :title="player.name"
                >
                    {{ initials(player.name) }}
                </span>
                <span v-if="scenePlayers.length > 6" class="player-avatar player-avatar-more">
                    +{{ scenePlayers.length - 6 }}
                </span>
            </div>
        </div>

        <div v-if="gameState.reactive.isDm" id="shell-mode-cluster" class="shell-surface">
            <div class="shell-segmented" role="group" :aria-label="t('game.ui.tools.tools.change_mode')">
                <button
                    v-for="mode of toolModes"
                    :key="mode.mode"
                    type="button"
                    :class="{ 'is-active': activeToolMode === mode.mode }"
                    :aria-pressed="activeToolMode === mode.mode"
                    :title="mode.name"
                    @click="setToolMode(mode.mode)"
                >
                    <font-awesome-icon :icon="mode.icon" />
                    <span class="mode-label">{{ mode.name }}</span>
                </button>
            </div>
            <div class="mode-toggles">
                <button
                    type="button"
                    class="shell-icon-button"
                    :class="{ 'is-active': gameState.reactive.isFakePlayer }"
                    :aria-label="t('game.ui.tools.tools.FP_title')"
                    :aria-pressed="gameState.reactive.isFakePlayer"
                    @click="toggleFakePlayer"
                >
                    <font-awesome-icon icon="user-tag" />
                    <span class="shell-tip tip-below">{{ t("game.ui.tools.tools.FP_title") }}</span>
                </button>
                <button
                    v-if="locationSettingsState.reactive.fowLos.value"
                    type="button"
                    class="shell-icon-button"
                    :class="{ 'is-active': !locationSettingsState.reactive.losOverwritten }"
                    :aria-label="t('game.ui.tools.tools.LOS_title')"
                    :aria-pressed="!locationSettingsState.reactive.losOverwritten"
                    @click="toggleLoS"
                >
                    <font-awesome-icon icon="eye" />
                    <span class="shell-tip tip-below">{{ t("game.ui.tools.tools.LOS_title") }}</span>
                </button>
            </div>
        </div>

        <LocationBar v-if="shellState.scenesOpen" />
    </div>
</template>

<style scoped lang="scss">
#shell-topbar {
    pointer-events: none;
}

#shell-scene-cluster {
    position: fixed;
    top: 0.75rem;
    left: 0.75rem;
    z-index: 47;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.45rem;
    pointer-events: none;
}

#shell-scene-chip {
    display: flex;
    max-width: min(20rem, calc(100vw - 9rem));
    min-height: 3.25rem;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.7rem;
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    text-align: left;

    &:disabled {
        cursor: default;
        opacity: 1;
    }

    &:not(:disabled):hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.55);
        outline: none;
    }

    img {
        width: 1.9rem;
        height: 1.9rem;
        flex: 0 0 auto;
        object-fit: contain;
    }
}

.scene-chip-text {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.08rem;

    strong {
        overflow: hidden;
        color: #fff;
        font-size: 0.85rem;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    small {
        color: var(--shell-text-dim);
        font-size: 0.64rem;
        white-space: nowrap;
    }
}

.scene-chip-arrow {
    flex: 0 0 auto;
    color: var(--shell-accent-light);
    font-size: 0.75rem;
}

#shell-player-avatars {
    display: flex;
    padding-left: 0.35rem;
    pointer-events: auto;
}

.player-avatar {
    display: grid;
    width: 1.9rem;
    height: 1.9rem;
    place-items: center;
    margin-left: -0.45rem;
    border: 2px solid #14172a;
    border-radius: 50%;
    background: linear-gradient(145deg, #4c3a8f, #2b2350);
    color: #e9e5ff;
    font-size: 0.62rem;
    font-weight: 800;

    &:first-child {
        margin-left: 0;
    }
}

.player-avatar-more {
    background: #232743;
    color: var(--shell-text-dim);
}

#shell-mode-cluster {
    position: fixed;
    top: 0.75rem;
    left: 50%;
    z-index: 47;
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem;
    transform: translateX(-50%);
}

.mode-toggles {
    display: flex;
    gap: 0.15rem;
    padding-left: 0.35rem;
    border-left: 1px solid var(--shell-border-soft);

    .shell-icon-button {
        width: 2.75rem;
        height: 2.75rem;
        font-size: 0.95rem;
    }
}

.tip-below {
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translate(-50%, -0.2rem);
}

.shell-icon-button:hover .tip-below,
.shell-icon-button:focus-visible .tip-below {
    transform: translate(-50%, 0);
}

@media (max-width: 700px) {
    #shell-scene-cluster {
        top: 0.5rem;
        left: 0.5rem;
    }

    #shell-scene-chip {
        max-width: 44vw;
        min-height: 2.75rem;
        padding: 0.3rem 0.55rem;

        img {
            width: 1.5rem;
            height: 1.5rem;
        }
    }

    .scene-chip-text small {
        display: none;
    }

    #shell-player-avatars {
        display: none;
    }

    #shell-mode-cluster {
        top: 0.5rem;
        right: 0.5rem;
        left: auto;
        transform: none;
    }

    .mode-label {
        display: none;
    }

    #shell-mode-cluster .shell-segmented button {
        min-width: 2.75rem;
        justify-content: center;
        padding: 0.35rem 0.5rem;
    }
}
</style>
