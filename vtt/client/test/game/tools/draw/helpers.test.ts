import { describe, expect, it } from "vitest";

import { VisionBlock } from "../../../../src/game/systems/properties/types";
import { getDrawFillColour } from "../../../../src/game/tools/variants/draw/helpers";

describe("draw tool fill for vision blockers", () => {
    it("keeps default vision blockers transparent so fog, not the blocker shape, hides the map", () => {
        expect(getDrawFillColour("#663399", VisionBlock.Complete, true)).toBe("rgba(0, 0, 0, 0)");
    });

    it("preserves manually chosen fills and ordinary drawing fills", () => {
        expect(getDrawFillColour("#663399", VisionBlock.Behind, false)).toBe("#663399");
        expect(getDrawFillColour("#663399", VisionBlock.No, true)).toBe("#663399");
    });
});
