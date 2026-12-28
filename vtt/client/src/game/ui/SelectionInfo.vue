<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type DeepReadonly } from "vue";
import { useI18n } from "vue-i18n";

import RotationSlider from "../../core/components/RotationSlider.vue";
import { g2l } from "../../core/conversions";
import type { GlobalPoint } from "../../core/geometry";
import type { GlobalId } from "../../core/id";
import { SERVER_SYNC } from "../../core/models/types";
import { activeShapeStore } from "../../store/activeShape";
import { socket } from "../api/socket";
import { getGlobalId, getLocalId, getShape } from "../id";
import { getLocalPointFromEvent } from "../input/mouse";
import { ToolName } from "../models/tools";
import {
    getSelectionBounds,
    getSelectionResizeHandleDirection,
    getSelectionResizeHandles,
} from "../shapes/selectionBounds";
import { accessSystem } from "../systems/access";
import { accessState } from "../systems/access/state";
import { auraSystem } from "../systems/auras";
import type { Aura, AuraId } from "../systems/auras/models";
import { noteState } from "../systems/notes/state";
import { type ClientNote, NoteManagerMode } from "../systems/notes/types";
import { editNote, openNoteManager, popoutNote } from "../systems/notes/ui";
import { positionState } from "../systems/position/state";
import { propertiesSystem } from "../systems/properties";
import { propertiesState } from "../systems/properties/state";
import { getSingleSelectedShapeId, selectedState } from "../systems/selected/state";
import { trackerSystem } from "../systems/trackers";
import type { Tracker, TrackerId } from "../systems/trackers/models";
import { uiSystem } from "../systems/ui";
import { SelectFeatures } from "../tools/models/select";
import { activeTool, getFeatures, toolMap } from "../tools/tools";
import { selectTool } from "../tools/variants/select";
import { selectToolState } from "../tools/variants/select/state";

import TrackerInput from "./TrackerInput.vue";

const { t } = useI18n();
const RESIZE_HANDLE_OFFSET = 32;

function clampToViewport(coordinate: number, extent: number): number {
    return Math.max(16, Math.min(coordinate, extent - 16));
}

const selectionShapeId = computed(() =>
    getSingleSelectedShapeId(selectedState.reactive.selected, selectedState.reactive.focus),
);
const shapeProps = computed(() => {
    const shapeId = selectionShapeId.value;
    return shapeId === undefined ? undefined : propertiesState.reactive.data.get(shapeId);
});

const activeTracker = ref<Tracker | Aura | null>(null);
const conditionRevision = ref(0);
const selectionMenu = ref<HTMLElement>();
const selectionMenuPosition = ref({ left: "50%", top: "1rem" });
interface HandlePosition {
    left: string;
    top: string;
}
interface ResizeHandlePosition {
    style: HandlePosition;
    iconStyle: { transform: string } | undefined;
    resizePoint: number;
    scaleCircleRadius: boolean;
    radiusDirection?: GlobalPoint;
}
const selectionHandlePositions = ref<{
    rotation: HandlePosition;
    resize: ResizeHandlePosition[];
}>({
    rotation: { left: "50%", top: "0" },
    resize: [],
});
const viewportRevision = ref(0);

