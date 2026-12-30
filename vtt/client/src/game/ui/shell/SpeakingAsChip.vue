<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { gameState } from "../../systems/game/state";
import { setSpeakingAsPin, speakingAsState } from "../../systems/speaking/as";

/**
 * Indicador do mestre falando como NPC: quem esta fixado, segurado
 * ou sugerido pela iniciativa, com botao para soltar o fixado.
 * So o mestre ve.
 */

const { t } = useI18n();

const mode = computed(() => {
    if (!gameState.reactive.isDm) return null;
    if (speakingAsState.hold !== null) return "hold";
    if (speakingAsState.pin !== null) return "pin";
    if (speakingAsState.initiative !== null && speakingAsState.initiativeSuggestion) return "initiative";
    return null;
});

const label = computed(() => {
    if (mode.value === "hold")
        return t("game.ui.shell.speaking_as_hold", { name: speakingAsState.holdName ?? "" });
    if (mode.value === "pin") return t("game.ui.shell.speaking_as_pin", { name: speakingAsState.pinName ?? "" });
    if (mode.value === "initiative")
        return t("game.ui.shell.speaking_as_initiative", { name: speakingAsState.initiativeName ?? "" });
    return "";
});
</script>

<template>
    <div v-if="mode !== null" class="speaking-as-chip shell-surface" role="status">
        <font-awesome-icon icon="microphone" aria-hidden="true" />
        <span>{{ label }}</span>
        <button
            v-if="speakingAsState.pin !== null"
            type="button"
            class="speaking-as-button"
            @click="setSpeakingAsPin(null)"
        >
            {{ t("game.ui.shell.speaking_as_release") }}
        </button>
    </div>
</template>

<style scoped lang="scss">
.speaking-as-chip {
    position: fixed;
    top: 7.4rem;
    left: 50%;
    z-index: 47;
    display: flex;
    max-width: calc(100vw - 1.5rem);
    align-items: center;
    gap: 0.55rem;
    padding: 0.45rem 0.55rem 0.45rem 0.8rem;
    color: var(--shell-text);
    font-size: 0.82rem;
    font-weight: 650;
    transform: translateX(-50%);
    pointer-events: auto;

    > span {
        overflow-wrap: anywhere;
    }
}

.speaking-as-button {
    min-height: 2.75rem;
    flex: 0 0 auto;
    padding: 0.4rem 0.7rem;
    border: 1px solid var(--shell-border);
    border-radius: 0.6rem;
    background: var(--shell-bg-soft);
    color: var(--shell-text);
    cursor: pointer;
    font: inherit;
    font-size: 0.8rem;
    font-weight: 650;
}

@media (max-width: 700px) {
    .speaking-as-chip {
        top: auto;
        bottom: calc(9rem + env(safe-area-inset-bottom));
    }
}
</style>
