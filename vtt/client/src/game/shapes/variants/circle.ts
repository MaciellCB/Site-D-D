import { g2lz, l2gz } from "../../../core/conversions";
import { addP, subtractP, toArrayP, toGP, Vector } from "../../../core/geometry";
import type { GlobalPoint } from "../../../core/geometry";
import type { GlobalId, LocalId } from "../../../core/id";
import { getColour } from "../../colour";
import type { IShape } from "../../interfaces/shape";
import { getProperties } from "../../systems/properties/state";
import type { ShapeProperties } from "../../systems/properties/types";
import { Shape } from "../shape";
import type { CircleCompactCore, CompactShapeCore } from "../transformations";
import type { SHAPE_TYPE } from "../types";

import { BoundingRect } from "./simple/boundingRect";

export class Circle extends Shape implements IShape {
    private static readonly FULL_CIRCLE = Math.PI * 2;

    type: SHAPE_TYPE = "circle";
    private _r: number;
    // circle if 360 otherwise a cone
    viewingAngle: number | null; // Do not confuse with angle, which is the direction!

    constructor(
        center: GlobalPoint,
        r: number,
        options?: {
            viewingAngle?: number;
            id?: LocalId;
            uuid?: GlobalId;
            strokeWidth?: number;
            isSnappable?: boolean;
        },
        properties?: Partial<ShapeProperties>,
    ) {
        super(center, options, properties);
        this._r = r || 1;
        this._center = this.__center();
        this.viewingAngle = options?.viewingAngle ?? null;
    }

    get r(): number {
        return this._r;
    }

    set r(r: number) {
        if (r > 0) {
            this._r = r;
            this.invalidatePoints();
        }
    }

    readonly isClosed = true;

    asCompact(): CircleCompactCore {
        return { radius: this.r, viewing_angle: this.viewingAngle };
    }

    fromCompact(core: CompactShapeCore, subShape: CircleCompactCore): void {
        super.fromCompact(core, subShape);
        this.r = subShape.radius;
        this.viewingAngle = subShape.viewing_angle;
    }

    getBoundingBox(): BoundingRect {
        const r = this.ignoreZoomSize ? l2gz(this.r) : this.r;
        return new BoundingRect(toGP(this.refPoint.x - r, this.refPoint.y - r), r * 2, r * 2);
    }

    getSelectionBounds(): BoundingRect {
        if (this.viewingAngle === null || this.viewingAngle >= Circle.FULL_CIRCLE) return this.getBoundingBox();

        const sweep = this.viewingAngle;
        const radius = this.ignoreZoomSize ? l2gz(this.r) : this.r;
        const startAngle = this.angle - sweep / 2;
        const angles = [startAngle, startAngle + sweep];

        for (const cardinalAngle of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
            const offset =
                (((cardinalAngle - startAngle) % Circle.FULL_CIRCLE) + Circle.FULL_CIRCLE) % Circle.FULL_CIRCLE;
            if (offset <= sweep) angles.push(cardinalAngle);
        }

        const points = [
            this.center,
            ...angles.map((angle) =>
                toGP(this.center.x + radius * Math.cos(angle), this.center.y + radius * Math.sin(angle)),
            ),
        ];
        const xValues = points.map(({ x }) => x);
        const yValues = points.map(({ y }) => y);
        const minX = Math.min(...xValues);
        const maxX = Math.max(...xValues);
        const minY = Math.min(...yValues);
        const maxY = Math.max(...yValues);

        return new BoundingRect(toGP(minX, minY), maxX - minX, maxY - minY);
    }

    override drawSelection(ctx: CanvasRenderingContext2D): void {
        const isSector = this.viewingAngle !== null && this.viewingAngle < Circle.FULL_CIRCLE;
        super.drawSelection(ctx, !isSector);
    }

