<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type DeepReadonly } from "vue";
import { useI18n } from "vue-i18n";

import RotationSlider from "../../core/components/RotationSlider.vue";
import { g2l } from "../../core/conversions";
import { addP, Vector, type GlobalPoint } from "../../core/geometry";
import type { GlobalId } from "../../core/id";
import { InvalidationMode, SERVER_SYNC, SyncMode } from "../../core/models/types";
import { uuidv4 } from "../../core/utils";
import { activeShapeStore } from "../../store/activeShape";
import { sendShapeMirrored } from "../api/emits/shape/options";
import { socket } from "../api/socket";
import { getGlobalId, getLocalId, getShape } from "../id";
import { getLocalPointFromEvent } from "../input/mouse";
import { ToolName } from "../models/tools";
import {
    getSelectionBounds,
    getSelectionResizeHandleDirection,
    getSelectionResizeHandles,
} from "../shapes/selectionBounds";
import { fromSystemForm, instantiateCompactForm } from "../shapes/transformations";
import { accessSystem } from "../systems/access";
import { accessState } from "../systems/access/state";
import { auraSystem } from "../systems/auras";
import type { Aura, AuraId } from "../systems/auras/models";
import { generateAuraId } from "../systems/auras/utils";
import { gameState } from "../systems/game/state";
import { initiativeSystem } from "../systems/initiative";
import { noteState } from "../systems/notes/state";
import { type ClientNote, NoteManagerMode } from "../systems/notes/types";
import { editNote, openNoteManager, popoutNote } from "../systems/notes/ui";
import { playerSystem } from "../systems/players";
import { positionState } from "../systems/position/state";
import { propertiesSystem } from "../systems/properties";
import { propertiesState } from "../systems/properties/state";
import { getSingleSelectedShapeId, selectedState } from "../systems/selected/state";
import {
    speakingAsState,
    startSpeakingAsHold,
    stopSpeakingAsHold,
    toggleSpeakingAsPin,
} from "../systems/speaking/as";
import { sendSpeakingTest } from "../systems/speaking/emits";
import type { ReactionKind } from "../systems/speaking/logic";
import { mirroredForFacing, type Facing } from "../systems/tokenFx/logic";
import { openReactionWheel, sendReactionLimited } from "../systems/tokenFx/wheel";
import { trackerSystem } from "../systems/trackers";
import type { Tracker, TrackerId } from "../systems/trackers/models";
import { uiSystem } from "../systems/ui";
import { closeDrawer, shellState, toggleDrawer } from "../systems/ui/shell";
import { SelectFeatures } from "../tools/models/select";
import { activeTool, getFeatures, toolMap } from "../tools/tools";
import { selectTool } from "../tools/variants/select";
import { selectToolState } from "../tools/variants/select/state";

import CharacterImages from "./CharacterImages.vue";
import HpAdjust from "./HpAdjust.vue";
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
        exhaustionLevel:
            typeof shape.options.dndchanExhaustionLevel === "number" ? shape.options.dndchanExhaustionLevel : 0,
        revision,
    };
});

