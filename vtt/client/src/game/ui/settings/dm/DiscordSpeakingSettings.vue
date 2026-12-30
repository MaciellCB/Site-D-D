<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";

import type { GlobalId } from "../../../../core/id";
import { getGlobalId } from "../../../id";
import { LayerName } from "../../../models/floor";
import { floorSystem } from "../../../systems/floors";
import { floorState } from "../../../systems/floors/state";
import { getProperties } from "../../../systems/properties/state";
import { speakingAsState } from "../../../systems/speaking/as";
import {
    sendAddDiscordMapping,
    sendListDiscordMappings,
    sendMoveDiscordMapping,
    sendRemoveDiscordMapping,
    sendSetDiscordDm,
} from "../../../systems/speaking/emits";
import type {
    DiscordRoleWarning,
    DiscordSpeakingMapping,
    DiscordSpeakingTarget,
} from "../../../systems/speaking/models";

/**
 * Mapeamento Discord para personagem, so do mestre.
 * A lista vem do servidor e nao e enviada para jogador comum.
 * Alvo personagem (id da ficha) sobrevive a troca de token; alvo token
 * aponta para um uuid especifico.
 */

const { t } = useI18n();

const mappings = ref<DiscordSpeakingMapping[]>([]);
const warnings = ref<DiscordRoleWarning[]>([]);
const serverTargets = ref<DiscordSpeakingTarget[]>([]);
const loading = ref(true);
const errorKey = ref<string | null>(null);

const discordUserId = ref("");
const discordUsername = ref("");
const target = ref("");
const roleId = ref("");
const roleName = ref("");
const roleTarget = ref("");
const dmUserId = ref("");
const dmUsername = ref("");
const dmInitiative = ref(true);

const personMappings = computed(() => mappings.value.filter((m) => m.discordRoleId === null));
const roleMappings = computed(() => mappings.value.filter((m) => m.discordRoleId !== null));

interface TargetOption {
    value: string;
    label: string;
}

// Tokens da cena atual que podem falar: personagem da ficha primeiro,
// depois token solto da camada de tokens.
const targetOptions = computed<TargetOption[]>(() => {
    if (serverTargets.value.length > 0) {
        return serverTargets.value.map((target) => {
            const name = target.name || t("game.ui.settings.dm.DiscordSpeaking.unnamed_token");
            return target.characterId
                ? {
                      value: `character:${target.characterId}`,
                      label: `${name} (${t("game.ui.settings.dm.DiscordSpeaking.target_character")})`,
                  }
                : {
                      value: `shape:${target.shape}`,
                      label: `${name} (${t("game.ui.settings.dm.DiscordSpeaking.target_token")})`,
                  };
        });
    }
    // Reserva local: tokens da cena atual, enquanto o servidor nao responde.
    void floorState.reactive.floorIndex;
    const options: TargetOption[] = [];
    const seenCharacters = new Set<string>();
    for (const floor of floorState.raw.floors) {
        for (const layer of floorSystem.getLayers(floor)) {
            if (layer.name !== LayerName.Tokens && layer.name !== LayerName.Dm) continue;
            for (const shape of layer.getShapes({ onlyInView: false })) {
                const name = getProperties(shape.id)?.name || t("game.ui.settings.dm.DiscordSpeaking.unnamed_token");
                const characterId = shape.options.dndchanCharacterId;
                if (characterId) {
                    if (seenCharacters.has(characterId)) continue;
                    seenCharacters.add(characterId);
                    options.push({
                        value: `character:${characterId}`,
                        label: `${name} (${t("game.ui.settings.dm.DiscordSpeaking.target_character")})`,
                    });
                } else {
                    const uuid = getGlobalId(shape.id);
                    if (uuid === undefined) continue;
                    options.push({
                        value: `shape:${uuid}`,
                        label: `${name} (${t("game.ui.settings.dm.DiscordSpeaking.target_token")})`,
                    });
                }
            }
        }
    }
    return options.sort((a, b) => a.label.localeCompare(b.label));
});

