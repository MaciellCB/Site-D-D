<script setup lang="ts">
import { computed, toRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { POSITION, useToast } from "vue-toastification";

import { coreStore } from "../../../store/core";
import { socket } from "../../api/socket";
import { clearGame } from "../../clear";
import { ToolMode } from "../../models/tools";
import { setCenterPosition } from "../../position";
import { pickAsset } from "../../systems/assets/ui";
import { clientSystem } from "../../systems/client";
import type { ClientId } from "../../systems/client/models";
import { compendiumSystem } from "../../systems/compendium";
import { compendiumState } from "../../systems/compendium/state";
import { focusSystem } from "../../systems/focus";
import { focusState } from "../../systems/focus/state";
import { gameState } from "../../systems/game/state";
import { initiativeState } from "../../systems/initiative/state";
import { closeInitiativeDialog, openInitiativeDialog } from "../../systems/initiative/ui";
import { noteState } from "../../systems/notes/state";
import { toggleNoteManager } from "../../systems/notes/ui";
import { playerState } from "../../systems/players/state";
import { roomState } from "../../systems/room/state";
import { uiSystem } from "../../systems/ui";
import {
    chatUnread,
    closeDrawer,
    shellState,
    toggleChat,
    toggleDrawer,
    type ShellDrawer,
} from "../../systems/ui/shell";
import { uiState } from "../../systems/ui/state";
import { activeToolMode } from "../../tools/tools";
import Floors from "../Floors.vue";
import Characters from "../menu/Characters.vue";
import CharacterSheetPanel from "../notes/CharacterSheetPanel.vue";
import DiceTool from "../tools/DiceTool.vue";
import EquippedDicePanel from "../tools/EquippedDicePanel.vue";

const { t } = useI18n();
const router = useRouter();
const toast = useToast();
const username = toRef(coreStore.state, "username");

const showAssets = computed(() => gameState.reactive.isDm && activeToolMode.value === ToolMode.Build);
const unread = computed(() => chatUnread());

watch(showAssets, (visible) => {
    if (!visible && shellState.drawer === "assets") closeDrawer();
});

const drawerTitle = computed(() => {
    switch (shellState.drawer) {
        case "assets":
            return t("game.ui.shell.assets");
        case "dice":
            return t("game.ui.shell.dice");
        case "sheet":
            return t("game.ui.shell.sheet");
        case "settings":
            return t("game.ui.shell.settings");
        default:
            return "";
    }
});

function toggleInitiative(): void {
    if (initiativeState.reactive.showInitiative) closeInitiativeDialog();
    else openInitiativeDialog(true);
}

function openClientSettings(): void {
    uiSystem.showClientSettings(true);
}

function openDmSettings(): void {
    uiSystem.showDmSettings(true);
}

const otherClientInfo = computed(() => {
    const info = [];
    for (const [playerId, player] of playerState.reactive.players) {
        if (player.name === username.value) continue;
        const clients = [...clientSystem.getClients(playerId)];
        if (clients.length > 0) info.push({ player, client: clients[0]! });
    }
    return info;
});

function jumpToClient(client: ClientId): void {
    const location = clientSystem.getClientLocation(client);
    if (location === undefined) return;
    setCenterPosition(location);
}

async function exit(): Promise<void> {
    clearGame("leaving");
    await router.push({ name: "games" });
}

function isDrawer(drawer: ShellDrawer): boolean {
    return shellState.drawer === drawer;
}

// Foco do mestre: ponto de foco puxa a camera de todo mundo para
// onde ele clicar; foco na fala segue quem fala no Discord. So o
// mestre de verdade ve os botoes, e o servidor confere de novo.
const isRealDm = computed(() => gameState.reactive.isDm && !gameState.reactive.isFakePlayer);

function toggleFocusPicking(): void {
    if (focusState.picking) focusSystem.cancelPicking();
    else focusSystem.startPicking();
}

async function toggleSpeakerFocus(): Promise<void> {
    try {
        const result = await focusSystem.toggleSpeakerFocus();
        if (!result.ok) {
            toast.error(t("game.ui.shell.focus_speaker_error"), { position: POSITION.TOP_RIGHT });
        }
    } catch (error) {
        console.error("Não foi possível mudar o foco em quem fala.", error);
        toast.error(t("game.ui.shell.focus_speaker_error"), { position: POSITION.TOP_RIGHT });
    }
}

// Handout: mestre escolhe uma imagem dos proprios recursos e ela abre
// em tela cheia para quem esta na cena. Sem persistencia.
async function showHandout(): Promise<void> {
    const entryId = await pickAsset();
    if (entryId === null) return;
    try {
        const result = (await socket.emitWithAck("Handout.Show", { entryId })) as {
            ok?: boolean;
        };
        if (!result?.ok) {
            toast.error(t("game.ui.shell.handout_error"), { position: POSITION.TOP_RIGHT });
        }
    } catch (error) {
        console.error("Não foi possível mostrar a imagem para a sala.", error);
        toast.error(t("game.ui.shell.handout_error"), { position: POSITION.TOP_RIGHT });
    }
}
</script>

<template>
    <div id="shell-dock-wrap">
        <section
            v-if="shellState.drawer !== null && shellState.drawer !== 'inspector'"
            class="shell-surface shell-drawer"
            :class="{ 'is-wide': shellState.drawer === 'sheet' }"
            :aria-label="drawerTitle"
        >
            <header class="shell-drawer-header">
                <h2>{{ drawerTitle }}</h2>
                <button
                    type="button"
                    class="shell-close-button"
                    :aria-label="t('common.close')"
                    :title="t('common.close')"
                    @click="closeDrawer"
                >
                    <font-awesome-icon icon="xmark" />
                </button>
            </header>
            <div class="shell-drawer-body">
                <Floors v-if="shellState.drawer === 'assets'" />
                <div v-else-if="shellState.drawer === 'dice'" class="dice-drawer">
                    <DiceTool />
                    <div class="drawer-section-label">{{ t("game.ui.shell.equipped_dice") }}</div>
                    <EquippedDicePanel embedded />
                </div>
                <div v-else-if="shellState.drawer === 'sheet'" class="sheet-drawer">
                    <CharacterSheetPanel />
                </div>
                <div v-else-if="shellState.drawer === 'settings'" class="settings-drawer">
                    <button type="button" class="settings-row" @click="openClientSettings">
                        <font-awesome-icon icon="sliders" />
                        <span>{{ t("game.ui.shell.client_settings") }}</span>
                    </button>
                    <button
                        v-if="gameState.isDmOrFake.value"
                        type="button"
                        class="settings-row"
                        @click="openDmSettings"
                    >
                        <font-awesome-icon icon="cogs" />
                        <span>{{ t("game.ui.shell.dm_settings") }}</span>
                    </button>
                    <div class="drawer-section-label">{{ t("game.ui.shell.characters") }}</div>
                    <Characters />
                    <template v-if="gameState.isDmOrFake.value">
                        <div class="drawer-section-label">{{ t("game.ui.shell.players") }}</div>
                        <div v-if="otherClientInfo.length === 0" class="settings-empty shell-empty">
                            {{ t("game.ui.shell.no_players") }}
                        </div>
                        <button
                            v-for="info of otherClientInfo"
                            :key="info.client"
                            type="button"
                            class="settings-row"
                            @click="jumpToClient(info.client)"
                        >
                            <font-awesome-icon icon="user" />
                            <span>{{ info.player.name }}</span>
                        </button>
                    </template>
                    <button type="button" class="settings-row settings-exit" @click="exit">
                        <font-awesome-icon icon="sign-out-alt" />
                        <span>{{ t("game.ui.shell.exit") }}</span>
                    </button>
                </div>
            </div>
        </section>

        <nav id="shell-dock" class="shell-surface" :aria-label="t('game.ui.shell.dock', {}, { default: 'Atalhos' })">
            <button
                v-if="showAssets"
                type="button"
                class="dock-button"
                :class="{ 'is-active': isDrawer('assets') }"
                :aria-label="t('game.ui.shell.assets')"
                :aria-pressed="isDrawer('assets')"
                @click="toggleDrawer('assets')"
            >
                <font-awesome-icon icon="images" />
                <span>{{ t("game.ui.shell.assets") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.assets") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': isDrawer('dice') }"
                :aria-label="t('game.ui.shell.dice')"
                :aria-pressed="isDrawer('dice')"
                @click="toggleDrawer('dice')"
            >
                <font-awesome-icon icon="dice-d20" />
                <span>{{ t("game.ui.shell.dice") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.dice") }}</span>
            </button>
            <button
                v-if="roomState.reactive.enableChat"
                type="button"
                class="dock-button"
                :class="{ 'is-active': shellState.chatOpen }"
                :aria-label="
                    unread > 0
                        ? `${t('game.ui.chat.title')}, ${t('game.ui.shell.unread_messages', { count: unread })}`
                        : t('game.ui.chat.title')
                "
                :aria-pressed="shellState.chatOpen"
                @click="toggleChat"
            >
                <font-awesome-icon icon="comment-dots" />
                <span>{{ t("game.ui.chat.title") }}</span>
                <span v-if="unread > 0" class="dock-badge">{{ unread > 99 ? "99+" : unread }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.chat.title") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': initiativeState.reactive.showInitiative }"
                :aria-label="t('common.initiative')"
                :aria-pressed="initiativeState.reactive.showInitiative"
                @click="toggleInitiative"
            >
                <font-awesome-icon icon="list-ol" />
                <span>{{ t("common.initiative") }}</span>
                <span v-if="initiativeState.reactive.isActive" class="dock-dot" aria-hidden="true"></span>
                <span class="shell-tip tip-above">{{ t("common.initiative") }}</span>
            </button>
            <button
                v-if="gameState.reactive.isDm"
                type="button"
                class="dock-button"
                :aria-label="t('game.ui.shell.handout')"
                @click="showHandout"
            >
                <font-awesome-icon icon="images" />
                <span>{{ t("game.ui.shell.handout") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.handout") }}</span>
            </button>
            <button
                v-if="isRealDm"
                type="button"
                class="dock-button"
                :class="{ 'is-active': focusState.picking }"
                :aria-label="t('game.ui.shell.focus_point')"
                :aria-pressed="focusState.picking"
                @click="toggleFocusPicking"
            >
                <font-awesome-icon icon="arrows-to-circle" />
                <span>{{ t("game.ui.shell.focus_point") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.focus_point_hint") }}</span>
            </button>
            <button
                v-if="isRealDm"
                type="button"
                class="dock-button"
                :class="{ 'is-active': focusState.speakerFocusEnabled }"
                :aria-label="t('game.ui.shell.focus_speaker')"
                :aria-pressed="focusState.speakerFocusEnabled"
                @click="toggleSpeakerFocus"
            >
                <font-awesome-icon icon="microphone" />
                <span>{{ t("game.ui.shell.focus_speaker") }}</span>
                <span v-if="focusState.speakerFocusEnabled" class="dock-dot" aria-hidden="true"></span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.focus_speaker_on") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': isDrawer('sheet') }"
                :aria-label="t('game.ui.shell.sheet')"
                :aria-pressed="isDrawer('sheet')"
                @click="toggleDrawer('sheet')"
            >
                <font-awesome-icon icon="id-card" />
                <span>{{ t("game.ui.shell.sheet") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.sheet") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': noteState.reactive.managerOpen }"
                :aria-label="t('game.ui.shell.notes')"
                :aria-pressed="noteState.reactive.managerOpen"
                @click="toggleNoteManager"
            >
                <font-awesome-icon icon="note-sticky" />
                <span>{{ t("game.ui.shell.notes") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.notes") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': compendiumState.reactive.open }"
                :aria-label="t('game.ui.shell.compendium')"
                :aria-pressed="compendiumState.reactive.open"
                @click="compendiumSystem.toggle"
            >
                <font-awesome-icon icon="book" />
                <span>{{ t("game.ui.shell.compendium") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.compendium") }}</span>
            </button>
            <button
                type="button"
                class="dock-button"
                :class="{ 'is-active': isDrawer('settings') || uiState.reactive.showClientSettings }"
                :aria-label="t('game.ui.shell.settings')"
                :aria-pressed="isDrawer('settings')"
                @click="toggleDrawer('settings')"
            >
                <font-awesome-icon icon="cog" />
                <span>{{ t("game.ui.shell.settings") }}</span>
                <span class="shell-tip tip-above">{{ t("game.ui.shell.settings") }}</span>
            </button>
        </nav>
    </div>
</template>

<style scoped lang="scss">
#shell-dock-wrap {
    pointer-events: none;
}

#shell-dock {
    position: fixed;
    bottom: 0.75rem;
    left: 50%;
    z-index: 47;
    display: flex;
    max-width: calc(100vw - 1.5rem);
    gap: 0.25rem;
    overflow-x: auto;
    padding: 0.375rem;
    transform: translateX(-50%);
    scrollbar-width: none;

    &::-webkit-scrollbar {
        display: none;
    }
}

.dock-button {
    position: relative;
    display: flex;
    min-width: 3.6rem;
    height: 3.5rem;
    flex: 0 0 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.18rem;
    padding: 0.3rem 0.45rem;
    border: 1px solid transparent;
    border-radius: 0.7rem;
    background: transparent;
    color: var(--shell-text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 1.12rem;
    transition:
        background-color 140ms ease,
        border-color 140ms ease,
        color 140ms ease;

    > span:not(.shell-tip):not(.dock-badge):not(.dock-dot) {
        max-width: 5.2rem;
        font-size: 0.62rem;
        font-weight: 650;
        line-height: 1.1;
        text-align: center;
        overflow-wrap: anywhere;
    }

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
        box-shadow: 0 0 14px rgba(139, 92, 246, 0.35);
    }
}

.tip-above {
    bottom: calc(100% + 0.55rem);
    left: 50%;
    transform: translate(-50%, 0.2rem);
}

.dock-button:hover .tip-above,
.dock-button:focus-visible .tip-above {
    transform: translate(-50%, 0);
}

.dock-badge {
    position: absolute;
    top: 0.25rem;
    right: 0.35rem;
    min-width: 1.15rem;
    padding: 0.08rem 0.3rem;
    border-radius: 999px;
    background: #dc2626;
    color: #fff;
    font-size: 0.62rem;
    font-weight: 800;
    line-height: 1.2;
    text-align: center;
}

.dock-dot {
    position: absolute;
    top: 0.45rem;
    right: 0.55rem;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: #4ade80;
    box-shadow: 0 0 8px rgba(74, 222, 128, 0.8);
}

.dice-drawer,
.settings-drawer {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
}

.drawer-section-label {
    color: var(--shell-text-dim);
    font-size: 0.72rem;
    font-weight: 750;
    letter-spacing: 0.06em;
    text-transform: uppercase;
}

.sheet-drawer :deep(.character-sheet-workspace) {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
}

.settings-row {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.65rem;
    padding: 0.55rem 0.75rem;
    border: 1px solid var(--shell-border-soft);
    border-radius: 0.65rem;
    background: var(--shell-bg-soft);
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-size: 0.88rem;
    font-weight: 650;
    text-align: left;

    &:hover,
    &:focus-visible {
        border-color: var(--shell-border);
        background: var(--shell-accent-soft);
        color: #fff;
        outline: none;
    }
}

.settings-exit {
    margin-top: 0.4rem;
    color: #fca5a5;

    &:hover,
    &:focus-visible {
        border-color: rgba(248, 113, 113, 0.5);
        background: rgba(177, 52, 72, 0.22);
    }
}

.settings-empty {
    color: var(--shell-text-dim);
    font-size: 0.85rem;
}

@media (max-width: 700px) {
    #shell-dock {
        right: 0;
        bottom: 0;
        left: 0;
        max-width: none;
        justify-content: space-between;
        padding: 0.3rem 0.35rem calc(0.3rem + env(safe-area-inset-bottom));
        border-right: 0;
        border-bottom: 0;
        border-left: 0;
        border-radius: 0.9rem 0.9rem 0 0;
        transform: none;
    }

    .dock-button {
        min-width: 2.75rem;
        height: auto;
        min-height: 3.5rem;
        flex: 1 1 0;
        padding: 0.3rem 0.1rem;
        font-size: 1.05rem;

        > span:not(.shell-tip):not(.dock-badge):not(.dock-dot) {
            max-width: 100%;
            font-size: 0.66rem;
            font-weight: 700;
            line-height: 1.15;
        }
    }

    .tip-above {
        display: none;
    }
}
</style>
