<script setup lang="ts">
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";

import { baseAdjust } from "../../../core/http";
import { ToolName } from "../../models/tools";
import { accessState } from "../../systems/access/state";
import { gameState } from "../../systems/game/state";
import { closeToolPanel, openToolPanel, shellState } from "../../systems/ui/shell";
import { activeModeTools, activeTool, dmTools, toolMap } from "../../tools/tools";

import DrawTool from "./DrawTool.vue";
import LightTool from "./LightTool.vue";
import MapTool from "./MapTool.vue";
import SelectTool from "./SelectTool.vue";
import SpellTool from "./SpellTool.vue";
import VisionTool from "./VisionTool.vue";

const { t } = useI18n();

if (activeTool.value === ToolName.Dice) activeTool.value = ToolName.Select;

// Ferramentas com painel lateral de 300px. Magia usa a barra contextual
// fina no topo; selecionar, mover, medir e marcar não têm painel.
const panelTools = new Set<ToolName>([ToolName.Draw, ToolName.Map, ToolName.Light, ToolName.Vision]);
const barTools = new Set<ToolName>([ToolName.Spell]);

const visibleTools = computed(() => {
    const tools = [];
    for (const [toolName] of activeModeTools.value) {
        if (toolName === ToolName.Dice) continue;
        if (dmTools.includes(toolName) && !gameState.reactive.isDm) continue;

        if (toolName === ToolName.Vision) {
            if ((accessState.reactive.ownedTokens.get("vision")?.size ?? 0) === 0) continue;
        }

        const tool = toolMap[toolName];
        tools.push({
            name: toolName,
            translation: tool.toolTranslation,
            alert: tool.alert.value,
        });
    }
    return tools;
});

function getStaticToolImg(img: string): string {
    return baseAdjust(`/static/img/tools/${img}`);
}

const activeToolLabel = computed(() => toolMap[activeTool.value].toolTranslation);
const showPanel = computed(() => shellState.toolPanelOpen && panelTools.has(activeTool.value));
const showBar = computed(() => shellState.toolPanelOpen && barTools.has(activeTool.value));

function selectTool(tool: ToolName): void {
    const hasSurface = panelTools.has(tool) || barTools.has(tool);
    if (activeTool.value === tool) {
        // Clicar na ferramenta ativa fecha o painel, sem trocar de ferramenta.
        if (hasSurface) {
            if (shellState.toolPanelOpen) closeToolPanel();
            else openToolPanel();
        }
        return;
    }
    activeTool.value = tool;
}

// Atalhos de teclado e troca de modo também abrem ou fecham o painel.
watch(activeTool, (tool) => {
    if (panelTools.has(tool) || barTools.has(tool)) openToolPanel();
    else closeToolPanel();
});
</script>

<template>
    <div id="tools">
        <nav
            id="tool-rail"
            class="shell-surface"
            :aria-label="t('game.ui.shell.tool_rail', {}, { default: 'Ferramentas' })"
        >
            <button
                v-for="tool in visibleTools"
                :id="tool.name + '-selector'"
                :key="tool.name"
                type="button"
                class="shell-icon-button tool-button"
                :class="{ 'is-active': activeTool === tool.name, 'tool-alert': tool.alert }"
                :aria-label="tool.translation"
                :aria-pressed="activeTool === tool.name"
                @click="selectTool(tool.name)"
            >
                <img :src="getStaticToolImg(`${tool.name.toLowerCase()}.svg`)" alt="" />
                <span class="shell-tip tip-left">{{ tool.translation }}</span>
            </button>
        </nav>

        <section v-if="showPanel" id="tool-panel" class="shell-surface" :aria-label="activeToolLabel">
            <header class="tool-panel-header">
                <h2>{{ activeToolLabel }}</h2>
                <button
                    type="button"
                    class="shell-close-button"
                    :aria-label="t('game.ui.shell.close_panel')"
                    :title="t('game.ui.shell.close_panel')"
                    @click="closeToolPanel"
                >
                    <font-awesome-icon icon="xmark" />
                </button>
            </header>
            <div class="tool-panel-body">
                <DrawTool v-lazy-show="activeTool === ToolName.Draw" />
                <MapTool v-lazy-show="activeTool === ToolName.Map" />
                <LightTool v-lazy-show="activeTool === ToolName.Light" />
                <VisionTool v-lazy-show="activeTool === ToolName.Vision" />
            </div>
        </section>

        <section v-if="showBar" id="tool-context-bar" class="shell-surface" :aria-label="activeToolLabel">
            <span class="context-bar-label">{{ activeToolLabel }}</span>
            <SpellTool v-lazy-show="activeTool === ToolName.Spell" />
            <button
                type="button"
                class="shell-close-button"
                :aria-label="t('game.ui.shell.close_panel')"
                :title="t('game.ui.shell.close_panel')"
                @click="closeToolPanel"
            >
                <font-awesome-icon icon="xmark" />
            </button>
        </section>

        <SelectTool v-lazy-show="activeTool === ToolName.Select" />
    </div>