function updateSelectionMenuPosition(): void {
    const shapeId = selectionShapeId.value;
    const shape = shapeId === undefined ? undefined : getShape(shapeId);
    if (!shape) {
        selectionMenuPosition.value = { left: "50%", top: "1rem" };
        return;
    }

    const bounds = getSelectionBounds(shape);
    const topLeft = g2l(bounds.topLeft);
    const bottomRight = g2l(bounds.botRight);
    const mainBounds = document.getElementById("main")?.getBoundingClientRect();
    const offsetX = mainBounds?.left ?? 0;
    const offsetY = mainBounds?.top ?? 0;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const menuBounds = selectionMenu.value?.getBoundingClientRect();
    const width = Math.min(menuBounds?.width || 120, viewportWidth - 16);
    const height = menuBounds?.height || 36;
    const centerX = offsetX + (topLeft.x + bottomRight.x) / 2;
    const minLeft = width / 2 + 8;
    const maxLeft = viewportWidth - width / 2 - 8;
    const left = Math.max(minLeft, Math.min(centerX, maxLeft));

    selectionHandlePositions.value = {
        rotation: {
            left: `${centerX}px`,
            top: `${offsetY + Math.max(16, topLeft.y - 25)}px`,
        },
        resize: getSelectionResizeHandles(shape).map((handle, index) => {
            const point = g2l(handle.point);
            const direction = getSelectionResizeHandleDirection(shape, handle);
            const localDirection = handle.scaleCircleRadius
                ? direction
                : { x: offsetX + point.x < centerX ? -1 : 1, y: 0 };
            return {
                style: {
                    left: `${clampToViewport(offsetX + point.x + RESIZE_HANDLE_OFFSET * localDirection.x, viewportWidth)}px`,
                    top: `${clampToViewport(offsetY + point.y + RESIZE_HANDLE_OFFSET * localDirection.y, viewportHeight)}px`,
                },
                iconStyle: handle.scaleCircleRadius
                    ? { transform: `rotate(${Math.atan2(direction.y, direction.x)}rad)` }
                    : undefined,
                resizePoint: handle.resizePoint,
                scaleCircleRadius: handle.scaleCircleRadius,
                radiusDirection: handle.scaleCircleRadius ? direction : undefined,
            };
        }),
    };

    let top = offsetY + bottomRight.y + 8;
    if (top + height > viewportHeight - 8) top = offsetY + topLeft.y - height - 8;
    top = Math.max(8, Math.min(top, viewportHeight - height - 8));

    selectionMenuPosition.value = { left: `${left}px`, top: `${top}px` };
}

watch(
    [
        () => selectionShapeId.value,
        () => selectToolState.$.selectionPositionRevision,
        () => positionState.reactive.viewRevision,
        () => activeTool.value,
        viewportRevision,
    ],
    updateSelectionMenuPosition,
    { immediate: true, flush: "post" },
);

function refreshViewport(): void {
    viewportRevision.value++;
}

onMounted(() => {
    window.addEventListener("resize", refreshViewport);
    window.addEventListener("scroll", refreshViewport, true);
    refreshViewport();
});

const conditionDefinitions = [
    { id: "blinded", label: "Cego" },
    { id: "charmed", label: "Enfeitiçado" },
    { id: "deafened", label: "Surdo" },
    { id: "frightened", label: "Amedrontado" },
    { id: "grappled", label: "Agarrado" },
    { id: "incapacitated", label: "Incapacitado" },
    { id: "invisible", label: "Invisível" },
    { id: "paralyzed", label: "Paralisado" },
    { id: "petrified", label: "Petrificado" },
    { id: "poisoned", label: "Envenenado" },
    { id: "prone", label: "Caído" },
    { id: "restrained", label: "Impedido" },
    { id: "stunned", label: "Atordoado" },
    { id: "unconscious", label: "Inconsciente" },
    { id: "exhaustion", label: "Exaustão" },
    { id: "concentrating", label: "Concentrando" },
] as const;
const conditionIds: ReadonlySet<string> = new Set(conditionDefinitions.map(({ id }) => id));

const linkedConditions = computed(() => {
    const revision = conditionRevision.value;
    const shapeId = selectedState.reactive.focus;
    if (shapeId === undefined) return null;

    const shape = getShape(shapeId);
    const characterId = shape?.options.dndchanCharacterId;
    if (!shape || typeof characterId !== "string") return null;

    return {
        characterId,
        conditions: Array.isArray(shape.options.dndchanConditions) ? shape.options.dndchanConditions : [],
        revision,
    };
});

