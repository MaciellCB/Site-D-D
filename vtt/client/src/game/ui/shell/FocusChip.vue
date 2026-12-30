<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { focusState, setFocusLocalPaused } from "../../systems/focus/state";

/**
 * Aviso do foco do mestre com a pausa so desta tela.
 *
 * Aparece quando o foco em quem fala esta ligado na sala, para o
 * jogador saber por que a camera anda, e durante o anel do ponto do
 * mestre. Pausar vale para os dois focos e so nesta tela: a camera
 * de quem pausou nao anda, mas o anel do ponto aparece se o ponto
 * estiver na tela dele.
 */

const { t } = useI18n();

const visible = computed(() => focusState.speakerFocusEnabled || focusState.spotlight !== null);
const label = computed(() =>
    focusState.localPaused
        ? t("game.ui.shell.focus_paused")
        : focusState.speakerFocusEnabled
          ? t("game.ui.shell.focus_speaker_on")
          : t("game.ui.shell.focus_point_active"),
);

function togglePaused(): void {
    setFocusLocalPaused(!focusState.localPaused);
}
</script>

<template>
    <div v-if="visible" class="focus-chip shell-surface" role="status">
        <font-awesome-icon
            :icon="focusState.speakerFocusEnabled ? 'microphone' : 'arrows-to-circle'"
            aria-hidden="true"
        />
        <span>{{ label }}</span>
        <button type="button" class="focus-chip-button" :aria-pressed="focusState.localPaused" @click="togglePaused">
            {{ focusState.localPaused ? t("game.ui.shell.focus_resume") : t("game.ui.shell.focus_pause") }}
        </button>
    </div>
</template>

<style scoped lang="scss">
.focus-chip {
    position: fixed;
    top: 4.6rem;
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

.focus-chip-button {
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

    &:hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.6);
        color: #fff;
        outline: none;
    }

    &[aria-pressed="true"] {
        border-color: rgba(196, 181, 253, 0.55);
        background: rgba(99, 102, 241, 0.35);
        color: #fff;
    }
}

@media (max-width: 700px) {
    .focus-chip {
        top: auto;
        bottom: calc(5.6rem + env(safe-area-inset-bottom));
    }
}
</style>
