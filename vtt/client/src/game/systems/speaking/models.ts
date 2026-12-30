import type { GlobalId } from "../../../core/id";

import type { ReactionKind } from "./logic";

/** Evento que o servidor distribui para a sala. So visual, nada gravado. */
export interface SpeakingSetEvent {
    shape: GlobalId;
    speaking: boolean;
    ttlMs?: number;
}

export interface ReactionSetEvent {
    shape: GlobalId;
    kind: ReactionKind;
    ttlMs?: number;
}

/** Ligacao Discord para personagem/token. So o mestre ve e mexe. */
export interface DiscordSpeakingMapping {
    id: number;
    discordUserId: string | null;
    discordUsername: string | null;
    /** Cargo do Discord, quando a ligacao e por cargo. */
    discordRoleId: string | null;
    discordRoleName: string | null;
    discordRoleColor: string | null;
    /** Id da ficha no site, quando o alvo e o personagem. */
    characterId: string | null;
    /** Uuid do token, quando o alvo e um token especifico. */
    shape: GlobalId | null;
    /** Nome atual do alvo, para a lista do mestre. */
    targetName: string | null;
}

export interface DiscordSpeakingMappingInput {
    discordUserId?: string;
    discordUsername?: string;
    discordRoleId?: string;
    discordRoleName?: string;
    characterId?: string;
    shape?: GlobalId;
}

export interface DiscordSpeakingDm {
    discordUserId: string | null;
    discordUsername: string | null;
    initiativeSuggestion: boolean;
}

export interface DiscordRoleWarning {
    discordUserId: string | null;
    discordUsername: string | null;
    roleIds: string[];
    roleNames: (string | null)[];
    chosenRoleId: string;
}

export interface SpeakingAsState {
    pin: GlobalId | null;
    hold: GlobalId | null;
    initiative: GlobalId | null;
}

export interface DiscordSpeakingTarget {
    name: string | null;
    characterId: string | null;
    shape: GlobalId | null;
}

export type MappingResult =
    | {
          ok: true;
          mappings: DiscordSpeakingMapping[];
          targets: DiscordSpeakingTarget[];
          warnings: DiscordRoleWarning[];
          dm: DiscordSpeakingDm | null;
          speakingAs: SpeakingAsState;
      }
    | { ok: false; error: string };

export type SpeakingAsResult = { ok: true; speakingAs: SpeakingAsState } | { ok: false; error: string };
