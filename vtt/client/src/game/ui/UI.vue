<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { POSITION, useToast } from "vue-toastification";

import SliderComponent from "../../core/components/slider/SliderComponent.vue";
import { baseAdjust } from "../../core/http";
import { activeShapeStore } from "../../store/activeShape";
import { coreStore } from "../../store/core";
import { locationStore } from "../../store/location";
import { gameState } from "../systems/game/state";
import { initializeSiteInitiativeSync } from "../systems/initiative/siteSync";
import { closeInitiativeDialog } from "../systems/initiative/ui";
import { positionSystem } from "../systems/position";
import { positionState } from "../systems/position/state";
import { roomState } from "../systems/room/state";
import { locationSettingsState } from "../systems/settings/location/state";
import { uiState } from "../systems/ui/state";

import Annotation from "./Annotation.vue";
import Chat from "./Chat.vue";
import RulePopover from "./compendium/RulePopover.vue";
import DefaultContext from "./contextmenu/DefaultContext.vue";
import ShapeContext from "./contextmenu/ShapeContext.vue";
import { showDefaultContextMenu, showShapeContextMenu } from "./contextmenu/state";
import Floors from "./Floors.vue";
import LocationBar from "./menu/LocationBar.vue";
import MenuBar from "./menu/MenuBar.vue";
import ModalStack from "./ModalStack.vue";
import SelectionInfo from "./SelectionInfo.vue";
import UpdateToast from "./toasts/UpdateToast.vue";
import CreateTokenDialog from "./tokendialog/CreateTokenDialog.vue";
import { tokenDialogVisible } from "./tokendialog/state";
import TokenDirections from "./TokenDirections.vue";
import EquippedDicePanel from "./tools/EquippedDicePanel.vue";
import Tools from "./tools/Tools.vue";

const uiEl = ref<HTMLDivElement | null>(null);

const coreState = coreStore.state;
const { t } = useI18n();
const toast = useToast();
let stopSiteInitiativeSync: (() => void) | undefined;

const visible = reactive({
    locations: false,
    settings: false,
});

const releaseVersion = computed(() => coreState.version.release);
const currentSceneName = computed(
    () =>
        locationStore.activeLocations.value.find(
            (location) => location.id === locationSettingsState.reactive.activeLocation,
        )?.name ?? "Mapa Grid",
);

// Strips the patch part (2026.1.2 -> 2026.1), as only these major releases get a blog post.
// Returns undefined for versions that are not a release (e.g. dev builds).
function getMajorRelease(version: string): string | undefined {
    return /^(\d{4}\.\d+)(\.\d+)?$/.exec(version)?.[1];
}

function notifyNewVersion(): void {
    const release = coreState.version.release;
    if (release === "") return;
    const lastVersion = localStorage.getItem("last-version");
    if (lastVersion === release) return;
    localStorage.setItem("last-version", release);
    // First visit, there is nothing new for this user
    if (lastVersion === null) return;

    const majorRelease = getMajorRelease(release);
    if (majorRelease === undefined || majorRelease === getMajorRelease(lastVersion)) return;

    toast(
        {
            component: UpdateToast,
            props: {
                title: t("game.ui.ui.updated_to_RELEASE", { release: majorRelease }),
                message: t("game.ui.ui.update_msg"),
            },
        },
        {
            position: POSITION.TOP_RIGHT,
            timeout: 15_000,
            icon: false,
            closeOnClick: false,
            toastClassName: "update-toast",
        },
    );
}

onMounted(() => {
    notifyNewVersion();
    stopSiteInitiativeSync = initializeSiteInitiativeSync((message) => toast.error(t(message)));
    // hide all UI elements that were previously open
    activeShapeStore.setShowEditDialog(false);
    closeInitiativeDialog();
    showDefaultContextMenu.value = false;
    showShapeContextMenu.value = false;
    tokenDialogVisible.value = false;
});

onBeforeUnmount(() => stopSiteInitiativeSync?.());

function toggleLocations(): void {
    visible.locations = !visible.locations;
}

function toggleMenu(): void {
    visible.settings = !visible.settings;
    let i = 0;
    const interval = setInterval(() => {
        if (uiEl.value === null) return;
        i += 0.625;
        uiEl.value.style.gridTemplateColumns = `${visible.settings ? i : 12.5 - i}rem repeat(3, 1fr)`;
        if (i >= 12.5) {
            clearInterval(interval);
        }
    }, 20);
}

const zoomDisplay = computed({
    get(): number {
        return positionState.reactive.zoomDisplay;
    },
    set(zoom: number) {
        positionSystem.setZoomDisplay(zoom, { invalidate: true, updateSectors: true, sync: true });
    },
});

function setTempZoomDisplay(value: number): void {
    positionSystem.setZoomDisplay(value, { invalidate: true, updateSectors: true, sync: false });
}
</script>