function applyResult(result: {
    ok: boolean;
    mappings?: DiscordSpeakingMapping[];
    targets?: DiscordSpeakingTarget[];
    warnings?: DiscordRoleWarning[];
    dm?: { discordUserId: string | null; discordUsername: string | null; initiativeSuggestion: boolean } | null;
    error?: string;
}): void {
    if (result.ok && result.mappings !== undefined) {
        mappings.value = result.mappings;
        if (result.targets !== undefined) serverTargets.value = result.targets;
        if (result.warnings !== undefined) warnings.value = result.warnings;
        if (result.dm !== undefined && result.dm !== null) {
            dmUserId.value = result.dm.discordUserId ?? "";
            dmUsername.value = result.dm.discordUsername ?? "";
            dmInitiative.value = result.dm.initiativeSuggestion;
            speakingAsState.initiativeSuggestion = result.dm.initiativeSuggestion;
            speakingAsState.dmConfigured = true;
        }
        errorKey.value = null;
    } else {
        errorKey.value = `game.ui.settings.dm.DiscordSpeaking.error_${result.error ?? "unknown"}`;
    }
}

async function reload(): Promise<void> {
    loading.value = true;
    try {
        applyResult(await sendListDiscordMappings());
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    } finally {
        loading.value = false;
    }
}

async function add(): Promise<void> {
    const userId = discordUserId.value.trim();
    const username = discordUsername.value.trim();
    if ((userId === "" && username === "") || target.value === "") {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_invalid_request";
        return;
    }
    const input: Parameters<typeof sendAddDiscordMapping>[0] = {};
    if (userId !== "") input.discordUserId = userId;
    if (username !== "") input.discordUsername = username;
    if (target.value.startsWith("character:")) input.characterId = target.value.slice("character:".length);
    else input.shape = target.value.slice("shape:".length) as GlobalId;
    try {
        const result = await sendAddDiscordMapping(input);
        applyResult(result);
        if (result.ok) {
            discordUserId.value = "";
            discordUsername.value = "";
            target.value = "";
        }
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    }
}

async function remove(id: number): Promise<void> {
    try {
        applyResult(await sendRemoveDiscordMapping({ id }));
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    }
}

async function addRole(): Promise<void> {
    if (roleId.value.trim() === "" || roleTarget.value === "") {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_invalid_request";
        return;
    }
    const input: Parameters<typeof sendAddDiscordMapping>[0] = { discordRoleId: roleId.value.trim() };
    if (roleName.value.trim() !== "") input.discordRoleName = roleName.value.trim();
    if (roleTarget.value.startsWith("character:"))
        input.characterId = roleTarget.value.slice("character:".length);
    else input.shape = roleTarget.value.slice("shape:".length) as GlobalId;
    try {
        const result = await sendAddDiscordMapping(input);
        applyResult(result);
        if (result.ok) {
            roleId.value = "";
            roleName.value = "";
            roleTarget.value = "";
        }
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    }
}

async function moveRole(id: number, direction: "up" | "down"): Promise<void> {
    try {
        applyResult(await sendMoveDiscordMapping({ id, direction }));
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    }
}

async function saveDm(): Promise<void> {
    if (dmUserId.value.trim() === "" && dmUsername.value.trim() === "") {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_invalid_request";
        return;
    }
    try {
        const result = await sendSetDiscordDm({
            discordUserId: dmUserId.value.trim() || null,
            discordUsername: dmUsername.value.trim() || null,
            initiativeSuggestion: dmInitiative.value,
        });
        applyResult(result);
    } catch {
        errorKey.value = "game.ui.settings.dm.DiscordSpeaking.error_unknown";
    }
}

function roleLabel(mapping: DiscordSpeakingMapping): string {
    return mapping.discordRoleName
        ? `${mapping.discordRoleName} (${mapping.discordRoleId})`
        : (mapping.discordRoleId ?? "");
}

function warningLabel(warning: DiscordRoleWarning): string {
    const quem = warning.discordUsername ?? warning.discordUserId ?? "";
    const cargos = warning.roleNames
        .map((nome, i) => nome ?? warning.roleIds[i] ?? "")
        .join(", ");
    const escolhido =
        warning.roleNames[warning.roleIds.indexOf(warning.chosenRoleId)] ?? warning.chosenRoleId;
    return t("game.ui.settings.dm.DiscordSpeaking.warning_conflict", { quem, cargos, escolhido });
}

