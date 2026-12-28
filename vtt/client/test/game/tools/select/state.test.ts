import { describe, expect, it } from "vitest";

import {
    canStartGroupSelection,
    getSelectionLayers,
    getRotationAngle,
    isGroupSelectionDrag,
    shouldResetSelectionBeforeGroupSelect,
} from "../../../../src/game/tools/variants/select/state";

describe("selection layer scope", () => {
    const tokens = { name: "tokens", selectable: true };
    const draw = { name: "draw", selectable: true };
    const grid = { name: "grid", selectable: false };

    it("lets a DM select objects from any selectable layer", () => {
        expect(getSelectionLayers(true, tokens.name, [tokens, draw, grid])).toEqual([tokens, draw]);
    });

    it("keeps players on their active layer", () => {
        expect(getSelectionLayers(false, tokens.name, [tokens, draw])).toEqual([tokens]);
    });
});

describe("group selection setup", () => {
    it("requires a Draw layer before creating a selection box", () => {
        const drawLayer = {};
        expect(canStartGroupSelection(true, drawLayer)).toBe(true);
        expect(canStartGroupSelection(true, undefined)).toBe(false);
        expect(canStartGroupSelection(false, drawLayer)).toBe(false);
    });
});

describe("group selection drag detection", () => {
    it("keeps a click on empty space from becoming a group selection", () => {
        expect(isGroupSelectionDrag(0, 0, 4)).toBe(false);
        expect(isGroupSelectionDrag(3, 2, 4)).toBe(false);
    });

    describe("selection reset after clicking outside", () => {
        it("clears the current selection on an empty click", () => {
            expect(shouldResetSelectionBeforeGroupSelect(false, false)).toBe(true);
            expect(shouldResetSelectionBeforeGroupSelect(false, true)).toBe(true);
        });

        it("preserves the current selection only for an additive group drag", () => {
            expect(shouldResetSelectionBeforeGroupSelect(true, false)).toBe(true);
            expect(shouldResetSelectionBeforeGroupSelect(true, true)).toBe(false);
        });
    });

    it("recognizes horizontal and vertical group-selection drags", () => {
        expect(isGroupSelectionDrag(5, 0, 4)).toBe(true);
        expect(isGroupSelectionDrag(0, 5, 4)).toBe(true);
    });
});

describe("rotation drag angle", () => {
    it("follows pointer movement without jumping across the angle boundary", () => {
        expect(getRotationAngle(0.5, 3.1, -3.1)).toBeCloseTo(0.5 + (2 * Math.PI - 6.2));
    });

    it("preserves the current shape angle when the pointer does not move", () => {
        expect(getRotationAngle(1.2, 0.4, 0.4)).toBeCloseTo(1.2);
    });
});
