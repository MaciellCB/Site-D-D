import { reactive, readonly } from "vue";

import type { LocalId } from "../../../../core/id";

interface SelectState {
    hoveredDoor?: LocalId;
}

interface ReactiveSelectState {
    hasSelection: boolean;
    showRuler: boolean;
    selectionPositionRevision: number;

    polygonUiLeft: string;
    polygonUiTop: string;
    polygonUiAngle: string;
    polygonUiVisible: string;
    polygonUiSizeX: string;
    polygonUiSizeY: string;
    polygonUiVertex: boolean;
}

const reactiveState = reactive<ReactiveSelectState>({
    hasSelection: false,
    showRuler: false,
    selectionPositionRevision: 0,

    polygonUiLeft: "0px",
    polygonUiTop: "0px",
    polygonUiAngle: "0deg",
    polygonUiVisible: "hidden",
    polygonUiSizeX: "25px",
    polygonUiSizeY: "25px",
    polygonUiVertex: false,
});

const state: SelectState = {};

export const selectToolState = {
    $: readonly(reactiveState),
    _$: reactiveState,
    _: state,
};

export function isGroupSelectionDrag(width: number, height: number, threshold: number): boolean {
    return Math.max(Math.abs(width), Math.abs(height)) > threshold;
}

export function canStartGroupSelection<T>(hasFeature: boolean, drawLayer: T | undefined): drawLayer is T {
    return hasFeature && drawLayer !== undefined;
}

export function getSelectionLayers<T extends { name: string; selectable: boolean }>(
    isDm: boolean,
    currentLayerName: string,
    layers: readonly T[],
): T[] {
    return isDm
        ? layers.filter((layer) => layer.selectable)
        : layers.filter((layer) => layer.name === currentLayerName);
}

export function shouldResetSelectionBeforeGroupSelect(
    hasGroupSelectionDrag: boolean,
    isAdditiveSelection: boolean,
): boolean {
    return !hasGroupSelectionDrag || !isAdditiveSelection;
}

export function getRotationAngle(startAngle: number, startPointerAngle: number, currentPointerAngle: number): number {
    let delta = currentPointerAngle - startPointerAngle;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    else if (delta < -Math.PI) delta += 2 * Math.PI;
    return startAngle + delta;
}
