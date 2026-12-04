import { describe, expect, it } from "vitest";

import { toGP } from "../../../../src/core/geometry";
import { GridType } from "../../../../src/core/grid";
import { createHex } from "../../../../src/game/rendering/grid";
import { createHexPolygon } from "../../../../src/game/shapes/variants/hex";

const grid = { type: GridType.PointyHex, oddHexOrientation: false };

describe("hexagonal polygons", () => {
    it("does not mutate the supplied center when generating even-sized hexes", () => {
        const center = toGP(300, 400);
        const first = createHex(center, 4, grid);

        expect(center).toEqual(toGP(300, 400));
        expect(createHex(center, 4, grid)).toEqual(first);
    });

    it("only contains points inside its outline, not the whole bounding box", () => {
        const hex = createHexPolygon(toGP(300, 400), 4, grid);
        hex.angle = Math.PI / 5;

        expect(hex.contains(hex.center)).toBe(true);
        expect(hex.contains(hex.getBoundingBox().topLeft)).toBe(false);
    });

    it("resizes spell hexes uniformly instead of distorting individual vertices", () => {
        const hex = createHexPolygon(toGP(300, 400), 3, grid);
        hex.options.spellArea = {
            shape: "hex",
            size: 3,
            colour: "#336699",
            showPublic: true,
            oddHexOrientation: false,
        };
        const center = toGP(hex.center.x, hex.center.y);
        const original = hex.vertices.map((vertex) => toGP(vertex.x, vertex.y));
        const handle = original[1]!;
        const target = toGP(
            center.x + (handle.x - center.x) * 1.5,
            center.y + (handle.y - center.y) * 1.5,
        );

        hex.resize(1, target, true);

        hex.vertices.forEach((vertex, index) => {
            expect(vertex.x).toBeCloseTo(center.x + (original[index]!.x - center.x) * 1.5);
            expect(vertex.y).toBeCloseTo(center.y + (original[index]!.y - center.y) * 1.5);
        });
    });
});