function applyConditionUpdate(data: {
    shape: GlobalId;
    characterId: string;
    condition?: string;
    active?: boolean;
    conditions?: string[];
}): void {
    const localId = getLocalId(data.shape, false);
    if (localId === undefined) return;

    const shape = getShape(localId);
    if (!shape || shape.options.dndchanCharacterId !== data.characterId) return;

    if (Array.isArray(data.conditions)) {
        shape.options.dndchanConditions = data.conditions.filter((condition) => conditionIds.has(condition));
    } else if (data.condition && conditionIds.has(data.condition) && typeof data.active === "boolean") {
        const conditions = new Set(shape.options.dndchanConditions ?? []);
        if (data.active) conditions.add(data.condition);
        else conditions.delete(data.condition);
        shape.options.dndchanConditions = [...conditions];
    } else {
        return;
    }

    shape.invalidate(false);
    conditionRevision.value++;
}

socket.on("Character.Condition.Toggle", applyConditionUpdate);
socket.on("Character.Condition.Sync", applyConditionUpdate);
const refreshConditionConnection = (): void => {
    conditionRevision.value++;
};
socket.on("connect", refreshConditionConnection);
socket.on("disconnect", refreshConditionConnection);
onBeforeUnmount(() => {
    window.removeEventListener("pointermove", moveSelectionControl);
    window.removeEventListener("pointerup", endSelectionControlDrag);
    window.removeEventListener("pointercancel", endSelectionControlDrag);
    controlPointerId = undefined;
    window.removeEventListener("resize", refreshViewport);
    window.removeEventListener("scroll", refreshViewport, true);
    socket.off("Character.Condition.Toggle", applyConditionUpdate);
    socket.off("Character.Condition.Sync", applyConditionUpdate);
    socket.off("connect", refreshConditionConnection);
    socket.off("disconnect", refreshConditionConnection);
});

function toggleCondition(condition: string): void {
    const shapeId = selectedState.raw.focus;
    if (!accessState.hasEditAccess.value || shapeId === undefined) return;

    const shape = getShape(shapeId);
    const globalId = getGlobalId(shapeId);
    const characterId = shape?.options.dndchanCharacterId;
    if (!shape || !globalId || typeof characterId !== "string") return;

    const previousConditions = [...(shape.options.dndchanConditions ?? [])];
    const conditions = new Set(previousConditions);
    const active = !conditions.has(condition);
    if (active) conditions.add(condition);
    else conditions.delete(condition);
    shape.options.dndchanConditions = [...conditions];
    shape.invalidate(false);
    conditionRevision.value++;

    socket.emit(
        "Character.Condition.Toggle",
        { shape: globalId, characterId, condition, active },
        (result: { ok?: boolean; siteSynced?: boolean } | undefined) => {
            if (!result?.ok) {
                shape.options.dndchanConditions = previousConditions;
                shape.invalidate(false);
                conditionRevision.value++;
                console.warn("Não foi possível salvar a condição no PlanarAlly.");
            } else if (!result.siteSynced) {
                console.warn("A condição foi salva no grid, mas não sincronizada com a ficha do site.");
            }
        },
    );
}

const trackers = computed(() => trackerSystem.state.trackers.slice(0, -1));

const auras = computed(() => auraSystem.state.auras.slice(0, -1));

const notes = computed(
    () =>
        noteState.reactive.shapeNotes
            .get1(selectedState.reactive.focus!)
            ?.map((note) => noteState.reactive.notes.get(note)!) ?? [],
);

function setLocked(): void {
    const shapeId = selectionShapeId.value;
    if (accessState.hasEditAccess.value && shapeId !== undefined) {
        propertiesSystem.setLocked(shapeId, !shapeProps.value!.isLocked, SERVER_SYNC);
    }
}

function toggleInvisible(): void {
    const shapeId = selectionShapeId.value;
    if (accessState.hasEditAccess.value && shapeId !== undefined) {
        propertiesSystem.setIsInvisible(shapeId, !shapeProps.value!.isInvisible, SERVER_SYNC);
    }
}