function applyConditionUpdate(data: {
    shape: GlobalId;
    characterId: string;
    condition?: string;
    active?: boolean;
    conditions?: string[];
    exhaustionLevel?: number;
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
    if (typeof data.exhaustionLevel === "number") {
        shape.options.dndchanExhaustionLevel = Math.max(0, Math.min(6, Math.trunc(data.exhaustionLevel)));
    } else if (data.condition === "exhaustion") {
        shape.options.dndchanExhaustionLevel = data.active ? Math.max(1, shape.options.dndchanExhaustionLevel ?? 0) : 0;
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
    const previousLevel = shape.options.dndchanExhaustionLevel ?? 0;
    const conditions = new Set(previousConditions);
    const active = !conditions.has(condition);
    if (active) conditions.add(condition);
    else conditions.delete(condition);
    shape.options.dndchanConditions = [...conditions];
    if (condition === "exhaustion") {
        shape.options.dndchanExhaustionLevel = active ? Math.max(1, previousLevel) : 0;
    }
    shape.invalidate(false);
    conditionRevision.value++;

    socket.emit(
        "Character.Condition.Toggle",
        { shape: globalId, characterId, condition, active },
        (result: { ok?: boolean; siteSynced?: boolean; exhaustionLevel?: number } | undefined) => {
            if (typeof result?.exhaustionLevel === "number") {
                shape.options.dndchanExhaustionLevel = result.exhaustionLevel;
                shape.invalidate(false);
                conditionRevision.value++;
            }
            if (!result?.ok) {
                shape.options.dndchanConditions = previousConditions;
                shape.options.dndchanExhaustionLevel = previousLevel;
                shape.invalidate(false);
                conditionRevision.value++;
                console.warn("Não foi possível salvar a condição no PlanarAlly.");
            } else if (!result.siteSynced) {
                console.warn("A condição foi salva no grid, mas não sincronizada com a ficha do site.");
            }
        },
    );
}

// Token sem ficha vinculada guarda condição como indicador com o nome da
// condição: sincroniza, persiste e aparece para a sala, sem fingir ficha.
// Token vinculado continua usando o caminho da ficha acima.
const conditionLabels: ReadonlySet<string> = new Set(conditionDefinitions.map(({ label }) => label));

const tokenConditions = computed(() => {
    if (linkedConditions.value) return linkedConditions.value.conditions;
    return conditionDefinitions
        .filter((condition) => trackers.value.some((tracker) => tracker.name === condition.label))
        .map((condition) => condition.id);
});

function toggleTokenCondition(conditionId: string): void {
    const shapeId = selectionShapeId.value;
    if (shapeId === undefined || !accessState.hasEditAccess.value) return;
    if (linkedConditions.value) {
        toggleCondition(conditionId);
        return;
    }
    const label = conditionDefinitions.find(({ id }) => id === conditionId)?.label;
    if (label === undefined) return;
    const existing = trackers.value.find((tracker) => tracker.name === label);
    if (existing !== undefined) {
        trackerSystem.remove(shapeId, existing.uuid as TrackerId, SERVER_SYNC);
    } else {
        trackerSystem.add(
            shapeId,
            {
                uuid: uuidv4() as unknown as TrackerId,
                name: label,
                value: 1,
                maxvalue: 1,
                visible: true,
                draw: false,
                primaryColor: "#a78bfa",
                secondaryColor: "#3b2a4d",
            },
            SERVER_SYNC,
        );
    }
}

function addTracker(): void {
    const shapeId = selectionShapeId.value;
    if (shapeId === undefined || !accessState.hasEditAccess.value) return;
    trackerSystem.add(
        shapeId,
        {
            uuid: uuidv4() as unknown as TrackerId,
            name: t("common.value"),
            value: 0,
            maxvalue: 0,
            visible: true,
            draw: false,
            primaryColor: "#8b5cf6",
            secondaryColor: "#2b2350",
        },
        SERVER_SYNC,
    );
}

function addAura(): void {
    const shapeId = selectionShapeId.value;
    if (shapeId === undefined || !accessState.hasEditAccess.value) return;
    auraSystem.add(
        shapeId,
        {
            uuid: generateAuraId(),
            active: true,
            visionSource: false,
            visible: true,
            name: t("common.aura"),
            value: 3,
            dim: 0,
            colour: "rgba(139, 92, 246, 0.25)",
            borderColour: "rgba(196, 181, 253, 0.6)",
            angle: 360,
            direction: 0,
            floodLight: false,
        },
        SERVER_SYNC,
    );
}

// Galeria de imagens: so dono de verdade e mestre. Acesso padrao de
// edicao nao basta, igual aos dados privados da ficha.
const canManageImages = computed(() => {
    const shapeId = selectionShapeId.value;
    if (shapeId === undefined) return false;
    if (gameState.reactive.isDm) return true;
    const username = playerSystem.getCurrentPlayer()?.name;
    return username !== undefined && accessSystem.getAccess(shapeId, username)?.edit === true;
});

// Teste do falando (so mestre) e reacoes rapidas (dono ou mestre).
// O servidor confere a permissao de novo e distribui para a sala.
const speakingTestOn = ref(false);
const speakingTestShape = ref<GlobalId | undefined>(undefined);
let speakingTestTimer: ReturnType<typeof setTimeout> | undefined;

function stopSpeakingTest(): void {
    if (speakingTestTimer !== undefined) clearTimeout(speakingTestTimer);
    speakingTestTimer = undefined;
    if (!speakingTestOn.value) return;
    speakingTestOn.value = false;
    const uuid = speakingTestShape.value;
    speakingTestShape.value = undefined;
    if (uuid !== undefined) sendSpeakingTest({ shape: uuid, speaking: false });
}

function toggleSpeakingTest(): void {
    if (speakingTestOn.value) {
        stopSpeakingTest();
        return;
    }
    const shapeId = selectionShapeId.value;
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    if (uuid === undefined || !gameState.reactive.isDm) return;
    speakingTestOn.value = true;
    speakingTestShape.value = uuid;
    sendSpeakingTest({ shape: uuid, speaking: true });
    // Para sozinho em poucos segundos, igual ao evento real sem heartbeat.
    speakingTestTimer = setTimeout(stopSpeakingTest, 4000);
}

// Mestre falando como NPC: fixar (F) e segurar (V ou botao segurado).
const isSpeakingAsPin = computed(() => {
    const shapeId = selectionShapeId.value;
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    return uuid !== undefined && speakingAsState.pin === uuid;
});
const isSpeakingAsHold = computed(() => {
    const shapeId = selectionShapeId.value;
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    return uuid !== undefined && speakingAsState.hold === uuid;
});

function selectedUuidAndName(): { uuid: GlobalId; name: string | null } | undefined {
    const shapeId = selectionShapeId.value;
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    if (shapeId === undefined || uuid === undefined) return undefined;
    return { uuid, name: propertiesState.reactive.data.get(shapeId)?.name ?? null };
}

function togglePin(): void {
    const alvo = selectedUuidAndName();
    if (alvo !== undefined && gameState.reactive.isDm) toggleSpeakingAsPin(alvo.uuid, alvo.name);
}

function holdStart(): void {
    const alvo = selectedUuidAndName();
    if (alvo !== undefined && gameState.reactive.isDm) startSpeakingAsHold(alvo.uuid, alvo.name);
}

function sendReaction(kind: ReactionKind): void {
    const shapeId = selectionShapeId.value;
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    if (uuid === undefined || !canManageImages.value) return;
    sendReactionLimited(uuid, kind);
}

// Botoes de virar para celular: mesma opcao espelhada persistida das
// teclas [ ] e do menu de contexto. So a imagem espelha.
const facingRevision = ref(0);
const isMirrored = computed(() => {
    void facingRevision.value;
    const shapeId = selectionShapeId.value;
    return shapeId !== undefined && getShape(shapeId)?.options.mirrored === true;
});

function faceToken(facing: Facing): void {
    const shapeId = selectionShapeId.value;
    const shape = shapeId === undefined ? undefined : getShape(shapeId);
    const uuid = shapeId === undefined ? undefined : getGlobalId(shapeId);
    if (shape === undefined || uuid === undefined || !canManageImages.value) return;
    const mirrored = mirroredForFacing(facing);
    if ((shape.options.mirrored ?? false) !== mirrored) {
        shape.options.mirrored = mirrored;
        sendShapeMirrored({ shape: uuid, value: mirrored });
        shape.invalidate(true);
    }
    facingRevision.value++;
}

function openWheel(): void {
    const shapeId = selectionShapeId.value;
    if (shapeId !== undefined) openReactionWheel(shapeId);
}

watch(selectionShapeId, () => stopSpeakingTest());
onBeforeUnmount(stopSpeakingTest);

const batchCopies = ref(3);
const batchError = ref(false);
const batchInitiative = ref(false);

// Encontro em lote: copias numeradas do token selecionado, em grade ao
// lado dele. Copia nao herda dono jogador nem vinculo de ficha (limpeza
// no modo duplicate das transformacoes e do sistema de acesso).
function createBatchCopies(): void {
    batchError.value = false;
    const shapeId = selectionShapeId.value;
    const count = Math.floor(batchCopies.value);
    if (
        shapeId === undefined ||
        !gameState.reactive.isDm ||
        !accessState.hasEditAccess.value ||
        !Number.isFinite(count) ||
        count < 1 ||
        count > 20
    ) {
        batchError.value = true;
        return;
    }
    const shape = getShape(shapeId);
    const layer = shape?.layer;
    if (!shape || !layer) {
        batchError.value = true;
        return;
    }
    try {
        const compact = fromSystemForm(shapeId);
        const bounds = getSelectionBounds(shape);
        const stepX = bounds.w + 10;
        const stepY = bounds.h + 10;
        const columns = Math.ceil(Math.sqrt(count));
        const baseName = (shapeProps.value?.name ?? "Token").replace(/\s+\d+$/, "");
        // Numeração continua a que já existe no mapa: repetir o lote não
        // repete número. O token original sem número conta como o 1.
        const escapedBase = baseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const numberedPattern = new RegExp(`^${escapedBase}\\s+(\\d+)$`);
        let highest = 1;
        for (const props of propertiesState.reactive.data.values()) {
            const match = numberedPattern.exec(props.name);
            if (match !== null) highest = Math.max(highest, Number.parseInt(match[1]!, 10));
        }
        if (batchInitiative.value) initiativeSystem.addInitiative(shapeId);
        for (let i = 0; i < count; i++) {
            const offset = new Vector(((i % columns) + 1) * stepX, Math.floor(i / columns) * stepY);
            const copy = instantiateCompactForm(compact, "duplicate", (newShape) => {
                newShape.refPoint = addP(newShape.refPoint, offset);
                layer.addShape(newShape, SyncMode.FULL_SYNC, InvalidationMode.WITH_LIGHT);
            });
            if (copy !== undefined) {
                propertiesSystem.setName(copy.id, `${baseName} ${highest + i + 1}`, SERVER_SYNC);
                if (batchInitiative.value) initiativeSystem.addInitiative(copy.id);
            }
        }
        layer.invalidate(false);
    } catch (error) {
        console.error("Não foi possível criar as cópias do token.", error);
        batchError.value = true;
    }
}

const trackers = computed(() => trackerSystem.state.trackers.slice(0, -1));

// Indicador que representa condição não se repete na lista de valores.
const valueTrackers = computed(() => trackers.value.filter((tracker) => !conditionLabels.has(tracker.name)));

const auras = computed(() => auraSystem.state.auras.slice(0, -1));

const notes = computed(
    () =>
        noteState.reactive.shapeNotes
            .get1(selectedState.reactive.focus!)
            ?.map((note) => noteState.reactive.notes.get(note)!) ?? [],
);

const hpTracker = computed(
    () => valueTrackers.value.find((tracker) => /hp|vida|pv|health/i.test(tracker.name)) ?? valueTrackers.value[0],
);

const activeConditionLabels = computed(() =>
    conditionDefinitions
        .filter((condition) => tokenConditions.value.includes(condition.id))
        .map((condition) =>
            condition.id === "exhaustion" && (linkedConditions.value?.exhaustionLevel ?? 0) > 0
                ? `${condition.label} ${linkedConditions.value!.exhaustionLevel}`
                : condition.label,
        ),
);

const displayName = computed(() =>
    shapeProps.value === undefined || shapeProps.value.name === "Unknown Shape"
        ? t("game.ui.selection.SelectionInfo.unknown_shape")
        : shapeProps.value.name,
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
                            <div id="selection-name" :title="displayName">{{ displayName }}</div>
                            <button
                                v-if="hpTracker"
                                type="button"
                                class="selection-hp"
                                :disabled="!accessState.hasEditAccess.value"
                                :title="`${hpTracker.name}: ${t('game.ui.selection.SelectionInfo.quick_edit_tracker')}`"
                                :aria-label="`${hpTracker.name}: ${hpTracker.value}${hpTracker.maxvalue === 0 ? '' : ` / ${hpTracker.maxvalue}`}`"
                                @click="changeValue(hpTracker)"
                            >
                                <font-awesome-icon icon="shield-halved" />
                                <span>
                                    {{ hpTracker.value
                                    }}<template v-if="hpTracker.maxvalue !== 0"> / {{ hpTracker.maxvalue }}</template>
                                </span>
                            </button>
                            <span
                                v-for="label of activeConditionLabels.slice(0, 3)"
                                :key="label"
                                class="selection-condition-chip"
                                :title="label"
                            >
                                {{ label }}
                            </span>
                            <span v-if="activeConditionLabels.length > 3" class="selection-condition-chip">
                                +{{ activeConditionLabels.length - 3 }}
                            </span>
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
                                    id="selection-expand-button"
                                    type="button"
                                    :title="t('game.ui.shell.expand_token')"
                                    :aria-label="t('game.ui.shell.expand_token')"
                                    :aria-expanded="shellState.drawer === 'inspector'"
                                    @click="toggleDrawer('inspector')"
                                >
                                    <font-awesome-icon icon="sliders" />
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
        <section
            v-if="shellState.drawer === 'inspector' && hasSingleSelectedShape && shapeProps"
            class="shell-surface shell-drawer selection-inspector"
            :aria-label="t('game.ui.shell.inspector')"
        >
            <header class="shell-drawer-header">
                <h2 :title="displayName">{{ displayName }}</h2>
                <button
                    type="button"
                    class="shell-close-button"
                    :aria-label="t('common.close')"
                    :title="t('common.close')"
                    @click="closeDrawer"
                >
                    <font-awesome-icon icon="xmark" />
                </button>
            </header>
            <div class="shell-drawer-body selection-inspector-body">
                <div id="selection-values" :class="{ noAccess: !accessState.hasEditAccess.value }">
                    <template v-for="tracker in valueTrackers" :key="tracker.uuid">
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
                                @click="auraSystem.update(aura.shape, aura.uuid, { active: !aura.active }, SERVER_SYNC)"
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
                <HpAdjust
                    v-if="
                        linkedConditions &&
                        selectedState.reactive.focus !== undefined &&
                        getGlobalId(selectedState.reactive.focus)
                    "
                    :shape="getGlobalId(selectedState.reactive.focus)!"
                    :character-id="linkedConditions.characterId"
                    :disabled="!accessState.hasEditAccess.value"
                />
                <CharacterImages
                    v-if="canManageImages && getGlobalId(selectionShapeId!)"
                    :shape="getGlobalId(selectionShapeId!)!"
                />
                <div v-if="accessState.hasEditAccess.value" class="selection-add-row">
                    <button type="button" @click="addTracker">
                        <font-awesome-icon icon="plus" />
                        {{ t("game.ui.shell.add_tracker", {}, { default: "Adicionar valor" }) }}
                    </button>
                    <button type="button" @click="addAura">
                        <font-awesome-icon icon="plus" />
                        {{ t("game.ui.shell.add_aura", {}, { default: "Adicionar aura" }) }}
                    </button>
                </div>
                <section :key="linkedConditions?.revision ?? 0" class="selection-conditions">
                    <div class="selection-conditions-title">
                        {{
                            linkedConditions
                                ? t("game.ui.shell.conditions_sheet", {}, { default: "Condições da ficha" })
                                : t("game.ui.shell.conditions", {}, { default: "Condições" })
                        }}
                    </div>
                    <div class="selection-condition-list">
                        <button
                            v-for="condition in conditionDefinitions"
                            :key="condition.id"
                            type="button"
                            :class="{ 'is-active': tokenConditions.includes(condition.id) }"
                            :aria-pressed="tokenConditions.includes(condition.id)"
                            :disabled="
                                !accessState.hasEditAccess.value || (linkedConditions !== null && !socket.connected)
                            "
                            @click="toggleTokenCondition(condition.id)"
                        >
                            {{
                                condition.id === "exhaustion" && (linkedConditions?.exhaustionLevel ?? 0) > 0
                                    ? `${condition.label} ${linkedConditions!.exhaustionLevel}`
                                    : condition.label
                            }}
                        </button>
                    </div>
                </section>
                <section v-if="canManageImages" class="selection-batch">
                    <div class="selection-conditions-title">{{ t("game.ui.shell.speaking_title") }}</div>
                    <div class="selection-batch-row">
                        <button
                            v-if="gameState.reactive.isDm"
                            type="button"
                            :aria-pressed="speakingTestOn"
                            @click="toggleSpeakingTest"
                        >
                            {{
                                speakingTestOn
                                    ? t("game.ui.shell.speaking_test_stop")
                                    : t("game.ui.shell.speaking_test_start")
                            }}
                        </button>
                        <button
                            type="button"
                            :title="t('game.ui.shell.reaction_exclamation')"
                            @click="sendReaction('exclamation')"
                        >
                            !
                        </button>
                        <button type="button" :title="t('game.ui.shell.reaction_heart')" @click="sendReaction('heart')">
                            ♥
                        </button>
                        <button
                            type="button"
                            :title="t('game.ui.shell.reaction_question')"
                            @click="sendReaction('question')"
                        >
                            ?
                        </button>
                        <button type="button" @click="openWheel">
                            {{ t("game.ui.shell.reactions_wheel") }}
                        </button>
                    </div>
                    <div class="selection-batch-row">
                        <button
                            type="button"
                            :aria-pressed="isMirrored"
                            :title="t('game.ui.shell.face_left_hint')"
                            @click="faceToken('left')"
                        >
                            {{ t("game.ui.shell.face_left") }}
                        </button>
                        <button
                            type="button"
                            :aria-pressed="!isMirrored"
                            :title="t('game.ui.shell.face_right_hint')"
                            @click="faceToken('right')"
                        >
                            {{ t("game.ui.shell.face_right") }}
                        </button>
                    </div>
                    <div v-if="gameState.reactive.isDm" class="selection-batch-row">
                        <button type="button" :aria-pressed="isSpeakingAsPin" @click="togglePin">
                            {{
                                isSpeakingAsPin
                                    ? t("game.ui.shell.speaking_as_unpin")
                                    : t("game.ui.shell.speaking_as_pin_button")
                            }}
                        </button>
                        <button
                            type="button"
                            :aria-pressed="isSpeakingAsHold"
                            @pointerdown.prevent="holdStart"
                            @pointerup="stopSpeakingAsHold"
                            @pointerleave="stopSpeakingAsHold"
                            @pointercancel="stopSpeakingAsHold"
                            @contextmenu.prevent
                        >
                            {{ t("game.ui.shell.speaking_as_hold_button") }}
                        </button>
                    </div>
                    <div v-if="gameState.reactive.isDm" class="selection-speaking-hint">
                        {{ t("game.ui.shell.speaking_as_hint") }}
                    </div>
                    <div class="selection-speaking-hint">{{ t("game.ui.shell.reaction_hint") }}</div>
                </section>
                <section v-if="gameState.reactive.isDm" class="selection-batch">
                    <div class="selection-conditions-title">{{ t("game.ui.shell.batch_title") }}</div>
                    <div class="selection-batch-row">
                        <label>
                            {{ t("game.ui.shell.batch_copies") }}
                            <input v-model.number="batchCopies" type="number" min="1" max="20" inputmode="numeric" />
                        </label>
                        <button type="button" :disabled="!accessState.hasEditAccess.value" @click="createBatchCopies">
                            {{ t("game.ui.shell.batch_create") }}
                        </button>
                    </div>
                    <label class="selection-batch-initiative">
                        <input v-model="batchInitiative" type="checkbox" />
                        {{ t("game.ui.shell.batch_initiative", {}, { default: "Entrar na iniciativa" }) }}
                    </label>
                    <div v-if="batchError" class="selection-batch-error" role="alert">
                        {{ t("game.ui.shell.batch_error") }}
                    </div>
                </section>
                <section class="info-notes">
                    <button
                        type="button"
                        class="notes-header"
                        :title="t('game.ui.selection.SelectionInfo.open_note_manager_title')"
                        @click="openNotes"
                    >
                        <font-awesome-icon
                            icon="note-sticky"
                            :title="t('game.ui.selection.SelectionInfo.open_note_manager_title')"
                            @click.stop="openNotes"
                        />
                        <span>{{ notes.length }} {{ t("game.ui.selection.SelectionInfo.notes") }}</span>
                        <span class="notes-spacer"></span>
                    </button>
                    <template v-if="notes.length > 0">
                        <div
                            v-for="note of notes"
                            :key="note.uuid"
                            class="note-row"
                            @pointerenter="annotate(note)"
                            @click="annotate(note)"
                        >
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
        </section>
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
    max-width: min(26rem, calc(100vw - 1rem));
    pointer-events: auto;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    max-height: none;
    border: 1px solid rgba(139, 92, 246, 0.4);
    border-radius: 999px;
    overflow: visible;
    background: rgba(15, 18, 30, 0.95);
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

.selection-card {
    min-width: 0;
    padding: 0.3rem 0.45rem;
}

.selection-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem;
}

#selection-name {
    min-width: 0;
    max-width: 9rem;
    padding-left: 0.45rem;
    color: #fff;
    font-size: 0.85rem;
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
        width: 2.75rem;
        height: 2.75rem;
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
    width: 2.75rem;
    height: 2.75rem;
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
    width: 2.75rem;
    height: 2.75rem;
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
    gap: 0.5rem 0.75rem;
    color: var(--shell-text-dim);
    font-size: 0.82rem;

    .selection-value-name {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .selection-tracker-value {
        min-width: 3.5rem;
        min-height: 2.75rem;
        padding: 0.35rem 0.55rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.4rem;
        background: rgba(255, 255, 255, 0.04);
        color: #f4edf8;
        font: inherit;
        text-align: center;

        &:not(:disabled) {
            cursor: pointer;

            &:hover {
                border-color: #c4b5fd;
                background: rgba(139, 92, 246, 0.2);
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

.selection-conditions {
    margin-top: 0.75rem;
    padding-top: 0.7rem;
    border-top: 1px solid rgba(167, 139, 250, 0.18);
}

.selection-conditions-title {
    margin-bottom: 0.55rem;
    color: var(--shell-text-dim);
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
        min-height: 2.75rem;
        padding: 0.35rem 0.8rem;
        border: 1px solid rgba(167, 139, 250, 0.2);
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.04);
        color: var(--shell-text-dim);
        font: inherit;
        font-size: 0.7rem;
        cursor: pointer;

        &:hover:not(:disabled) {
            border-color: #a78bfa;
            color: #fff;
        }

        &.is-active {
            border-color: #a78bfa;
            background: rgba(139, 92, 246, 0.24);
            color: #f3d9ff;
        }

        &:disabled {
            cursor: default;
            opacity: 0.58;
        }
    }
}

.info-notes {
    border-top: 1px solid rgba(167, 139, 250, 0.2);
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
        background: rgba(139, 92, 246, 0.12);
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
        width: 2.75rem;
        height: 2.75rem;
        flex: 0 0 auto;
        place-items: center;
        border: 1px solid transparent;
        border-radius: 0.4rem;
        background: transparent;
        color: #c9ad6a;
        cursor: pointer;

        &:hover {
            border-color: var(--dnd-border);
            background: rgba(139, 92, 246, 0.18);
            color: #fff;
        }
    }
}

.notes-spacer {
    flex-grow: 1;
}

.selection-hp {
    display: inline-flex;
    min-height: 2.75rem;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.6rem;
    border: 1px solid rgba(248, 113, 113, 0.45);
    border-radius: 999px;
    background: rgba(177, 52, 72, 0.22);
    color: #fecaca;
    cursor: pointer;
    font: inherit;
    font-size: 0.8rem;
    font-weight: 750;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    &:hover:not(:disabled),
    &:focus-visible {
        border-color: rgba(248, 113, 113, 0.8);
        color: #fff;
        outline: none;
    }

    &:disabled {
        cursor: default;
    }
}

.selection-condition-chip {
    flex: 0 0 auto;
    min-height: 2rem;
    padding: 0.35rem 0.65rem;
    border: 1px solid rgba(196, 181, 253, 0.45);
    border-radius: 999px;
    background: rgba(139, 92, 246, 0.25);
    color: #e9e5ff;
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
}

.selection-inspector {
    z-index: 45;
    pointer-events: auto;
}

.selection-inspector-body {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
}

.selection-conditions {
    margin-top: 0;
    padding-top: 0.85rem;
    border-top: 1px solid rgba(148, 163, 184, 0.18);
}

.selection-batch-row {
    display: flex;
    align-items: end;
    gap: 0.5rem;

    label {
        display: flex;
        flex-direction: column;
        gap: 0.3rem;
        color: #a7a3c0;
        font-size: 0.8rem;
    }

    input {
        width: 4.5rem;
        min-height: 2.75rem;
        padding: 0.5rem 0.55rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.5rem;
        background: #0c0e18;
        color: #ece9f7;
        font: inherit;
    }

    button {
        flex: 1;
        min-height: 2.75rem;
        padding: 0.55rem 0.4rem;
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

        &[aria-pressed="true"] {
            border-color: rgba(196, 181, 253, 0.7);
            background: linear-gradient(145deg, rgba(99, 102, 241, 0.5), rgba(139, 92, 246, 0.38));
            color: #fff;
        }

        &:disabled {
            cursor: not-allowed;
            opacity: 0.55;
        }
    }
}

.selection-speaking-hint {
    color: var(--shell-text-dim);
    font-size: 0.78rem;
    line-height: 1.45;
}

.selection-batch-error {
    margin-top: 0.45rem;
    color: #fca5a5;
    font-size: 0.82rem;
}

.info-notes {
    border: 1px solid rgba(148, 163, 184, 0.18);
    border-radius: 0.65rem;
    background: rgba(255, 255, 255, 0.03);
    overflow: hidden;
}

.selection-add-row {
    display: flex;
    gap: 0.5rem;

    button {
        display: inline-flex;
        min-height: 2.75rem;
        flex: 1;
        align-items: center;
        justify-content: center;
        gap: 0.4rem;
        padding: 0.5rem 0.6rem;
        border: 1px solid rgba(139, 92, 246, 0.35);
        border-radius: 0.5rem;
        background: rgba(139, 92, 246, 0.1);
        color: #ece9f7;
        cursor: pointer;
        font: inherit;
        font-size: 0.82rem;
        font-weight: 650;

        &:hover,
        &:focus-visible {
            background: rgba(139, 92, 246, 0.24);
            color: #fff;
            outline: none;
        }
    }
}

.selection-batch-initiative {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.55rem;
    margin-top: 0.35rem;
    color: var(--shell-text-dim);
    cursor: pointer;
    font-size: 0.85rem;

    input {
        width: 1.4rem;
        height: 1.4rem;
        accent-color: #8b5cf6;
    }
}

@media (max-width: 700px) {
    #selection-menu {
        right: auto;
        bottom: auto;
        max-width: calc(100vw - 1rem);
    }
}
</style>
