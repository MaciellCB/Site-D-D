import type { Vector } from "../../core/geometry";
import type { LocalId } from "../../core/id";
import type { DoorOptions } from "../systems/logic/door/models";
import type { TeleportOptions } from "../systems/logic/tp/models";
import type { NoteId } from "../systems/notes/types";

export interface ShapeOptions {
    preFogShape: boolean;
    skipDraw: boolean;
    borderOperation: GlobalCompositeOperation;

    // legacy svg stuff
    svgHeight: number;
    svgPaths: string[];
    svgWidth: number;
    // new svg stuff
    svgAsset: string;

    UiHelper: boolean;

    // used to store noteIds for templates
    // only relevant on asset drop and template creation
    templateNoteIds: NoteId[];

    collapsedIds: [LocalId, Vector][];

    // Special shapes created by the light tool
    // These have custom rendering logic that only applies during light tool interaction
    // and generally interact with the ambient light system
    lightShape: boolean;
    ambientBarrier: boolean;

    mirrored: boolean;

    // D&D sheet integration
    dndchanCharacterId?: string;
    dndchanConditions?: string[];
    dndchanExhaustionLevel?: number;
    // Galeria privada do personagem: so dono e mestre recebem.
    dndchanGallery?: {
        activeId: string | null;
        images: { id: string; assetId: number; hash: string; name: string; width: number; height: number }[];
    };
    // Configuracao privada das imagens por estado de vida: so dono e
    // mestre recebem, igual a galeria.
    dndchanHealthImages?: {
        enabled: boolean;
        woundedPct: number;
        severePct: number;
        woundedId: string | null;
        severeId: string | null;
        desaturateLow: boolean;
        fallenStyle: "tombado" | "tombado-cinza" | "cinza" | "icone";
        manualHoldBand: string | null;
    };
    // Resultado publico da vida para a sala ver: faixa, reserva visual
    // e estilo do caido, sem a configuracao privada.
    dndchanHealthState?: {
        band: "unknown" | "normal" | "wounded" | "severe" | "down";
        fallback: boolean;
        desaturate: boolean;
        fallenStyle: "tombado" | "tombado-cinza" | "cinza" | "icone";
    };
    dndchanFicha?: {
        vidaAtual?: number;
        vidaTotalCalculada?: number;
        vidaTempAtual?: number;
        classeArmadura?: number | string | null;
        exhaustionLevel?: number;
        inventarioRapido?: string[];
        anotacoes?: string;
        anotacoesTopicos?: { id: string; title: string; text: string }[];
    };
    spellArea?: {
        shape: "square" | "circle" | "cone" | "hex";
        size: number;
        colour: string;
        showPublic: boolean;
        oddHexOrientation: boolean;
    };
    fogZone?: "dense" | "illuminable";
}

export interface ServerShapeOptions extends ShapeOptions {
    // logic
    door: DoorOptions;
    teleport: TeleportOptions;
}
