import { reactive, watch } from "vue";

import type { GlobalId } from "../../../core/id";
import { getGlobalId, getShape } from "../../id";
import { gameState } from "../game/state";
import { initiativeState } from "../initiative/state";
import { getProperties } from "../properties/state";

import {
    sendListDiscordMappings,
    sendSpeakingAsHold,
    sendSpeakingAsInitiative,
    sendSpeakingAsPin,
} from "./emits";

/**
 * Mestre falando como NPC.
 *
 * Fixar (tecla F ou botao no inspetor) e o modo principal: enquanto
 * fixado, a fala do mestre no Discord pula naquele token. Segurar
 * (tecla V segurada ou botao segurado na tela) e o modo rapido e
 * manda sobre o fixado. Sem nenhum dos dois, a sugestao da iniciativa
 * pode mandar a fala para o NPC da vez, se o mestre deixou ligada.
 * Qualquer um deles manda sobre cargo e mapeamento direto do mestre.
 * So o mestre fixa ou segura; o servidor confere de novo.
 */

export const speakingAsState = reactive({
    pin: null as GlobalId | null,
    pinName: null as string | null,
    hold: null as GlobalId | null,
    holdName: null as string | null,
    initiative: null as GlobalId | null,
    initiativeName: null as string | null,
    initiativeSuggestion: true,
    dmConfigured: false,
});

export async function loadSpeakingAs(): Promise<void> {
    if (!gameState.raw.isDm) return;
    try {
        const result = await sendListDiscordMappings();
        if (!result.ok) return;
        speakingAsState.dmConfigured = result.dm !== null;
        speakingAsState.initiativeSuggestion = result.dm?.initiativeSuggestion ?? true;
        speakingAsState.pin = result.speakingAs.pin;
        speakingAsState.hold = result.speakingAs.hold;
        speakingAsState.initiative = result.speakingAs.initiative;
    } catch {
        // Sem lista, o indicador fica vazio e fixar tenta de novo.
    }
}

export function setSpeakingAsPin(uuid: GlobalId | null, name?: string | null): void {
    speakingAsState.pin = uuid;
    speakingAsState.pinName = name ?? null;
    void sendSpeakingAsPin({ shape: uuid }).catch(() => {});
}

export function toggleSpeakingAsPin(uuid: GlobalId, name?: string | null): void {
    if (speakingAsState.pin === uuid) setSpeakingAsPin(null);
    else setSpeakingAsPin(uuid, name);
}

export function startSpeakingAsHold(uuid: GlobalId, name?: string | null): void {
    if (speakingAsState.hold === uuid) return;
    speakingAsState.hold = uuid;
    speakingAsState.holdName = name ?? null;
    void sendSpeakingAsHold({ shape: uuid }).catch(() => {});
}

export function stopSpeakingAsHold(): void {
    if (speakingAsState.hold === null) return;
    speakingAsState.hold = null;
    speakingAsState.holdName = null;
    void sendSpeakingAsHold({ shape: null }).catch(() => {});
}

export function clearSpeakingAs(): void {
    stopSpeakingAsHold();
    if (speakingAsState.pin !== null) setSpeakingAsPin(null);
    if (speakingAsState.initiative !== null) {
        speakingAsState.initiative = null;
        speakingAsState.initiativeName = null;
        void sendSpeakingAsInitiative({ shape: null }).catch(() => {});
    }
}

/** Token removido ou troca de cena: nada de fantasma fixado. */
export function speakingAsShapeRemoved(uuid: GlobalId): void {
    if (speakingAsState.pin === uuid) setSpeakingAsPin(null);
    if (speakingAsState.hold === uuid) stopSpeakingAsHold();
    if (speakingAsState.initiative === uuid) {
        speakingAsState.initiative = null;
        speakingAsState.initiativeName = null;
        void sendSpeakingAsInitiative({ shape: null }).catch(() => {});
    }
}

function initiativeNpc(): { uuid: GlobalId; name: string | null } | null {
    if (!initiativeState.reactive.isActive) return null;
    const actor = initiativeState.reactive.locationData[initiativeState.reactive.turnCounter];
    if (actor === undefined || actor.localId === undefined) return null;
    const shape = getShape(actor.localId);
    if (shape === undefined) return null;
    // Personagem de jogador tem ficha ligada; NPC do mestre, nao.
    if (shape.options.dndchanCharacterId) return null;
    const uuid = getGlobalId(actor.localId);
    if (uuid === undefined) return null;
    return { uuid, name: getProperties(actor.localId)?.name ?? null };
}

let stopWatchers: (() => void) | undefined;

/** Liga blur, sugestao da iniciativa e carga inicial. So mestre. */
export function setupSpeakingAs(): () => void {
    stopWatchers?.();
    const onBlur = (): void => stopSpeakingAsHold();
    window.addEventListener("blur", onBlur);
    void loadSpeakingAs();

    const stopInitiative = watch(
        () => [
            initiativeState.reactive.isActive,
            initiativeState.reactive.turnCounter,
            initiativeState.reactive.locationData.length,
            speakingAsState.initiativeSuggestion,
            gameState.reactive.isDm,
        ],
        () => {
            if (!gameState.raw.isDm) return;
            const npc = speakingAsState.initiativeSuggestion ? initiativeNpc() : null;
            const uuid = npc?.uuid ?? null;
            if (speakingAsState.initiative === uuid) return;
            speakingAsState.initiative = uuid;
            speakingAsState.initiativeName = npc?.name ?? null;
            void sendSpeakingAsInitiative({ shape: uuid }).catch(() => {});
        },
        { immediate: true },
    );

    stopWatchers = () => {
        window.removeEventListener("blur", onBlur);
        stopInitiative();
        stopSpeakingAsHold();
    };
    return stopWatchers;
}

