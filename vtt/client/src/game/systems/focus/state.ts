import { reactive } from "vue";

/**
 * Estado do foco do mestre nesta tela.
 *
 * - speakerFocusEnabled e estado da sala, decidido pelo mestre e
 *   conferido no servidor. Chega por evento e na entrada na sala.
 * - localPaused e preferencia so deste aparelho (localStorage): o
 *   jogador pausa a camera dele sem desligar o foco para os outros.
 *   Vale para o foco em quem fala e para o ponto do mestre. O anel
 *   do ponto continua aparecendo se o ponto estiver na tela.
 * - picking e o mestre escolhendo o ponto do foco, so nesta tela.
 * - spotlight e o anel do ponto de foco, efemero, em coordenadas do
 *   mapa, com o andar onde ele vale.
 */

export interface FocusSpotlight {
    x: number;
    y: number;
    floor: string | null;
    startedAt: number;
    expiresAt: number;
}

const PAUSED_KEY = "focus.localPaused";

function readPaused(): boolean {
    try {
        return window.localStorage.getItem(PAUSED_KEY) === "1";
    } catch {
        return false;
    }
}

export const focusState = reactive({
    speakerFocusEnabled: false,
    localPaused: readPaused(),
    picking: false,
    spotlight: null as FocusSpotlight | null,
});

export function setFocusLocalPaused(paused: boolean): void {
    focusState.localPaused = paused;
    try {
        window.localStorage.setItem(PAUSED_KEY, paused ? "1" : "0");
    } catch {
        // preferencia nao persistiu, mas vale nesta sessao
    }
}
