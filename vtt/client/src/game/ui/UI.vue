<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { POSITION, useToast } from "vue-toastification";

import { activeShapeStore } from "../../store/activeShape";
import { coreStore } from "../../store/core";
import { focusState } from "../systems/focus/state";
import { initializeSiteInitiativeSync } from "../systems/initiative/siteSync";
import { closeInitiativeDialog } from "../systems/initiative/ui";
import { positionSystem } from "../systems/position";
import { positionState } from "../systems/position/state";
import { roomState } from "../systems/room/state";
import { setupSpeakingAs } from "../systems/speaking/as";
import {
    closeChat,
    closeDrawer,
    closeScenes,
    closeToolPanel,
    shellCanvasClick,
    shellEscape,
} from "../systems/ui/shell";
import { uiState } from "../systems/ui/state";

import Annotation from "./Annotation.vue";
import { installCharacterImageShortcuts } from "./characterImageShortcuts";
import Chat from "./Chat.vue";
import RulePopover from "./compendium/RulePopover.vue";
import DefaultContext from "./contextmenu/DefaultContext.vue";
import ShapeContext from "./contextmenu/ShapeContext.vue";
import { showDefaultContextMenu, showShapeContextMenu } from "./contextmenu/state";
import ModalStack from "./ModalStack.vue";
import ReactionWheel from "./ReactionWheel.vue";
import SelectionInfo from "./SelectionInfo.vue";
import Dock from "./shell/Dock.vue";
import FloorChip from "./shell/FloorChip.vue";
import FocusChip from "./shell/FocusChip.vue";
import FocusOverlay from "./shell/FocusOverlay.vue";
import HandoutOverlay from "./shell/HandoutOverlay.vue";
import InitiativeChip from "./shell/InitiativeChip.vue";
import SpeakingAsChip from "./shell/SpeakingAsChip.vue";
import TopBar from "./shell/TopBar.vue";
import ZoomChip from "./shell/ZoomChip.vue";
import UpdateToast from "./toasts/UpdateToast.vue";
import CreateTokenDialog from "./tokendialog/CreateTokenDialog.vue";
import { tokenDialogVisible } from "./tokendialog/state";
import TokenDirections from "./TokenDirections.vue";
import Tools from "./tools/Tools.vue";

const coreState = coreStore.state;
const { t } = useI18n();
const toast = useToast();
let stopSiteInitiativeSync: (() => void) | undefined;
let stopCharacterImageShortcuts: (() => void) | undefined;
let stopSpeakingAs: (() => void) | undefined;

// Strips the patch part (2026.1.2 -> 2026.1), as only these major releases get a blog post.
// Returns undefined for versions that are not a release (e.g. dev builds).
function getMajorRelease(version: string): string | undefined {
    return /^(\d{4}\.\d+)(\.\d+)?$/.exec(version)?.[1];
}

function notifyNewVersion(): void {
    const release = coreState.version.release;
    if (release === "") return;
    const lastVersion = localStorage.getItem("last-version");
    if (lastVersion === release) return;
    localStorage.setItem("last-version", release);
    // First visit, there is nothing new for this user
    if (lastVersion === null) return;

    const majorRelease = getMajorRelease(release);
    if (majorRelease === undefined || majorRelease === getMajorRelease(lastVersion)) return;

    toast(
        {
            component: UpdateToast,
            props: {
                title: t("game.ui.ui.updated_to_RELEASE", { release: majorRelease }),
                message: t("game.ui.ui.update_msg"),
            },
        },
        {
            position: POSITION.TOP_RIGHT,
            timeout: 15_000,
            icon: false,
            closeOnClick: false,
            toastClassName: "update-toast",
        },
    );
}

function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape") return;
    // O handout cuida do próprio Esc e do foco preso.
    if (event.target instanceof Element && event.target.closest(".handout-overlay") !== null) return;
    // Escolhendo o ponto de foco, o Esc cancela so a escolha.
    if (focusState.picking) return;
    // Não rouba o Esc de campos de texto, onde ele costuma cancelar a edição.
    const target = event.target;
    if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
    ) {
        return;
    }
    // Captura antes do ModalStack: um Esc fecha uma camada só.
    if (shellEscape()) {
        event.preventDefault();
        event.stopPropagation();
    }
}

