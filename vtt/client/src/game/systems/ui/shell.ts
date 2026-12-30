import { reactive, watch } from "vue";

import { activeShapeStore } from "../../../store/activeShape";
import type { DropAssetInfo } from "../../dropAsset";
import { assetGameState } from "../assets/state";
import { chatState } from "../chat/state";
import { compendiumState } from "../compendium/state";
import { equippedDiceState } from "../dice/equipment";
import { diceState } from "../dice/state";
import { floorSystem } from "../floors";
import { floorState } from "../floors/state";
import { gameSystem } from "../game";
import { gameState } from "../game/state";
import { initiativeState } from "../initiative/state";
import { modalState } from "../modals/state";
import { noteState } from "../notes/state";
import { selectedState } from "../selected/state";

import { EscapeOrder, type ShellSurface } from "./escapeOrder";
import { uiState } from "./state";

/**
 * Coordenador de painéis da casca do VTT.
 *
 * Uma superfície principal aberta por vez: painel de ferramenta, drawer da
 * doca, lista de cenas, inspetor (drawer) ou janela de biblioteca (notas,
 * compêndio, recursos e configurações). Chat e iniciativa são exceções
 * fixas e recolhíveis: podem conviver com o restante no desktop. No celular,
 * onde o chat vira folha inferior, abrir outra superfície fecha o chat.
 *
 * As janelas de biblioteca continuam donas do próprio estado (noteState,
 * compendiumState, assetGameState, uiState e activeShapeStore). Este módulo
 * observa esses estados para fechar as demais superfícies quando qualquer
 * código existente abre uma biblioteca, e fecha as outras bibliotecas para
 * nunca empilhar duas.
 */

export type ShellDrawer = "assets" | "dice" | "sheet" | "settings" | "inspector";
export type ShellLibrary = "notes" | "compendium" | "assets" | "settings" | "shape";

interface ShellState {
    drawer: ShellDrawer | null;
    toolPanelOpen: boolean;
    scenesOpen: boolean;
    chatOpen: boolean;
    chatSeen: number;
}

export const shellState = reactive<ShellState>({
    drawer: null,
    toolPanelOpen: false,
    scenesOpen: false,
    chatOpen: false,
    chatSeen: chatState.raw.messages.length,
});

// Ordem de abertura das superfícies, para o Esc fechar a mais recente.
const escapeOrder = new EscapeOrder();

function markOpen(surface: ShellSurface): void {
    escapeOrder.markOpen(surface);
}

function markClosed(surface: ShellSurface): void {
    escapeOrder.markClosed(surface);
}

function isNarrow(): boolean {
    return window.matchMedia("(max-width: 700px)").matches;
}

function closeChatOnNarrow(): void {
    if (isNarrow()) closeChat();
}

export function closeToolPanel(): void {
    shellState.toolPanelOpen = false;
    markClosed("tool");
}

export function openToolPanel(): void {
    closeDrawer();
    closeScenes();
    closeLibraries();
    closeChatOnNarrow();
    shellState.toolPanelOpen = true;
    markOpen("tool");
}

export function toggleToolPanel(): void {
    if (shellState.toolPanelOpen) closeToolPanel();
    else openToolPanel();
}

export function closeScenes(): void {
    shellState.scenesOpen = false;
    markClosed("scenes");
}

export function toggleScenes(): void {
    if (shellState.scenesOpen) {
        closeScenes();
        return;
    }
    closeToolPanel();
    closeDrawer();
    closeLibraries();
    closeChatOnNarrow();
    shellState.scenesOpen = true;
    markOpen("scenes");
}

export function closeDrawer(): void {
    if (shellState.drawer === "dice") equippedDiceState.open = false;
    shellState.drawer = null;
    markClosed("drawer");
}

export function openDrawer(drawer: ShellDrawer): void {
    closeToolPanel();
    closeScenes();
    closeLibraries();
    closeChatOnNarrow();
    if (shellState.drawer === "dice" && drawer !== "dice") equippedDiceState.open = false;
    shellState.drawer = drawer;
    markOpen("drawer");
}

export function toggleDrawer(drawer: ShellDrawer): void {
    if (shellState.drawer === drawer) closeDrawer();
    else openDrawer(drawer);
}

export function closeChat(): void {
    shellState.chatOpen = false;
    markClosed("chat");
}

