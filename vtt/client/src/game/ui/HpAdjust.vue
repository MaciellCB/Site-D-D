<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";

import type { GlobalId } from "../../core/id";
import { socket } from "../api/socket";

const props = defineProps<{
    shape: GlobalId;
    characterId: string;
    disabled?: boolean;
}>();

const { t } = useI18n();
const amount = ref<number | null>(null);
const busy = ref(false);
const status = ref<"idle" | "updated" | "site-warning" | "error">("idle");

type HpKind = "damage" | "heal" | "temp";

async function adjust(kind: HpKind): Promise<void> {
    const value = amount.value;
    if (props.disabled || busy.value || value === null || !Number.isFinite(value) || value < 0) {
        status.value = "error";
        return;
    }
    busy.value = true;
    status.value = "idle";
    try {
        const result = (await Promise.race([
            socket.emitWithAck("Character.Hp.Adjust", {
                shape: props.shape,
                characterId: props.characterId,
                kind,
                amount: Math.floor(value),
            }),
            new Promise((_, reject) => {
                window.setTimeout(() => reject(new Error("timeout")), 8000);
            }),
        ])) as { ok?: boolean; siteSynced?: boolean };
        if (!result?.ok) {
            status.value = "error";
            return;
        }
        status.value = result.siteSynced ? "updated" : "site-warning";
    } catch (error) {
        console.error("Não foi possível ajustar a vida do token.", error);
        status.value = "error";
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <section class="hp-adjust" :aria-label="t('game.ui.shell.hp_title')">
        <div class="hp-adjust-title">{{ t("game.ui.shell.hp_title") }}</div>
        <div class="hp-adjust-row">
            <input
                v-model.number="amount"
                type="number"
                min="0"
                inputmode="numeric"
                :placeholder="t('game.ui.shell.hp_amount')"
                :aria-label="t('game.ui.shell.hp_amount')"
                :disabled="disabled || busy"
                @keydown.enter.prevent="adjust('damage')"
            />
            <button type="button" class="hp-damage" :disabled="disabled || busy" @click="adjust('damage')">
                {{ t("game.ui.shell.hp_damage") }}
            </button>
            <button type="button" class="hp-heal" :disabled="disabled || busy" @click="adjust('heal')">
                {{ t("game.ui.shell.hp_heal") }}
            </button>
            <button type="button" class="hp-temp" :disabled="disabled || busy" @click="adjust('temp')">
                {{ t("game.ui.shell.hp_temp") }}
            </button>
        </div>
        <div v-if="status !== 'idle'" class="hp-adjust-status" :class="{ 'is-error': status === 'error' }" role="status">
            <template v-if="status === 'updated'">{{ t("game.ui.shell.hp_updated") }}</template>
            <template v-else-if="status === 'site-warning'">{{ t("game.ui.shell.hp_site_warning") }}</template>
            <template v-else>{{ t("game.ui.shell.hp_error") }}</template>
        </div>
    </section>
</template>

<style scoped lang="scss">
.hp-adjust {
    display: flex;
    margin-block: 0.6rem;
    flex-direction: column;
    gap: 0.45rem;
}

.hp-adjust-title {
    color: var(--shell-text-dim, #a7a3c0);
    font-size: 0.72rem;
    font-weight: 750;
    letter-spacing: 0.06em;
    text-transform: uppercase;
}

.hp-adjust-row {
    display: flex;
    gap: 0.4rem;

    input {
        width: 4.5rem;
        min-width: 0;
        padding: 0.5rem 0.55rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.5rem;
        background: #0c0e18;
        color: #ece9f7;
        font: inherit;

        &:focus {
            border-color: #a78bfa;
            outline: 2px solid rgba(139, 92, 246, 0.25);
        }
    }

    button {
        flex: 1;
        padding: 0.5rem 0.4rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.5rem;
        background: rgba(139, 92, 246, 0.14);
        color: #ece9f7;
        cursor: pointer;
        font: inherit;
        font-size: 0.85rem;
        font-weight: 650;

        &:hover:not(:disabled) {
            background: rgba(139, 92, 246, 0.28);
            color: #fff;
        }

        &:disabled {
            cursor: not-allowed;
            opacity: 0.55;
        }
    }

    .hp-damage {
        border-color: rgba(220, 38, 38, 0.45);
        background: rgba(220, 38, 38, 0.16);
    }

    .hp-heal {
        border-color: rgba(74, 222, 128, 0.4);
        background: rgba(74, 222, 128, 0.12);
    }

    .hp-temp {
        border-color: rgba(34, 211, 238, 0.4);
        background: rgba(34, 211, 238, 0.12);
    }
}

.hp-adjust-status {
    color: #a7a3c0;
    font-size: 0.82rem;

    &.is-error {
        color: #fca5a5;
    }
}
</style>