<template>
    <div v-show="uiState.reactive.showUi" id="ui" ref="uiEl">
        <div id="logo">
            <div id="logo-icons">
                <img :src="baseAdjust('/static/favicon.png')" alt="Mapa Grid" />
            </div>
            <div id="logo-version">
                <strong>{{ currentSceneName }}</strong>
                <span>Mapa Grid<span v-if="releaseVersion"> · {{ releaseVersion }}</span></span>
            </div>
            <div id="logo-actions">
                <button
                    v-if="gameState.reactive.isDm"
                    type="button"
                    :title="t('game.ui.ui.open_loc_menu')"
                    :aria-label="t('game.ui.ui.open_loc_menu')"
                    :aria-expanded="visible.locations"
                    @click="toggleLocations"
                >
                    <font-awesome-icon :icon="['far', 'compass']" />
                </button>
                <button
                    type="button"
                    :title="t('game.ui.ui.open_settings')"
                    :aria-label="t('game.ui.ui.open_settings')"
                    :aria-expanded="visible.settings"
                    @click="toggleMenu"
                >
                    <font-awesome-icon icon="cog" />
                </button>
            </div>
        </div>
        <div v-if="positionState.reactive.outOfBounds" id="oob" @click="positionSystem.returnToBounds">
            {{ t("game.ui.ui.return_to_content") }}
        </div>
        <TokenDirections />
        <!-- Core overlays -->
        <MenuBar />
        <Tools />
        <LocationBar v-if="gameState.reactive.isDm" :active="visible.locations" :menu-active="visible.settings" />
        <div id="floor-and-chat">
            <Chat v-if="roomState.reactive.enableChat" />
            <Floors />
        </div>
        <DefaultContext />
        <ShapeContext />
        <EquippedDicePanel />
        <Annotation />
        <RulePopover />
        <SelectionInfo />
        <!-- When updating zoom boundaries, also update store updateZoom function;
            should probably do this using a store variable-->
        <div id="zoom-control">
            <SliderComponent
                id="zoom"
                v-model="zoomDisplay"
                height="6px"
                width="150px"
                :dot-size="[8, 20]"
                :rail-style="{
                    backgroundColor: 'rgba(255, 255, 255, 0.12)',
                    'box-shadow': '0 1px 3px rgba(0, 0, 0, 0.36)',
                }"
                :dot-style="{
                    'border-radius': '50%',
                    backgroundColor: '#a78bfa',
                    border: '2px solid #1e1b4b',
                    'box-shadow': '0 0 8px rgba(139, 92, 246, 0.8)',
                }"
                :min="0"
                :max="1"
                @change="setTempZoomDisplay"
            />
        </div>
        <!-- Modals that can be rearranged -->
        <ModalStack />
        <!-- Modals that require immediate attention -->
        <CreateTokenDialog />
        <div id="teleport-modals"></div>
        <!-- end of main modals -->
    </div>
</template>

<style scoped lang="scss">
#ui {
    pointer-events: none;
    position: absolute;
    display: grid;
    grid-template-areas:
        "topleft locations locations locations"
        "menu    menutoggle  annotation   zoom     "
        "menu        .           .          .      "
        "menu    floor-chat      .        tools    ";
    grid-template-rows: 0 auto 1fr auto;
    grid-template-columns: 0 repeat(3, 1fr);
    width: 100%;
    height: 100%;

    z-index: 0;
}

#floor-and-chat {
    grid-area: floor-chat;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
}

#logo {
    pointer-events: auto;
    grid-area: topleft;
    display: flex;
    align-items: center;
}

#zoom {
    pointer-events: auto;
    position: relative;
    top: auto;
    right: auto;
    grid-area: auto;
}

#zoom-control {
    pointer-events: auto;
    grid-area: zoom;
}

#oob {
    position: fixed;
    bottom: 50px;
    left: 50%;
    transform: translateX(-50%);
    pointer-events: auto;

    padding: 20px 50px;
    border-radius: 15px;

    &:hover {
        font-weight: bold;
        cursor: pointer;
    }
}

.settingsfade-enter-active,
.settingsfade-leave-active {
    transition: width 500ms;
}
.settingsfade-leave-to,
.settingsfade-enter {
    width: 0;
}
.settingsfade-enter-to,
.settingsfade-leave {
    width: 200px;
}
</style>

<style lang="scss">
@use "./theme.scss";

.slider-checkbox {
    display: block;
    box-sizing: border-box;
    border: none;
    color: inherit;
    background: none;
    font: inherit;
    line-height: inherit;
    text-align: left;
    position: relative;
    outline: none;
    width: 2.6em;
    padding: 0.4em 0 0.4em 0.4em;

    &:hover {
        cursor: pointer;

        &::before {
            box-shadow: 0 0 0.5em #333;
        }

        &::after {
            background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 100 100' xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle cx='50' cy='50' r='50' fill='rgba(0,0,0,.25)'/%3E%3C/svg%3E");
            background-size: 30%;
            background-repeat: no-repeat;
            background-position: center center;
        }
    }

    &::before,
    &::after {
        content: "";
        position: absolute;
        height: 1.1em;
        transition: all 0.25s ease;
        left: 0;
    }

    &::before {
        width: 2.6em;
        border: 0.2em solid #767676;
        top: -0.2em;
        background: #767676;
        border-radius: 1.1em;
    }

    &::after {
        background-color: #fff;
        background-position: center center;
        border-radius: 50%;
        width: 1.1em;
        border: 0.15em solid #767676;
        top: -0.15em;
    }

    &[aria-pressed="true"] {
        &::after {
            left: 1.6em;
            border-color: #36a829;
            color: #36a829;
        }

        &::before {
            background-color: #36a829;
            border-color: #36a829;
        }
    }
}
</style>
