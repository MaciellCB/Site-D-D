<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import type { PanelTab } from "../../../game/systems/ui/types";

import Modal from "./Modal.vue";

const { tabs } = defineProps<{
    visible: boolean;
    tabs: (PanelTab & { props?: object })[];
}>();

const emit = defineEmits<{
    (e: "update:visible", visible: boolean): void;
    (e: "close"): void;
}>();

const selection = defineModel<string | undefined>("selection", { required: true });

const { t } = useI18n();

const activeTab = computed(() => {
    const tab = tabs.find((tab) => tab.id === selection.value);
    if (tab === undefined) return undefined;
    return {
        ...tab,
        props: { ...tab.props, tabSelected: computed(() => tab.id === selection.value) },
    };
});

function setSelection(id: string): void {
    selection.value = id;
}

function hideModal(): void {
    emit("update:visible", false);
    emit("close");
}
</script>

<template>
    <Modal :visible="visible" :colour="'#120e18'" :mask="false">
        <template #header="m">
            <div class="modal-header" draggable="true" @dragstart="m.dragStart" @dragend="m.dragEnd">
                <div><slot name="title"></slot></div>
                <button
                    type="button"
                    class="header-close"
                    :title="t('common.close')"
                    :aria-label="t('common.close')"
                    @click.stop="hideModal"
                >
                    <font-awesome-icon icon="xmark" />
                </button>
            </div>
        </template>
        <div class="modal-body">
            <div id="categories">
                <div
                    v-for="tab of tabs"
                    :key="tab.id"
                    class="category"
                    :class="{ selected: tab.id === selection }"
                    @click="setSelection(tab.id)"
                >
                    {{ tab.label }}
                </div>
            </div>
            <div class="modal-content">
                <template v-if="activeTab">
                    <KeepAlive>
                        <component :is="activeTab.component" v-bind="activeTab.props" @close="hideModal" />
                    </KeepAlive>
                </template>
            </div>
        </div>
    </Modal>
</template>

<style scoped lang="scss">
.modal-header {
    position: relative;
    padding: 0.85rem 3.25rem 0.85rem 1rem;
    border-bottom: 1px solid var(--shell-border-soft, rgba(148, 163, 184, 0.18));
    border-radius: 0.85rem 0.85rem 0 0;
    background: linear-gradient(120deg, rgba(76, 29, 149, 0.85), rgba(30, 27, 75, 0.92));
    color: #fff;
    font-size: 1.05rem;
    font-weight: bold;
    cursor: move;
}

.header-close {
    position: absolute;
    top: 50%;
    right: 0.45rem;
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0.55rem;
    background: transparent;
    color: #ddd6fe;
    cursor: pointer;
    font: inherit;
    transform: translateY(-50%);

    &:hover,
    &:focus-visible {
        border-color: rgba(196, 181, 253, 0.5);
        background: rgba(139, 92, 246, 0.3);
        color: #fff;
        outline: none;
    }
}

