import { l2gz } from "../../core/conversions";
import { toGP } from "../../core/geometry";
import type { GlobalPoint, Vector } from "../../core/geometry";
import type { IShape } from "../interfaces/shape";

import { Circle } from "./variants/circle";
import type { BoundingRect } from "./variants/simple/boundingRect";

export interface SelectionResizeHandle {
    point: GlobalPoint;
    resizePoint: number;
    scaleCircleRadius: boolean;
}

export function getCircleResizeTargetPoint(
    shape: Circle,
    cornerPoint: GlobalPoint,
    startRadius: number,
    pointerDelta: Vector,
    direction: GlobalPoint,
): GlobalPoint {
    const radius = Math.max(Number.EPSILON, startRadius + pointerDelta.x * direction.x + pointerDelta.y * direction.y);
    const cornerX = Math.sign(cornerPoint.x - shape.center.x);
    const cornerY = Math.sign(cornerPoint.y - shape.center.y);
    return toGP(shape.center.x + cornerX * radius, shape.center.y + cornerY * radius);
}

export function getSelectionResizeHandleDirection(shape: IShape, handle: SelectionResizeHandle): GlobalPoint {
    if (handle.scaleCircleRadius && shape instanceof Circle) {
        if (shape.viewingAngle !== null && shape.viewingAngle < Math.PI * 2) {
            const bounds = shape.getSelectionBounds();
            const centerX = (bounds.topLeft.x + bounds.botRight.x) / 2;
            return toGP(handle.point.x < centerX ? -1 : 1, 0);
        }

        const x = handle.point.x - shape.center.x;
        const y = handle.point.y - shape.center.y;
        const length = Math.hypot(x, y);
        if (length > 0) return toGP(x / length, y / length);
    }

    const bounds = shape.getAABB();
    const centerX = (bounds.topLeft.x + bounds.botRight.x) / 2;
    return toGP(handle.point.x < centerX ? -1 : 1, 0);
}

export function getSelectionBounds(shape: IShape): BoundingRect {
    return shape instanceof Circle ? shape.getSelectionBounds() : shape.getAABB();
}

export function getSelectionResizeHandles(shape: IShape): SelectionResizeHandle[] {
    if (shape instanceof Circle) {
        if (shape.viewingAngle !== null && shape.viewingAngle < Math.PI * 2) {
            const bounds = shape.getSelectionBounds();
            const middleY = (bounds.topLeft.y + bounds.botRight.y) / 2;
            return [
                {
                    point: toGP(bounds.topLeft.x, middleY),
                    resizePoint: 0,
                    scaleCircleRadius: true,
                },
                {
                    point: toGP(bounds.botRight.x, middleY),
                    resizePoint: 0,
                    scaleCircleRadius: true,
                },
            ];
        }

        const angles =
            shape.viewingAngle === null || shape.viewingAngle >= Math.PI * 2
                ? [0, Math.PI]
                : [shape.angle - shape.viewingAngle / 2, shape.angle + shape.viewingAngle / 2];
        const radius = shape.ignoreZoomSize ? l2gz(shape.r) : shape.r;

        return angles
            .map((angle) => ({
                point: toGP(shape.center.x + radius * Math.cos(angle), shape.center.y + radius * Math.sin(angle)),
                resizePoint: 0,
                scaleCircleRadius: true,
            }))
            .sort((first, second) => first.point.x - second.point.x);
    }

    let points = shape.points;
    if (points.length < 2) {
        shape.updatePoints();
        points = shape.points;
    }
    if (points.length < 2) return [];

    let leftIndex = 0;
    let rightIndex = 0;
    for (let index = 1; index < points.length; index++) {
        if (points[index]![0] < points[leftIndex]![0]) leftIndex = index;
        if (points[index]![0] > points[rightIndex]![0]) rightIndex = index;
    }

    const bounds = shape.getAABB();
    const middleY = (bounds.topLeft.y + bounds.botRight.y) / 2;

    return [...new Set([leftIndex, rightIndex])]
        .map((resizePoint) => ({
            point: toGP(resizePoint === leftIndex ? bounds.topLeft.x : bounds.botRight.x, middleY),
            resizePoint,
            scaleCircleRadius: false,
        }))
        .sort((first, second) => first.point.x - second.point.x);
}