export function toggleChat(): void {
    if (shellState.chatOpen) {
        closeChat();
        return;
    }
    if (isNarrow()) {
        closeToolPanel();
        closeScenes();
        closeDrawer();
    }
    shellState.chatOpen = true;
    shellState.chatSeen = chatState.raw.messages.length;
    markOpen("chat");
}

export function chatUnread(): number {
    if (shellState.chatOpen) return 0;
    return Math.max(0, chatState.reactive.messages.length - shellState.chatSeen);
}

/** Fecha as janelas de biblioteca, opcionalmente mantendo uma aberta. */
export function closeLibraries(except?: ShellLibrary): void {
    if (except !== "notes" && noteState.raw.managerOpen) {
        noteState.mutableReactive.managerOpen = false;
    }
    if (except !== "compendium" && compendiumState.raw.open) {
        compendiumState.mutableReactive.open = false;
    }
    if (except !== "assets" && assetGameState.raw.managerOpen) {
        assetGameState.mutableReactive.managerOpen = false;
        if (assetGameState.raw.picker !== null) {
            assetGameState.raw.picker(null);
            assetGameState.mutableReactive.picker = null;
        }
    }
    if (except !== "settings") {
        if (uiState.raw.showClientSettings) uiState.mutableReactive.showClientSettings = false;
        if (uiState.raw.showDmSettings) uiState.mutableReactive.showDmSettings = false;
        if (uiState.raw.showFloorSettings) uiState.mutableReactive.showFloorSettings = false;
        if (uiState.raw.openedLocationSettings >= 0) uiState.mutableReactive.openedLocationSettings = -1;
    }
    if (except !== "shape" && activeShapeStore.state.showEditDialog) {
        activeShapeStore.setShowEditDialog(false);
    }
}

export function isLibraryOpen(): boolean {
    return (
        noteState.reactive.managerOpen ||
        compendiumState.reactive.open ||
        assetGameState.reactive.managerOpen ||
        uiState.reactive.showClientSettings ||
        uiState.reactive.showDmSettings ||
        uiState.reactive.showFloorSettings ||
        uiState.reactive.openedLocationSettings >= 0 ||
        activeShapeStore.state.showEditDialog
    );
}

/** Chamado quando uma biblioteca abre, por qualquer caminho do código. */
function libraryOpened(kind: ShellLibrary): void {
    closeToolPanel();
    closeScenes();
    closeDrawer();
    closeChatOnNarrow();
    closeLibraries(kind);
}

/**
 * Clique no canvas fecha a lista de cenas e o drawer, mas nunca a
 * ferramenta em uso: posicionar uma área de magia ou começar um traço
 * não pode fazer a barra ou o painel sumir. A ferramenta fecha pelo
 * botão de fechar, pelo Esc ou trocando de ferramenta.
 *
 * O inspetor é a exceção do drawer: clicar em outro token mantém o
 * inspetor aberto mostrando o novo token, e clicar no vazio desseleciona,
 * o que já fecha o inspetor pelo observador de seleção abaixo.
 */
export function shellCanvasClick(): void {
    closeScenes();
    if (shellState.drawer !== null && shellState.drawer !== "inspector") closeDrawer();
}

/**
 * Esc fecha só a camada mais recente, uma por vez. Retorna false quando
 * há uma janela de biblioteca ou outra janela modal aberta, para o
 * ModalStack fechar a janela do topo, ou quando não há nada para fechar.
 * Quem chama deve parar a propagação quando isto retorna true, para o
 * ModalStack não fechar outra camada no mesmo Esc.
 */
export function shellEscape(): boolean {
    if (isLibraryOpen()) return false;
    // Iniciativa e demais janelas modais fecham primeiro pelo ModalStack.
    if (initiativeState.reactive.showInitiative) return false;
    if (modalState.raw.openModals.size > 0 && diceState.raw.result === undefined) return false;

    const surface = escapeOrder.mostRecent((candidate) => {
        switch (candidate) {
            case "scenes":
                return shellState.scenesOpen;
            case "drawer":
                return shellState.drawer !== null;
            case "tool":
                return shellState.toolPanelOpen;
            case "chat":
                return shellState.chatOpen;
            case "diceResult":
                return diceState.raw.result !== undefined;
        }
    });
    if (surface === undefined) {
        // Resultado de dado sem registro de ordem ainda fecha sozinho.
        if (diceState.raw.result !== undefined) {
            diceState.mutableReactive.result = undefined;
            return true;
        }
        return false;
    }
    // Janela modal aberta por cima da casca tem prioridade sobre ela,
    // menos o resultado de dado, que é camada da própria casca.
    if (surface !== "diceResult" && modalState.raw.openModals.size > 0) return false;

    switch (surface) {
        case "scenes":
            closeScenes();
            break;
        case "drawer":
            closeDrawer();
            break;
        case "tool":
            closeToolPanel();
            break;
        case "chat":
            closeChat();
            break;
        case "diceResult":
            diceState.mutableReactive.result = undefined;
            markClosed("diceResult");
            break;
    }
    return true;
}