.modal-body {
    display: flex;
    flex-direction: row;
    max-width: calc(100vw - 1rem);
    max-height: min(82dvh, 760px);
    overflow: auto;
    background: var(--shell-bg-solid, #10131f);
    color: var(--shell-text, #f2effc);
}

* {
    box-sizing: border-box;
}

#categories {
    width: 10rem;
    flex: 0 0 10rem;
    padding: 0.6rem;
    border-right: 1px solid var(--shell-border-soft, rgba(148, 163, 184, 0.18));
    background: rgba(6, 8, 15, 0.55);
}

.modal-content {
    display: flex;
    min-width: 0;
    flex: 1;
    flex-direction: column;
}

.category {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    margin: 0.2rem 0;
    padding: 0.65rem 0.75rem;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    color: var(--shell-text-dim, #bdb8d6);
    text-align: left;
    transition:
        background-color 150ms ease,
        border-color 150ms ease,
        color 150ms ease;
}

.selected,
.category:hover {
    border-color: rgba(196, 181, 253, 0.5);
    background: var(--shell-accent-soft, rgba(139, 92, 246, 0.22));
    color: #fff;
    cursor: pointer;
    font-weight: 700;
}

:deep() {
    @layer base-modals {
        .panel {
            min-width: min(24rem, calc(100vw - 12rem));
            padding: 1.1rem;
            border: 1px solid var(--shell-border-soft, rgba(148, 163, 184, 0.18));
            border-radius: 0 0 0.85rem 0;
            background: rgba(255, 255, 255, 0.02);
            color: var(--shell-text, #f2effc);
            display: grid;
            grid-template-columns: [setting] minmax(10rem, 1fr) [value] minmax(8rem, 1fr) [end];
            align-content: start;
            min-height: 10em;

            button {
                padding: 0.55rem 0.8rem;
                min-height: 2.75rem;
                border: 1px solid rgba(139, 92, 246, 0.4);
                border-radius: 0.65rem;
                background: rgba(99, 102, 241, 0.16);
                color: var(--shell-text, #f2effc);
                cursor: pointer;
                font: inherit;
                font-weight: 650;
                transition:
                    background-color 150ms ease,
                    border-color 150ms ease;
            }

            button:hover {
                border-color: rgba(196, 181, 253, 0.65);
                background: rgba(139, 92, 246, 0.3);
                color: #fff;
            }

            select,
            input[type="text"],
            input[type="number"],
            textarea {
                min-height: 2.75rem;
                padding: 0.45rem 0.6rem;
                border: 1px solid rgba(139, 92, 246, 0.35);
                border-radius: 0.55rem;
                background: var(--shell-input-bg, #0c0e18);
                color: var(--shell-text, #f2effc);
                font: inherit;
            }

            select:focus,
            input[type="text"]:focus,
            input[type="number"]:focus,
            textarea:focus {
                border-color: var(--shell-accent-light, #c4b5fd);
                outline: 2px solid rgba(139, 92, 246, 0.35);
            }

            input[type="checkbox"],
            input[type="radio"] {
                accent-color: var(--shell-accent, #8b5cf6);
            }

            input[type="number"],
            input[type="text"] {
                width: 100%;
            }
        }

        .row {
            display: contents;

            &:first-of-type > * {
                margin-top: 0.5em;
            }

            &:last-of-type > * {
                margin-bottom: 0.5em;
            }

            &:hover > * {
                cursor: pointer;
                text-shadow: 0px 0px 1px black;
            }
        }

        .row > *,
        .panel > *:not(.row) {
            display: flex;
            /* justify-content: center; */
            align-items: center;
            margin: 0.4em 0;
        }

        .smallrow > * {
            padding: 0.2em;
        }

        .header {
            line-height: 1.3;
            margin: 1.1rem 0 0.6rem;
            color: #fff;
            font-size: 0.85rem;
            font-weight: 750;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            overflow: hidden;
            padding: 0.5em;

            &:after {
                position: relative;
                width: 100%;
                border-bottom: 1px solid var(--shell-border-soft, rgba(148, 163, 184, 0.18));
                content: "";
                margin-right: -100%;
                margin-left: 10px;
                display: inline-block;
            }
        }

        .danger {
            color: var(--shell-danger, #f87171);

            &:hover {
                color: #fca5a5;
                cursor: pointer;
            }
        }

        .spanrow {
            grid-column: 1 / end;
            justify-self: normal;
            font-weight: bold;
        }

        input[type="checkbox"] {
            width: 1.25rem;
            height: 1.25rem;
            margin: 0;
            white-space: nowrap;
            display: inline-block;
        }

        @media (max-width: 700px) {
            .panel {
                min-width: 0;
                grid-template-columns: [setting] minmax(0, 1fr) [value] minmax(0, 1fr) [end];
                padding: 0.85rem;
            }
        }

        .color-picker {
            margin: 0.5em 0 !important;
        }
    }
}

@media (max-width: 700px) {
    .modal-body {
        flex-direction: column;
        max-height: 88dvh;
    }

    #categories {
        display: flex;
        width: auto;
        flex: 0 0 auto;
        gap: 0.35rem;
        overflow-x: auto;
        padding: 0.5rem;
        border-right: 0;
        border-bottom: 1px solid rgba(148, 163, 184, 0.18);
        scrollbar-width: none;

        &::-webkit-scrollbar {
            display: none;
        }
    }

    .category {
        flex: 0 0 auto;
        margin: 0;
        white-space: nowrap;
    }
}
</style>
