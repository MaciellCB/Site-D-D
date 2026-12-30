/** Eventos do foco do mestre. Efemeros: nada gravado, token nao anda. */

export interface SpeakerFocusSetEvent {
    enabled: boolean;
}

export interface FocusPointSetEvent {
    /** Ponto em coordenadas do mapa, na cena do mestre. */
    x: number;
    y: number;
    /** Nome do andar onde o ponto vale, ou null. */
    floor: string | null;
    /** Cena (location) do mestre, para nao focar cena errada. */
    locationId: number;
    ttlMs?: number;
}

export type FocusAck = { ok: true; enabled?: boolean } | { ok: false; error: string };