function hasSelectFeature(feature: SelectFeatures): boolean {
    const features = getSelectionFeatures();
    return features.enabled?.includes(feature) ?? false;
}

function featureIsEnabled(features: ReturnType<typeof getFeatures>, feature: SelectFeatures): boolean {
    return (
        !(features.disabled?.includes(feature) ?? false) &&
        ((features.enabled?.length ?? 0) === 0 || (features.enabled?.includes(feature) ?? false))
    );
}

function getSelectionFeatures(): ReturnType<typeof getFeatures> {
    const selectFeatures = getFeatures(ToolName.Select);
    const permission = toolMap[activeTool.value].permittedTools.find((tool) => tool.name === ToolName.Select);
    const permittedFeatures = permission?.features;
    const featureValues = Object.values(SelectFeatures).filter(
        (feature): feature is SelectFeatures => typeof feature === "number",
    );

    const enabled = featureValues.filter(
        (feature) =>
            featureIsEnabled(selectFeatures, feature) ||
            (permittedFeatures !== undefined && featureIsEnabled(permittedFeatures, feature)),
    );
    if (canTransformSelection.value && !enabled.includes(SelectFeatures.Resize)) enabled.push(SelectFeatures.Resize);

    return { enabled };
}

const canTransformSelection = computed(() => {
    const shapeId = selectionShapeId.value;
    return (
        shapeId !== undefined &&
        selectedState.reactive.selected.size === 1 &&
        accessSystem.hasAccessTo(shapeId, "movement") &&
        shapeProps.value !== undefined &&
        !shapeProps.value.isLocked
    );
});

const hasSingleSelectedShape = computed(() => {
    const shapeId = selectionShapeId.value;
    return shapeId !== undefined && selectedState.reactive.selected.size === 1 && getShape(shapeId) !== undefined;
});

function canShowSelectionControl(type: "resize" | "rotate"): boolean {
    if (!hasSingleSelectedShape.value) return false;
    if (type === "resize") return selectionHandlePositions.value.resize.length > 0;
    return true;
}

function canUseSelectionControl(type: "resize" | "rotate"): boolean {
    if (!canTransformSelection.value) return false;
    if (type === "resize") return selectionHandlePositions.value.resize.length > 0;
    return hasSelectFeature(SelectFeatures.Rotate);
}

let controlPointerId: number | undefined;

