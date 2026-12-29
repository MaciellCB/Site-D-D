<script setup lang="ts">
import { diceState } from "../../systems/dice/state";
import { DiceUiState } from "../../systems/dice/types";

import DiceCore from "./dice/DiceCore.vue";
import DiceMacroMenu from "./dice/DiceMacroMenu.vue";
import DiceMacros from "./dice/DiceMacros.vue";
</script>

<template>
    <div id="dice" class="tool-detail">
        <DiceMacroMenu />
        <DiceCore v-show="diceState.reactive.uiState === DiceUiState.Roll" />
        <DiceMacros v-show="diceState.reactive.uiState === DiceUiState.Macro" />
    </div>
</template>

<style scoped lang="scss">
#dice {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.6rem;

    > .container {
        box-sizing: border-box;
        width: 100%;
        overflow: hidden;
        padding: 0.25rem 0;
        border: 0;
        background: transparent;
        color: var(--shell-text);
    }
}
</style>
