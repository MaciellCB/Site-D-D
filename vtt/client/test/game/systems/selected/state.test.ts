import { describe, expect, it } from "vitest";

import type { LocalId } from "../../../../src/core/id";
import { getSingleSelectedShapeId } from "../../../../src/game/systems/selected/state";

describe("single selected shape id", () => {
    const first = 1 as LocalId;
    const second = 2 as LocalId;

    it("uses the selected shape when focus is missing or stale", () => {
        expect(getSingleSelectedShapeId(new Set([first]), undefined)).toBe(first);
        expect(getSingleSelectedShapeId(new Set([first]), second)).toBe(first);
    });

    it("keeps a valid focus and rejects multiple selections", () => {
        expect(getSingleSelectedShapeId(new Set([first]), first)).toBe(first);
        expect(getSingleSelectedShapeId(new Set([first, second]), first)).toBeUndefined();
    });
});