async function beginSelectionControlDrag(
    event: PointerEvent,
    type: "resize" | "rotate",
    handle?: ResizeHandlePosition,
): Promise<void> {
    if (event.button !== 0 || controlPointerId !== undefined || !canUseSelectionControl(type)) return;
    const shapeId = selectionShapeId.value;
    const shape = shapeId === undefined ? undefined : getShape(shapeId);
    if (!shape) return;

    const features = getSelectionFeatures();
    if (type === "rotate") {
        selectTool.createRotationUi(features);
        selectTool.setSelectionRotationHandle(shape.id);
    } else if (handle) {
        selectTool.setSelectionResizeHandle(shape.id, handle.resizePoint, handle.radiusDirection);
    } else {
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    if (target instanceof HTMLElement) target.setPointerCapture(event.pointerId);
    controlPointerId = event.pointerId;
    window.addEventListener("pointermove", moveSelectionControl);
    window.addEventListener("pointerup", endSelectionControlDrag);
    window.addEventListener("pointercancel", endSelectionControlDrag);

    await selectTool.onDown(getLocalPointFromEvent(event), event, features);
}

function moveSelectionControl(event: PointerEvent): void {
    if (controlPointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    void selectTool.onMove(getLocalPointFromEvent(event), event, getSelectionFeatures());
}

async function endSelectionControlDrag(event: PointerEvent): Promise<void> {
    if (controlPointerId !== event.pointerId) return;
    controlPointerId = undefined;
    window.removeEventListener("pointermove", moveSelectionControl);
    window.removeEventListener("pointerup", endSelectionControlDrag);
    window.removeEventListener("pointercancel", endSelectionControlDrag);
    event.preventDefault();
    event.stopPropagation();
    await selectTool.onUp(getLocalPointFromEvent(event), event, getSelectionFeatures());
}

function openEditDialog(): void {
    activeShapeStore.setShowEditDialog(true);
}

function changeValue(tracker: Tracker | Aura): void {
    if (selectedState.raw.focus === undefined || !accessState.hasEditAccess.value) return;

    activeTracker.value = tracker;
}

function setValue(data: { solution: number; relativeMode: boolean }): void {
    const tracker = activeTracker.value;

    const shapeId = selectedState.raw.focus;
    if (shapeId === undefined || tracker === null) return;
    activeTracker.value = null; // close the modal

    const value = data.relativeMode ? tracker.value + data.solution : data.solution;
    if (trackers.value.some((tr) => tr.uuid === tracker.uuid)) {
        trackerSystem.update(shapeId, tracker.uuid as TrackerId, { value }, SERVER_SYNC);
    } else {
        auraSystem.update(shapeId, tracker.uuid as AuraId, { value }, SERVER_SYNC);
        const sh = getShape(shapeId)!;
        sh.invalidate(false);
    }
}

// NOTES

const expandNotes = ref(false);

function openNotes(): void {
    const shapeId = selectedState.raw.focus;
    if (shapeId === undefined) return;

    openNoteManager(NoteManagerMode.List, shapeId);
}

function annotate(note: DeepReadonly<ClientNote>): void {
    uiSystem.setAnnotationText(note.text);
}
</script>

<template>
    <div>
        <TrackerInput :tracker="activeTracker" @submit="setValue" @close="activeTracker = null" />
        <Teleport to="body">
            <div
                v-if="hasSingleSelectedShape && !activeShapeStore.state.showEditDialog"
                class="selection-overlay-layer"
            >
                <div v-if="shapeProps" id="selection-menu" ref="selectionMenu" :style="selectionMenuPosition">
                    <section class="selection-card">
                        <header class="selection-header">
                            <div id="selection-name">
                                {{
                                    shapeProps.name === "Unknown Shape"
                                        ? t("game.ui.selection.SelectionInfo.unknown_shape")
                                        : shapeProps.name
                                }}
                            </div>
                            <div class="selection-actions">
                                <button
                                    id="selection-visibility-button"
                                    type="button"
                                    :title="t('game.ui.selection.edit_dialog.dialog.is_invisible')"
                                    :aria-label="t('game.ui.selection.edit_dialog.dialog.is_invisible')"
                                    :aria-pressed="shapeProps.isInvisible"
                                    :disabled="!accessState.hasEditAccess.value"
                                    @click="toggleInvisible"
                                >
                                    <font-awesome-icon
                                        icon="eye"
                                        :style="{ opacity: shapeProps.isInvisible ? 0.35 : 1 }"
                                    />
                                </button>
                                <button
                                    id="selection-lock-button"
                                    type="button"
                                    :title="t('game.ui.selection.SelectionInfo.lock')"
                                    :aria-label="t('game.ui.selection.SelectionInfo.lock')"
                                    @click="setLocked"
                                >
                                    <font-awesome-icon v-if="shapeProps.isLocked" icon="lock" />
                                    <font-awesome-icon v-else icon="unlock" />
                                </button>
                                <button
                                    id="selection-edit-button"
                                    type="button"
                                    :title="t('game.ui.selection.SelectionInfo.open_shape_props')"
                                    :aria-label="t('game.ui.selection.SelectionInfo.open_shape_props')"
                                    @click="openEditDialog"
                                >
                                    <font-awesome-icon icon="edit" />
                                </button>
                            </div>
                        </header>
                        <div id="selection-values" :class="{ noAccess: !accessState.hasEditAccess.value }">
                            <template v-for="tracker in trackers" :key="tracker.uuid">
                                <div class="selection-value-name">{{ tracker.name }}</div>
                                <button
                                    type="button"
                                    class="selection-tracker-value"
                                    :disabled="!accessState.hasEditAccess.value"
                                    :title="t('game.ui.selection.SelectionInfo.quick_edit_tracker')"
                                    @click="changeValue(tracker)"
                                >
                                    <template v-if="tracker.maxvalue === 0">
                                        {{ tracker.value }}
                                    </template>
                                    <template v-else>{{ tracker.value }} / {{ tracker.maxvalue }}</template>
                                </button>
                            </template>
                            <template v-for="aura in auras" :key="aura.uuid">
                                <div class="selection-value-name">{{ aura.name }}</div>
                                <div class="selection-aura-value">
                                    <button
                                        class="slider-checkbox"
                                        :aria-label="aura.name"
                                        :aria-pressed="aura.active"
                                        @click="
                                            auraSystem.update(
                                                aura.shape,
                                                aura.uuid,
                                                { active: !aura.active },
                                                SERVER_SYNC,
                                            )
                                        "
                                    />
                                    <template v-if="aura.angle < 360">
                                        <RotationSlider
                                            :angle="aura.direction"
                                            :show-number-input="false"
                                            :disabled="!accessState.hasEditAccess.value"
                                            @input="
                                                (direction) =>
                                                    auraSystem.update(aura.shape, aura.uuid, { direction }, SERVER_SYNC)
                                            "
                                            @change="
                                                (direction) =>
                                                    auraSystem.update(aura.shape, aura.uuid, { direction }, SERVER_SYNC)
                                            "
                                        />
                                    </template>
                                </div>
                            </template>
                        </div>
                        <section v-if="linkedConditions" :key="linkedConditions.revision" class="selection-conditions">
                            <div class="selection-conditions-title">Condições da ficha</div>
                            <div class="selection-condition-list">
                                <button
                                    v-for="condition in conditionDefinitions"
                                    :key="condition.id"
                                    type="button"
                                    :class="{ 'is-active': linkedConditions.conditions.includes(condition.id) }"
                                    :aria-pressed="linkedConditions.conditions.includes(condition.id)"
                                    :disabled="!accessState.hasEditAccess.value || !socket.connected"
                                    @click="toggleCondition(condition.id)"
                                >
                                    {{ condition.label }}
                                </button>
                            </div>
                        </section>
                    </section>
                    <section class="info-notes">
                        <button
                            type="button"
                            class="notes-header"
                            :title="
                                notes.length > 0
                                    ? expandNotes
                                        ? t('game.ui.selection.SelectionInfo.collapse_notes')
                                        : t('game.ui.selection.SelectionInfo.expand_notes')
                                    : ''
                            "
                            :aria-expanded="expandNotes"
                            @click="notes.length > 0 && (expandNotes = !expandNotes)"
                        >
                            <font-awesome-icon
                                icon="note-sticky"
                                :title="t('game.ui.selection.SelectionInfo.open_note_manager_title')"
                                @click.stop="openNotes"
                            />
                            <span>{{ notes.length }} {{ t("game.ui.selection.SelectionInfo.notes") }}</span>
                            <span class="notes-spacer"></span>
                            <font-awesome-icon
                                v-if="notes.length > 0"
                                :icon="expandNotes ? 'chevron-up' : 'chevron-down'"
                            />
                        </button>
                        <template v-if="expandNotes">
                            <div v-for="note of notes" :key="note.uuid" class="note-row" @pointerenter="annotate(note)">
                                <div>{{ note.title }}</div>
                                <span class="notes-spacer"></span>
                                <button
                                    type="button"
                                    :title="t('game.ui.notes.NoteDialog.pop_out')"
                                    :aria-label="t('game.ui.notes.NoteDialog.pop_out')"
                                    @click="popoutNote(note.uuid)"
                                >
                                    <font-awesome-icon :icon="['far', 'window-restore']" />
                                </button>
                                <button
                                    type="button"
                                    :title="t('game.ui.notes.NoteDialog.open_in_manager')"
                                    :aria-label="t('game.ui.notes.NoteDialog.open_in_manager')"
                                    @click="editNote(note.uuid)"
                                >
                                    <font-awesome-icon icon="cog" />
                                </button>
                            </div>
                        </template>
                    </section>
                </div>
                <button
                    v-if="canShowSelectionControl('rotate')"
                    type="button"
                    class="selection-rotation-handle"
                    :style="selectionHandlePositions.rotation"
                    :disabled="!canUseSelectionControl('rotate')"
                    title="Girar"
                    aria-label="Girar objeto"
                    @pointerdown="beginSelectionControlDrag($event, 'rotate')"
                >
                    <font-awesome-icon icon="rotate-left" />
                </button>
                <template v-if="canShowSelectionControl('resize')">
                    <button
                        v-for="(handle, index) in selectionHandlePositions.resize"
                        :key="index"
                        type="button"
                        class="selection-resize-handle"
                        :style="handle.style"
                        :disabled="!canUseSelectionControl('resize')"
                        title="Redimensionar"
                        aria-label="Redimensionar objeto"
                        @pointerdown="beginSelectionControlDrag($event, 'resize', handle)"
                    >
                        <font-awesome-icon
                            :icon="
                                handle.scaleCircleRadius ? 'arrow-right' : index === 0 ? 'arrow-left' : 'arrow-right'
                            "
                            :style="handle.iconStyle"
                        />
                    </button>
                </template>
            </div>
        </Teleport>
    </div>
</template>

<style scoped lang="scss">
#selection-menu {
    position: absolute;
    top: 0;
    right: auto;
    bottom: auto;
    left: 0;
    z-index: 8;
    width: max-content;
    max-width: min(13rem, calc(100vw - 1rem));
    pointer-events: auto;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    max-height: none;
    border: 1px solid rgba(148, 163, 184, 0.3);
    border-radius: 999px;
    overflow: visible;
    background: rgba(25, 28, 38, 0.96);
    color: #f4edf8;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
    backdrop-filter: blur(10px);
}

.selection-overlay-layer {
    position: fixed;
    inset: 0;
    z-index: 31;
    pointer-events: none;
}

.selection-conditions,
.info-notes {
    display: none;
}

.selection-card {
    min-width: 0;
    padding: 0.2rem 0.3rem;
}

.selection-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem;
}

