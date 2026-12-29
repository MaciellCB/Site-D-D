<script setup lang="ts">
import SanitizedMarkdown from "../../core/components/SanitizedMarkdown.vue";
import { compendiumSystem } from "../systems/compendium";
import { rulePlugins } from "../systems/compendium/markdown";
import { uiState } from "../systems/ui/state";
</script>

<template>
    <div v-show="uiState.reactive.annotationText.length > 0" id="annotation" @click="compendiumSystem.ruleClick">
        <SanitizedMarkdown :source="uiState.reactive.annotationText" :plugins="rulePlugins" />
    </div>
</template>

<style scoped>
#annotation {
    position: fixed;
    top: 4.6rem;
    left: 50%;
    z-index: 48;
    box-sizing: border-box;
    width: max-content;
    max-width: min(36rem, calc(100vw - 2rem));
    max-height: 28vh;
    overflow-y: auto;
    padding: 0.45rem 0.9rem;
    border: 1px solid rgba(139, 92, 246, 0.35);
    border-radius: 0.7rem;
    background: rgba(13, 16, 27, 0.94);
    box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5);
    color: #ece9f7;
    font-size: 0.82rem;
    line-height: 1.45;
    pointer-events: auto;
    transform: translateX(-50%);
    backdrop-filter: blur(12px);
    scrollbar-color: #5b4ca0 transparent;
}

@media (max-width: 700px) {
    #annotation {
        top: 4.1rem;
        max-width: calc(100vw - 1rem);
    }
}
</style>
