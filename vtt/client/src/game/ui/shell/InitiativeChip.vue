<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { accessSystem } from "../../systems/access";
import { initiativeState } from "../../systems/initiative/state";
import { openInitiativeDialog } from "../../systems/initiative/ui";
import { propertiesState } from "../../systems/properties/state";

const { t } = useI18n();

const visible = computed(() => initiativeState.reactive.isActive && !initiativeState.reactive.showInitiative);

const currentName = computed(() => {
    const actor = initiativeState.reactive.locationData[initiativeState.reactive.turnCounter];
    if (actor?.localId === undefined) return undefined;
    const props = propertiesState.reactive.data.get(actor.localId);
    if (props === undefined) return undefined;
    if (props.nameVisible || accessSystem.hasAccessToReactive(actor.localId, "edit")) return props.name;
    return undefined;
});
</script>

<template>
    <button
        v-if="visible"
        id="shell-initiative-chip"
        type="button"
        class="shell-surface"
        :aria-label="t('game.ui.shell.open_initiative')"
        :title="t('game.ui.shell.open_initiative')"
        @click="openInitiativeDialog(true)"
    >
        <font-awesome-icon icon="list-ol" />
        <span class="initiative-chip-text">
            <strong>{{ t("game.ui.shell.round") }} {{ initiativeState.reactive.roundCounter }}</strong>
            <small v-if="currentName">{{ t("game.ui.shell.current_turn", { name: currentName }) }}</small>
        </span>
        <font-awesome-icon class="initiative-chip-arrow" icon="chevron-right" />
    </button>
</template>

<style scoped lang="scss">
#shell-initiative-chip {
    position: fixed;
    top: 7.75rem;
    left: 0.75rem;
    z-index: 44;
    display: flex;
    max-width: min(18rem, calc(100vw - 1.5rem));
    min-height: 3rem;
    align-items: center;
    gap: 0.6rem;
    padding: 0.45rem 0.75rem;
    border-color: rgba(196, 181, 253, 0.5);
    background: linear-gradient(130deg, rgba(76, 29, 149, 0.88), rgba(30, 27, 75, 0.92));
    color: #ede9fe;
    cursor: pointer;
    font: inherit;
    text-align: left;

    &:hover,
    &:focus-visible {
        border-color: rgba(221, 214, 254, 0.8);
        outline: none;
    }
}

.initiative-chip-text {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.08rem;

    strong {
        font-size: 0.82rem;
        font-weight: 750;
        white-space: nowrap;
    }

    small {
        overflow: hidden;
        color: #c4b5fd;
        font-size: 0.72rem;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}

.initiative-chip-arrow {
    flex: 0 0 auto;
    color: #c4b5fd;
    font-size: 0.72rem;
}

@media (max-width: 700px) {
    #shell-initiative-chip {
        top: 4.1rem;
        left: 0.5rem;
    }
}
</style>