    updatePoints(): void {
        const ps = [];
        const r = this.r;
        const k = 0.75 / r;
        const N = Math.ceil(Math.PI / Math.sqrt(2 * k));
        const double_pi = Math.PI * 2;
        for (let i = 0; i < double_pi; i += double_pi / N) {
            ps.push(toArrayP(addP(this.center, new Vector(r * Math.cos(i), r * Math.sin(i)))));
        }
        this._shadowPoints = ps;
        this._points = this.getBoundingBox().points;
    }

    draw(ctx: CanvasRenderingContext2D, lightRevealRender: boolean): void {
        super.draw(ctx, lightRevealRender);
        const props = getProperties(this.id)!;
        ctx.beginPath();

        if (!lightRevealRender) {
            ctx.fillStyle = getColour(props.fillColour, this.id);
        }

        this.drawArc(ctx, this.ignoreZoomSize ? this.r : g2lz(this.r));
        ctx.fill();

        if (!lightRevealRender) {
            if (props.strokeColour[0] !== "rgba(0, 0, 0, 0)") {
                const ogOperation = ctx.globalCompositeOperation;
                if (this.options.borderOperation !== undefined)
                    ctx.globalCompositeOperation = this.options.borderOperation;
                ctx.beginPath();
                ctx.lineWidth = this.ignoreZoomSize ? this.strokeWidth : g2lz(this.strokeWidth);
                ctx.strokeStyle = getColour(props.strokeColour[0]!, this.id);
                // Inset the border with - borderWidth / 2
                // Slight imperfection added to account for zoom subpixel differences
                const r = this.r - this.strokeWidth / 2.5;
                this.drawArc(ctx, Math.max(this.strokeWidth / 2, this.ignoreZoomSize ? r : g2lz(r)));
                ctx.stroke();
                ctx.globalCompositeOperation = ogOperation;
            }
        }

        super.drawPost(ctx, lightRevealRender);
    }

    private drawArc(ctx: CanvasRenderingContext2D, r: number): void {
        const vAngle = this.viewingAngle ?? 2 * Math.PI;

        const angleA = vAngle === 2 * Math.PI ? 0 : -vAngle / 2;
        const angleB = vAngle === 2 * Math.PI ? Math.PI * 2 : vAngle / 2;

        if (vAngle < 2 * Math.PI) {
            ctx.moveTo(0, 0);
            ctx.lineTo(r * Math.cos(angleA), r * Math.sin(angleA));
        }
        ctx.arc(0, 0, r, angleA, angleB);
        if (vAngle < 2 * Math.PI) {
            ctx.lineTo(0, 0);
        }
    }

    contains(point: GlobalPoint): boolean {
        const r = this.ignoreZoomSize ? l2gz(this.r) : this.r;
        const dx = point.x - this.refPoint.x;
        const dy = point.y - this.refPoint.y;
        if (dx ** 2 + dy ** 2 >= r ** 2) return false;
        if (this.viewingAngle === null || this.viewingAngle >= Math.PI * 2 || (dx === 0 && dy === 0)) return true;

        const pointAngle = Math.atan2(dy, dx);
        const angleDifference = Math.atan2(Math.sin(pointAngle - this.angle), Math.cos(pointAngle - this.angle));
        return Math.abs(angleDifference) <= this.viewingAngle / 2;
    }

    __center(): GlobalPoint {
        return this.refPoint;
    }

    get center(): GlobalPoint {
        return this._center;
    }

    set center(centerPoint: GlobalPoint) {
        this.refPoint = centerPoint;
    }

    visibleInCanvas(max: { w: number; h: number }, options: { includeAuras: boolean }): boolean {
        if (super.visibleInCanvas(max, options)) return true;
        return this.getBoundingBox().visibleInCanvas(max);
    }

    resize(resizePoint: number, point: GlobalPoint): number {
        const diff = subtractP(point, this.refPoint);
        this.r = Math.sqrt(Math.pow(diff.length(), 2) / 2);
        return resizePoint;
    }
}
