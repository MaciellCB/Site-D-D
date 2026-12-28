import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import { g2l, getUnitDistance, l2g } from "../../../src/core/conversions";
import { toGP } from "../../../src/core/geometry";
import { DEFAULT_GRID_SIZE, getClosestCellCenter, GridType } from "../../../src/core/grid";
import type { ILayer } from "../../../src/game/interfaces/layer";
import { Circle } from "../../../src/game/shapes/variants/circle";
import { floorState } from "../../../src/game/systems/floors/state";
import { positionState } from "../../../src/game/systems/position/state";
import { SelectFeatures } from "../../../src/game/tools/models/select";

vi.mock("../../../src/game/tools/tools", () => ({
    activateTool: vi.fn(),
}));

import { locationSettingsState } from "../../../src/game/systems/settings/location/state";
import { SpellShape, spellTool } from "../../../src/game/tools/variants/spell";

const originalUnitSize = locationSettingsState.raw.unitSize.value;
const originalUnit = locationSettingsState.raw.unitSizeUnit.value;
const originalSpellShape = spellTool.state.selectedSpellShape;
const originalSpellSize = spellTool.state.size;
const originalInteractionMode = spellTool.state.interactionMode;
const originalEditingState = spellTool.state.isEditing;
const originalShowPublic = spellTool.state.showPublic;
const originalShape = spellTool.shape;
const originalGridType = locationSettingsState.raw.gridType.value;
const originalLayers = floorState.mutableReactive.layers;
const originalLayerIndex = floorState.mutableReactive.layerIndex;
const originalPosition = { ...positionState.mutable };

afterEach(() => {
    spellTool.shape = originalShape;
    floorState.mutableReactive.layers = originalLayers;
    floorState.mutableReactive.layerIndex = originalLayerIndex;
    Object.assign(positionState.mutable, originalPosition);
    locationSettingsState.mutableReactive.unitSize.value = originalUnitSize;
    locationSettingsState.mutableReactive.unitSizeUnit.value = originalUnit;
    locationSettingsState.mutableReactive.gridType.value = originalGridType;
    spellTool.state.selectedSpellShape = originalSpellShape;
    spellTool.state.size = originalSpellSize;
    spellTool.state.interactionMode = originalInteractionMode;
    spellTool.state.isEditing = originalEditingState;
    spellTool.state.showPublic = originalShowPublic;
});

describe("SpellTool size units", () => {
    it("keeps feet and meters synchronized", () => {
        spellTool.setSizeInFeet(30);
        expect(spellTool.getSizeInMeters()).toBeCloseTo(9.144);

        spellTool.setSizeInMeters(6.096);
        expect(spellTool.getSizeInFeet()).toBeCloseTo(20);
    });

    it("converts hex cell counts to physical distance", () => {
        locationSettingsState.mutableReactive.unitSize.value = 5;
        spellTool.setSpellShape(SpellShape.Hex);
        spellTool.setSizeInFeet(30);

        expect(spellTool.state.size).toBe(6);
        expect(spellTool.getSizeInFeet()).toBe(30);
    });

    it("converts metric location units to feet", () => {
        locationSettingsState.mutableReactive.unitSizeUnit.value = "m";
        spellTool.setSizeInMeters(10);

        expect(spellTool.getSizeInFeet()).toBeCloseTo(32.8084, 3);
    });

    it("allows rotation while editing a spell area", () => {
        spellTool.state.isEditing = true;

        expect(spellTool.permittedTools[0]?.features.enabled).toContain(SelectFeatures.Rotate);
    });

    it("expands a cone from its first point to the drag endpoint", async () => {
        const center = getClosestCellCenter(toGP(0, 0), GridType.Square);
        const endpoint = toGP(center.x + 2 * DEFAULT_GRID_SIZE, center.y);
        const cone = new Circle(center, getUnitDistance(5));
        positionState.mutable.zoom = 1;
        positionState.mutable.panX = 0;
        positionState.mutable.panY = 0;
        locationSettingsState.mutableReactive.gridType.value = GridType.Square;
        spellTool.state.selectedSpellShape = SpellShape.Cone;
        spellTool.state.isEditing = false;
        spellTool.state.showPublic = false;
        await nextTick();
        cone.options.spellArea = {
            shape: SpellShape.Cone,
            size: 5,
            colour: "rgb(63, 127, 191)",
            showPublic: false,
            oddHexOrientation: false,
        };
        spellTool.shape = cone;

        const layer = { invalidate: vi.fn() } as unknown as ILayer;
        floorState.mutableReactive.layers = [layer];
        floorState.mutableReactive.layerIndex = 0;

        expect(spellTool.shape).toBe(cone);
        expect(spellTool.state.isEditing).toBe(false);
        expect(
            getClosestCellCenter(l2g(g2l(endpoint)), locationSettingsState.raw.gridType.value).x - cone.center.x,
        ).toBeCloseTo(2 * DEFAULT_GRID_SIZE);
        await spellTool.onMove(g2l(endpoint));

        expect(cone.r).toBeCloseTo(2 * DEFAULT_GRID_SIZE);
        expect(cone.options.spellArea?.size).toBeCloseTo(2 * locationSettingsState.raw.unitSize.value);
    });
});