function discordLabel(mapping: DiscordSpeakingMapping): string {
    if (mapping.discordUsername && mapping.discordUserId)
        return `${mapping.discordUsername} (${mapping.discordUserId})`;
    return mapping.discordUsername ?? mapping.discordUserId ?? "";
}

function targetLabel(mapping: DiscordSpeakingMapping): string {
    if (mapping.targetName) return mapping.targetName;
    if (mapping.characterId)
        return `${t("game.ui.settings.dm.DiscordSpeaking.target_character")} ${mapping.characterId}`;
    return t("game.ui.settings.dm.DiscordSpeaking.target_missing");
}

onMounted(reload);
</script>

<template>
    <div class="panel discord-speaking">
        <div class="spanrow hint">{{ t("game.ui.settings.dm.DiscordSpeaking.hint") }}</div>

        <div class="spanrow header">{{ t("game.ui.settings.dm.DiscordSpeaking.current") }}</div>
        <div v-if="loading" class="spanrow">{{ t("game.ui.settings.dm.DiscordSpeaking.loading") }}</div>
        <div v-else-if="personMappings.length === 0" class="spanrow">
            {{ t("game.ui.settings.dm.DiscordSpeaking.empty") }}
        </div>
        <template v-else>
            <div v-for="mapping of personMappings" :key="mapping.id" class="row mapping-row">
                <span class="mapping-text">
                    <strong>{{ discordLabel(mapping) }}</strong>
                    <span aria-hidden="true"> → </span>
                    {{ targetLabel(mapping) }}
                </span>
                <button type="button" @click="remove(mapping.id)">
                    {{ t("game.ui.settings.dm.DiscordSpeaking.remove") }}
                </button>
            </div>
        </template>

        <div class="spanrow header">{{ t("game.ui.settings.dm.DiscordSpeaking.add_title") }}</div>
        <div class="row">
            <label for="discordUserId">{{ t("game.ui.settings.dm.DiscordSpeaking.discord_id") }}</label>
            <input
                id="discordUserId"
                v-model="discordUserId"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.discord_id_placeholder')"
            />
        </div>
        <div class="row">
            <label for="discordUsername">{{ t("game.ui.settings.dm.DiscordSpeaking.discord_username") }}</label>
            <input
                id="discordUsername"
                v-model="discordUsername"
                type="text"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.discord_username_placeholder')"
            />
        </div>
        <div class="row">
            <label for="discordTarget">{{ t("game.ui.settings.dm.DiscordSpeaking.target") }}</label>
            <select id="discordTarget" v-model="target">
                <option value="">{{ t("game.ui.settings.dm.DiscordSpeaking.target_placeholder") }}</option>
                <option v-for="option of targetOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                </option>
            </select>
        </div>
        <div class="spanrow">
            <button type="button" @click="add">{{ t("game.ui.settings.dm.DiscordSpeaking.add") }}</button>
            <button type="button" @click="reload">{{ t("game.ui.settings.dm.DiscordSpeaking.reload") }}</button>
        </div>

        <div class="spanrow header">{{ t("game.ui.settings.dm.DiscordSpeaking.role_title") }}</div>
        <div class="spanrow hint">{{ t("game.ui.settings.dm.DiscordSpeaking.role_hint") }}</div>
        <div v-if="!loading && roleMappings.length === 0" class="spanrow">
            {{ t("game.ui.settings.dm.DiscordSpeaking.role_empty") }}
        </div>
        <template v-else>
            <div v-for="(mapping, index) of roleMappings" :key="mapping.id" class="row mapping-row">
                <span class="mapping-text">
                    <strong>{{ index + 1 }}. {{ roleLabel(mapping) }}</strong>
                    <span
                        v-if="mapping.discordRoleColor"
                        class="role-color"
                        :style="{ backgroundColor: mapping.discordRoleColor }"
                        aria-hidden="true"
                    ></span>
                    <span aria-hidden="true"> → </span>
                    {{ targetLabel(mapping) }}
                </span>
                <span class="mapping-actions">
                    <button
                        type="button"
                        :disabled="index === 0"
                        :aria-label="t('game.ui.settings.dm.DiscordSpeaking.role_up')"
                        @click="moveRole(mapping.id, 'up')"
                    >
                        ↑
                    </button>
                    <button
                        type="button"
                        :disabled="index === roleMappings.length - 1"
                        :aria-label="t('game.ui.settings.dm.DiscordSpeaking.role_down')"
                        @click="moveRole(mapping.id, 'down')"
                    >
                        ↓
                    </button>
                    <button type="button" @click="remove(mapping.id)">
                        {{ t("game.ui.settings.dm.DiscordSpeaking.remove") }}
                    </button>
                </span>
            </div>
        </template>
        <div v-for="warning of warnings" :key="warning.discordUserId ?? warning.discordUsername ?? ''" class="spanrow warning" role="status">
            {{ warningLabel(warning) }}
        </div>
        <div class="row">
            <label for="discordRoleId">{{ t("game.ui.settings.dm.DiscordSpeaking.role_id") }}</label>
            <input
                id="discordRoleId"
                v-model="roleId"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.discord_id_placeholder')"
            />
        </div>
        <div class="row">
            <label for="discordRoleName">{{ t("game.ui.settings.dm.DiscordSpeaking.role_name") }}</label>
            <input
                id="discordRoleName"
                v-model="roleName"
                type="text"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.role_name_placeholder')"
            />
        </div>
        <div class="row">
            <label for="discordRoleTarget">{{ t("game.ui.settings.dm.DiscordSpeaking.target") }}</label>
            <select id="discordRoleTarget" v-model="roleTarget">
                <option value="">{{ t("game.ui.settings.dm.DiscordSpeaking.target_placeholder") }}</option>
                <option v-for="option of targetOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                </option>
            </select>
        </div>
        <div class="spanrow">
            <button type="button" @click="addRole">{{ t("game.ui.settings.dm.DiscordSpeaking.role_add") }}</button>
        </div>

        <div class="spanrow header">{{ t("game.ui.settings.dm.DiscordSpeaking.dm_title") }}</div>
        <div class="spanrow hint">{{ t("game.ui.settings.dm.DiscordSpeaking.dm_hint") }}</div>
        <div class="row">
            <label for="discordDmId">{{ t("game.ui.settings.dm.DiscordSpeaking.discord_id") }}</label>
            <input
                id="discordDmId"
                v-model="dmUserId"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.discord_id_placeholder')"
            />
        </div>
        <div class="row">
            <label for="discordDmUsername">{{ t("game.ui.settings.dm.DiscordSpeaking.discord_username") }}</label>
            <input
                id="discordDmUsername"
                v-model="dmUsername"
                type="text"
                autocomplete="off"
                :placeholder="t('game.ui.settings.dm.DiscordSpeaking.discord_username_placeholder')"
            />
        </div>
        <div class="spanrow">
            <label>
                <input v-model="dmInitiative" type="checkbox" />
                {{ t("game.ui.settings.dm.DiscordSpeaking.dm_initiative") }}
            </label>
        </div>
        <div class="spanrow">
            <button type="button" @click="saveDm">{{ t("game.ui.settings.dm.DiscordSpeaking.dm_save") }}</button>
        </div>
        <div v-if="errorKey" class="spanrow error" role="alert">{{ t(errorKey) }}</div>
        <div class="spanrow hint">{{ t("game.ui.settings.dm.DiscordSpeaking.test_hint") }}</div>
    </div>
</template>

<style lang="scss" scoped>
.panel.discord-speaking {
    min-width: 22rem;
    max-width: 30rem;
    grid-template-columns: [setting] 1fr [value] auto [end];
}

.hint {
    font-size: 0.85em;
    opacity: 0.8;
}

.error {
    color: var(--shell-danger, #f87171);
}

.warning {
    color: var(--shell-warning, #fbbf24);
    font-size: 0.85em;
}

.role-color {
    display: inline-block;
    width: 0.7rem;
    height: 0.7rem;
    margin-left: 0.35rem;
    border-radius: 50%;
    vertical-align: middle;
}

.mapping-actions {
    display: flex;
    gap: 0.3rem;

    button {
        min-width: 2.75rem;
        min-height: 2.75rem;
    }
}

.mapping-row {
    align-items: center;
}

.mapping-text {
    overflow-wrap: anywhere;
}

input[type="text"],
select {
    min-width: 12rem;
}
</style>