#selection-name {
    min-width: 0;
    max-width: 5.5rem;
    color: #fff;
    font-size: 0.72rem;
    font-weight: 700;
    overflow-wrap: anywhere;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
}

.selection-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 0.15rem;

    button {
        display: grid;
        width: 1.75rem;
        height: 1.75rem;
        place-items: center;
        border: 1px solid transparent;
        border-radius: 50%;
        background: transparent;
        color: #d3d8e6;
        cursor: pointer;

        &:hover {
            border-color: rgba(167, 139, 250, 0.45);
            background: rgba(139, 92, 246, 0.2);
            color: #fff;
        }
    }
}

.selection-rotation-handle,
.selection-resize-handle {
    position: absolute;
    z-index: 1;
    transform: translate(-50%, -50%);
    touch-action: none;
}

.selection-rotation-handle {
    display: grid;
    width: 1.8rem;
    height: 1.8rem;
    place-items: center;
    border: 1px solid rgba(226, 232, 240, 0.8);
    border-radius: 50%;
    background: rgba(35, 40, 54, 0.96);
    color: #f1f5f9;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    pointer-events: auto;
    cursor: grab;

    &:active {
        cursor: grabbing;
    }

    &:disabled {
        cursor: not-allowed;
        opacity: 0.55;
    }
}

