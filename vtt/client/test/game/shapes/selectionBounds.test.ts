import { describe, expect, it } from "vitest";

import { toGP, Vector } from "../../../src/core/geometry";
import {
    getCircleResizeTargetPoint,
    getSelectionBounds,
    getSelectionResizeHandleDirection,
    getSelectionResizeHandles,
} from "../../../src/game/shapes/selectionBounds";
import { Circle } from "../../../src/game/shapes/variants/circle";
import { Rect } from "../../../src/game/shapes/variants/rect";

describe("selection bounds", () => {
    it("bounds a cone to its visible sector", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });
        const bounds = getSelectionBounds(cone);

        expect(bounds.topLeft.x).toBeCloseTo(0);
        expect(bounds.topLeft.y).toBeCloseTo(-5);
        expect(bounds.w).toBeCloseTo(10);
        expect(bounds.h).toBeCloseTo(10);
    });

    it("keeps bounds and hit testing aligned after the cone turns", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });
        cone.angle = Math.PI / 2;
        const bounds = getSelectionBounds(cone);

        expect(bounds.topLeft.x).toBeCloseTo(-5);
        expect(bounds.topLeft.y).toBeCloseTo(0);
        expect(bounds.w).toBeCloseTo(10);
        expect(bounds.h).toBeCloseTo(10);
        expect(cone.contains(toGP(0, 5))).toBe(true);
        expect(cone.contains(toGP(5, 0))).toBe(false);
    });

    it("does not hit the invisible part of the full circle", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });

        expect(cone.contains(toGP(5, 0))).toBe(true);
        expect(cone.contains(toGP(-5, 0))).toBe(false);
    });

    it("places resize handles on the left and right sides of a cone", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });
        cone.angle = Math.PI;
        const handles = getSelectionResizeHandles(cone);

        expect(handles).toHaveLength(2);
        expect(handles[0]!.point.x).toBeCloseTo(-10);
        expect(handles[0]!.point.y).toBeCloseTo(0);
        expect(handles[1]!.point.x).toBeCloseTo(0);
        expect(handles[1]!.point.y).toBeCloseTo(0);
        expect(handles.every((handle) => handle.scaleCircleRadius)).toBe(true);
    });

    it("orients cone resize handles horizontally", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });
        const handles = getSelectionResizeHandles(cone);

        expect(getSelectionResizeHandleDirection(cone, handles[0]!).x).toBe(-1);
        expect(getSelectionResizeHandleDirection(cone, handles[0]!).y).toBe(0);
        expect(getSelectionResizeHandleDirection(cone, handles[1]!).x).toBe(1);
        expect(getSelectionResizeHandleDirection(cone, handles[1]!).y).toBe(0);
    });

    it("keeps a cone radius stable before drag and follows horizontal pointer movement", () => {
        const cone = new Circle(toGP(0, 0), 10, { viewingAngle: Math.PI / 3 });
        cone.angle = Math.PI;
        const handle = getSelectionResizeHandles(cone)[0]!;
        const cornerPoint = toGP(cone.points[handle.resizePoint]!);
        const direction = getSelectionResizeHandleDirection(cone, handle);
        const initialPoint = getCircleResizeTargetPoint(cone, cornerPoint, cone.r, new Vector(0, 0), direction);

        cone.resize(handle.resizePoint, initialPoint);
        expect(cone.r).toBeCloseTo(10);

        const draggedPoint = getCircleResizeTargetPoint(cone, cornerPoint, 10, new Vector(-5, 0), direction);
        cone.resize(handle.resizePoint, draggedPoint);
        expect(cone.r).toBeCloseTo(15);
    });

    it("orders circular resize handles from left to right", () => {
        const circle = new Circle(toGP(0, 0), 10);
        const handles = getSelectionResizeHandles(circle);

        expect(handles).toHaveLength(2);
        expect(handles[0]!.point.x).toBeLessThan(handles[1]!.point.x);
    });

    it("places resize handles midway along the left and right sides", () => {
        const rect = new Rect(toGP(10, 20), 100, 80);
        const handles = getSelectionResizeHandles(rect);

        expect(handles).toHaveLength(2);
        expect(handles[0]!.point.x).toBeCloseTo(10);
        expect(handles[1]!.point.x).toBeCloseTo(110);
        expect(handles[0]!.point.y).toBeCloseTo(60);
        expect(handles[1]!.point.y).toBeCloseTo(60);
    });
});