/**
 * Alternativa ao arrastar com o mouse, que não existe no toque: coloca o
 * recurso ou personagem no centro da tela reusando o mesmo caminho do
 * soltar no mapa.
 */
export function placeAtScreenCenter(info: DropAssetInfo): void {
    const layers = document.getElementById("layers");
    if (layers === null) return;
    const event = new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(window.innerWidth / 2),
        clientY: Math.round(window.innerHeight / 2),
    });
    Object.defineProperty(event, "dataTransfer", {
        value: {
            getData: () => JSON.stringify(info),
            files: [],
        },
    });
    layers.dispatchEvent(event);
}

// Observadores das bibliotecas: qualquer abertura fecha o restante.
watch(
    () => noteState.reactive.managerOpen,
    (open) => {
        if (open) libraryOpened("notes");
    },
);
watch(
    () => compendiumState.reactive.open,
    (open) => {
        if (open) libraryOpened("compendium");
    },
);
watch(
    () => assetGameState.reactive.managerOpen,
    (open) => {
        if (open) libraryOpened("assets");
    },
);
watch(
    () =>
        uiState.reactive.showClientSettings ||
        uiState.reactive.showDmSettings ||
        uiState.reactive.showFloorSettings ||
        uiState.reactive.openedLocationSettings >= 0,
    (open) => {
        if (open) libraryOpened("settings");
    },
);
watch(
    () => activeShapeStore.state.showEditDialog,
    (open) => {
        if (open) libraryOpened("shape");
    },
);

// Dados equipados abertos pelo menu de contexto vão para o drawer de dados.
watch(
    () => equippedDiceState.open,
    (open) => {
        if (open && shellState.drawer !== "dice") openDrawer("dice");
    },
);

// Inspetor sem seleção única não faz sentido.
watch(
    () => selectedState.reactive.selected.size,
    (size) => {
        if (size !== 1 && shellState.drawer === "inspector") closeDrawer();
    },
);

// Chat aberto marca as mensagens como lidas, inclusive as que chegam.
watch(
    () => chatState.reactive.messages.length,
    (length) => {
        if (shellState.chatOpen) shellState.chatSeen = length;
    },
);

// Resultado de dado entra na ordem do Esc quando aparece.
watch(
    () => diceState.reactive.result,
    (result) => {
        if (result !== undefined) markOpen("diceResult");
        else markClosed("diceResult");
    },
);

// Apresentação é visão de player: mesmo conectado como mestre, a janela
// de apresentação enxerga como jogador, sem token invisível, sem camada
// secreta do mestre e com a névoa de guerra valendo. O modo jogador
// falso já faz exatamente isso na renderização, então basta ligá-lo e
// religar se o servidor reafirmar o papel de mestre nesta janela.
watch(
    () => gameState.reactive.isDm,
    (isDm) => {
        if (uiState.raw.presentationMode && isDm) gameSystem.setFakePlayer(true);
    },
    { immediate: true },
);

// Na apresentação, andar escondido dos players nunca fica na tela: se o
// mestre trocar para um andar secreto na janela principal e esta janela
// acompanhar, ela volta para o primeiro andar visível, sem sincronizar.
watch(
    () => [floorState.reactive.floorIndex, floorState.reactive.floors] as const,
    ([floorIndex, floors]) => {
        if (!uiState.raw.presentationMode) return;
        const current = floors[floorIndex];
        if (current === undefined || current.playerVisible) return;
        const visibleIndex = floors.findIndex((floor) => floor.playerVisible);
        if (visibleIndex >= 0) floorSystem.selectFloor({ position: visibleIndex }, false);
    },
);