.selection-resize-handle {
    display: grid;
    width: 1.8rem;
    height: 1.8rem;
    place-items: center;
    border: 1px solid rgba(148, 163, 184, 0.35);
    border-radius: 50%;
    background: rgba(35, 40, 54, 0.96);
    color: #f1f5f9;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
    cursor: grab;
    pointer-events: auto;

    &:hover {
        border-color: rgba(167, 139, 250, 0.65);
        background: rgba(99, 102, 241, 0.85);
    }

    &:active {
        cursor: grabbing;
    }

    &:disabled {
        cursor: not-allowed;
        opacity: 0.55;
    }
}

#selection-values {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.4rem 0.75rem;
    margin-top: 0.7rem;
    padding-top: 0.7rem;
    border-top: 1px solid rgba(192, 132, 212, 0.18);
    color: #cfc2d5;
    font-size: 0.82rem;

    .selection-value-name {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .selection-tracker-value {
        min-width: 3.5rem;
        padding: 0.25rem 0.45rem;
        border: 1px solid rgba(192, 132, 212, 0.25);
        border-radius: 0.4rem;
        background: rgba(255, 255, 255, 0.04);
        color: #f4edf8;
        font: inherit;
        text-align: center;

        &:not(:disabled) {
            cursor: pointer;

            &:hover {
                border-color: #e0aaff;
                background: rgba(156, 39, 176, 0.2);
            }
        }
    }

    .selection-aura-value {
        display: flex;
        align-items: center;
        justify-self: end;
        gap: 0.5rem;
    }

    &.noAccess .selection-tracker-value {
        cursor: not-allowed;
    }
}

