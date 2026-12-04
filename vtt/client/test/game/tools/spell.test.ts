import { afterEach, describe, expect, it, vi } from "vitest";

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

afterEach(() => {
    locationSettingsState.mutableReactive.unitSize.value = originalUnitSize;
    locationSettingsState.mutableReactive.unitSizeUnit.value = originalUnit;
    spellTool.state.selectedSpellShape = originalSpellShape;
    spellTool.state.size = originalSpellSize;
    spellTool.state.interactionMode = originalInteractionMode;
    spellTool.state.isEditing = originalEditingState;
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
});