</template>

<style scoped lang="scss">
#tools {
    pointer-events: none;
}

#tool-rail {
    position: fixed;
    top: 50%;
    right: 0.75rem;
    z-index: 47;
    display: flex;
    width: 3.5rem;
    max-height: min(82vh, 44rem);
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    overflow-y: auto;
    padding: 0.375rem;
    transform: translateY(-50%);
    scrollbar-width: none;

    &::-webkit-scrollbar {
        display: none;
    }
}

.tool-button {
    width: 2.75rem;
    height: 2.75rem;

    img {
        width: 1.5rem;
        height: 1.5rem;
        filter: brightness(0) invert(0.88);
        pointer-events: none;
    }

    &.tool-alert {
        border-color: rgba(248, 113, 113, 0.6);
        background: rgba(177, 52, 72, 0.3);
    }
}

.tip-left {
    top: 50%;
    right: calc(100% + 0.6rem);
    transform: translate(0.2rem, -50%);
}

.tool-button:hover .tip-left,
.tool-button:focus-visible .tip-left {
    transform: translate(0, -50%);
}

#tool-panel {
    position: fixed;
    top: 50%;
    right: calc(0.75rem + 3.5rem + 0.6rem);
    z-index: 46;
    display: flex;
    width: 18.75rem;
    max-height: min(82vh, 44rem);
    flex-direction: column;
    overflow: hidden;
    transform: translateY(-50%);
}

.tool-panel-header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.45rem 0.45rem 0.45rem 1rem;
    border-bottom: 1px solid var(--shell-border-soft);

    h2 {
        margin: 0;
        overflow: hidden;
        color: #fff;
        font-size: 0.92rem;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
}

.tool-panel-body {
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 0.8rem;
    scrollbar-color: #5b4ca0 transparent;
}

#tool-context-bar {
    position: fixed;
    top: 4.6rem;
    left: 50%;
    z-index: 46;
    display: flex;
    max-width: min(42rem, calc(100vw - 10rem));
    align-items: center;
    gap: 0.6rem;
    overflow-x: auto;
    padding: 0.4rem 0.5rem 0.4rem 0.9rem;
    transform: translateX(-50%);
    scrollbar-width: none;

    &::-webkit-scrollbar {
        display: none;
    }
}

.context-bar-label {
    flex: 0 0 auto;
    color: var(--shell-accent-light);
    font-size: 0.78rem;
    font-weight: 750;
    letter-spacing: 0.04em;
    text-transform: uppercase;
}

@media (max-width: 700px) {
    #tool-rail {
        right: 0.5rem;
        width: 3.25rem;
        max-height: 62vh;
        padding: 0.3rem;
    }

    .tool-button {
        width: 2.75rem;
        height: 2.75rem;
    }

    #tool-panel {
        top: auto;
        right: 4.6rem;
        bottom: calc(var(--shell-dock-height) + 1rem);
        width: min(18.75rem, calc(100vw - 5.4rem));
        max-height: 56vh;
        transform: none;
    }

    #tool-context-bar {
        top: 4.1rem;
        right: 0.5rem;
        left: 0.5rem;
        max-width: none;
        transform: none;
    }

    .context-bar-label {
        display: none;
    }
}
</style>