#selection-values {
    display: none;
}

.selection-conditions {
    margin-top: 0.75rem;
    padding-top: 0.7rem;
    border-top: 1px solid rgba(192, 132, 212, 0.18);
}

.selection-conditions-title {
    margin-bottom: 0.55rem;
    color: #bda9c5;
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
}

.selection-condition-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;

    button {
        padding: 0.28rem 0.55rem;
        border: 1px solid rgba(192, 132, 212, 0.2);
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.04);
        color: #cfc2d5;
        font: inherit;
        font-size: 0.7rem;
        cursor: pointer;

        &:hover:not(:disabled) {
            border-color: #c084d4;
            color: #fff;
        }

        &.is-active {
            border-color: #c084d4;
            background: rgba(156, 39, 176, 0.24);
            color: #f3d9ff;
        }

        &:disabled {
            cursor: default;
            opacity: 0.58;
        }
    }
}

.info-notes {
    border-top: 1px solid rgba(192, 132, 212, 0.2);
    background: rgba(8, 7, 11, 0.48);
}

.notes-header,
.note-row {
    display: flex;
    width: 100%;
    min-height: 2.4rem;
    align-items: center;
    gap: 0.6rem;
    padding: 0.45rem 0.75rem;
    border: 0;
    background: transparent;
    color: #ded3e4;
    font: inherit;
    font-size: 0.8rem;
    text-align: left;
}

.notes-header {
    cursor: pointer;

    &:hover {
        background: rgba(156, 39, 176, 0.12);
        color: #fff;
    }
}

.note-row {
    border-top: 1px solid rgba(255, 255, 255, 0.05);

    > div:first-child {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    button {
        display: grid;
        width: 1.8rem;
        height: 1.8rem;
        flex: 0 0 auto;
        place-items: center;
        border: 1px solid transparent;
        border-radius: 0.4rem;
        background: transparent;
        color: #c9ad6a;
        cursor: pointer;

        &:hover {
            border-color: var(--dnd-border);
            background: rgba(156, 39, 176, 0.18);
            color: #fff;
        }
    }
}

.notes-spacer {
    flex-grow: 1;
}

@media (max-width: 700px) {
    #selection-menu {
        right: auto;
        bottom: auto;
        max-width: calc(100vw - 1rem);
    }
}
</style>