function onPointerDown(event: PointerEvent): void {
    const target = event.target;
    if (target instanceof Element && target.closest("#layers, #babylon") !== null) {
        shellCanvasClick();
    }
}

onMounted(() => {
    notifyNewVersion();
    stopSiteInitiativeSync = initializeSiteInitiativeSync((message) => toast.error(t(message)));
    // hide all UI elements that were previously open
    activeShapeStore.setShowEditDialog(false);
    closeInitiativeDialog();
    showDefaultContextMenu.value = false;
    showShapeContextMenu.value = false;
    tokenDialogVisible.value = false;
    closeToolPanel();
    closeScenes();
    closeDrawer();
    closeChat();
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    // Teclas 1 a 0 trocam a imagem do token selecionado (galeria).
    stopCharacterImageShortcuts = installCharacterImageShortcuts();
    // Mestre falando como NPC: fixar, segurar e sugestao da iniciativa.
    stopSpeakingAs = setupSpeakingAs();
});

onBeforeUnmount(() => {
    stopSiteInitiativeSync?.();
    stopCharacterImageShortcuts?.();
    stopSpeakingAs?.();
    window.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
});
</script>

<template>
    <div v-show="uiState.reactive.showUi" id="ui">
        <TopBar />
        <Tools />
        <Dock />
        <Chat v-if="roomState.reactive.enableChat" />
        <InitiativeChip />
        <FocusChip />
        <SpeakingAsChip />
        <FloorChip />
        <ZoomChip />
        <Annotation />
        <RulePopover />
        <SelectionInfo />
        <TokenDirections />
        <button
            v-if="positionState.reactive.outOfBounds"
            id="oob"
            type="button"
            class="shell-surface"
            @click="positionSystem.returnToBounds"
        >
            {{ t("game.ui.ui.return_to_content") }}
        </button>
        <DefaultContext />
        <ShapeContext />
        <ReactionWheel />
        <!-- Modals that can be rearranged -->
        <ModalStack />
        <!-- Modals that require immediate attention -->
        <CreateTokenDialog />
        <div id="teleport-modals"></div>
        <!-- end of main modals -->
    </div>
    <FocusOverlay />
    <HandoutOverlay />
</template>

<style scoped lang="scss">
#ui {
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
}

#oob {
    position: fixed;
    bottom: calc(var(--shell-dock-height) + 1.5rem);
    left: 50%;
    z-index: 48;
    min-height: 2.75rem;
    padding: 0.6rem 1.4rem;
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-size: 0.88rem;
    font-weight: 650;
    transform: translateX(-50%);

    &:hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.6);
        color: #fff;
        outline: none;
    }
}
</style>

<style lang="scss">
@use "./theme.scss";

.slider-checkbox {
    display: block;
    box-sizing: border-box;
    border: none;
    color: inherit;
    background: none;
    font: inherit;
    line-height: inherit;
    text-align: left;
    position: relative;
    outline: none;
    width: 2.6em;
    padding: 0.4em 0 0.4em 0.4em;

    &:hover {
        cursor: pointer;

        &::before {
            box-shadow: 0 0 0.5em rgba(139, 92, 246, 0.55);
        }

        &::after {
            background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 100 100' xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle cx='50' cy='50' r='50' fill='rgba(0,0,0,.25)'/%3E%3C/svg%3E");
            background-size: 30%;
            background-repeat: no-repeat;
            background-position: center center;
        }
    }

    &::before,
    &::after {
        content: "";
        position: absolute;
        height: 1.1em;
        transition: all 0.25s ease;
        left: 0;
    }

    &::before {
        width: 2.6em;
        border: 0.2em solid #5b5570;
        top: -0.2em;
        background: #5b5570;
        border-radius: 1.1em;
    }

    &::after {
        background-color: #fff;
        background-position: center center;
        border-radius: 50%;
        width: 1.1em;
        border: 0.15em solid #5b5570;
        top: -0.15em;
    }

    &[aria-pressed="true"] {
        &::after {
            left: 1.6em;
            border-color: #8b5cf6;
            color: #8b5cf6;
        }

        &::before {
            background-color: #8b5cf6;
            border-color: #8b5cf6;
        }
    }
}
</style>
