import { toGP } from "../../../core/geometry";
import type { GlobalPoint } from "../../../core/geometry";
import type { IShape } from "../../interfaces/shape";
import { LayerName } from "../../models/floor";
import { Circle } from "../../shapes/variants/circle";
import { Polygon } from "../../shapes/variants/polygon";
import { Rect } from "../../shapes/variants/rect";
import type { Tracker } from "../../systems/trackers/models";

// Geometria pura da area de magia, separada da ferramenta para poder
// testar quem esta dentro sem montar o canvas. Borda conta como dentro.
export type SpellAreaGeometry =
    | { kind: "circle"; center: GlobalPoint; radius: number }
    | { kind: "cone"; center: GlobalPoint; radius: number; angle: number; viewingAngle: number }
    | { kind: "square"; center: GlobalPoint; width: number; height: number; angle: number }
    | { kind: "polygon"; center: GlobalPoint; vertices: GlobalPoint[]; angle: number };

export interface TokenBounds {
    x: number;
    y: number;
    w: number;
    h: number;
}

const EPSILON = 1e-6;

function angleDifference(a: number, b: number): number {
    return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

function rotate(point: GlobalPoint, center: GlobalPoint, angle: number): GlobalPoint {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return toGP(center.x + dx * cos - dy * sin, center.y + dx * sin + dy * cos);
}

export function pointInSpellArea(area: SpellAreaGeometry, point: GlobalPoint): boolean {
    switch (area.kind) {
        case "circle": {
            const dx = point.x - area.center.x;
            const dy = point.y - area.center.y;
            return dx * dx + dy * dy <= area.radius * area.radius + EPSILON;
        }
        case "cone": {
            const dx = point.x - area.center.x;
            const dy = point.y - area.center.y;
            if (dx * dx + dy * dy > area.radius * area.radius + EPSILON) return false;
            if (dx === 0 && dy === 0) return true;
            if (area.viewingAngle >= Math.PI * 2) return true;
            return Math.abs(angleDifference(Math.atan2(dy, dx), area.angle)) <= area.viewingAngle / 2 + EPSILON;
        }
        case "square": {
            const local = area.angle === 0 ? point : rotate(point, area.center, -area.angle);
            return (
                Math.abs(local.x - area.center.x) <= area.width / 2 + EPSILON &&
                Math.abs(local.y - area.center.y) <= area.height / 2 + EPSILON
            );
        }
        case "polygon": {
            const local = area.angle === 0 ? point : rotate(point, area.center, -area.angle);
            let inside = false;
            const vertices = area.vertices;
            for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
                const current = vertices[i]!;
                const previous = vertices[j]!;
                if (
                    current.y > local.y !== previous.y > local.y &&
                    local.x < ((previous.x - current.x) * (local.y - current.y)) / (previous.y - current.y) + current.x
                ) {
                    inside = !inside;
                }
            }
            return inside;
        }
    }
}

// Token conta como pego se o centro ou um ponto interno da base dele
// estiver na area. Os pontos de canto e borda entram recuados alguns
// pixels para token vizinho encostado na borda nao contar como
// atingido, mas token grande parcialmente coberto contar.
export function tokenInSpellArea(area: SpellAreaGeometry, bounds: TokenBounds): boolean {
    const inset = Math.min(8, Math.min(bounds.w, bounds.h) * 0.15);
    const fractionsX = bounds.w > 0 ? [inset / bounds.w, 0.5, 1 - inset / bounds.w] : [0.5];
    const fractionsY = bounds.h > 0 ? [inset / bounds.h, 0.5, 1 - inset / bounds.h] : [0.5];
    for (const fx of fractionsX) {
        for (const fy of fractionsY) {
            const point = toGP(bounds.x + bounds.w * fx, bounds.y + bounds.h * fy);
            if (pointInSpellArea(area, point)) return true;
        }
    }
    return false;
}

export function spellAreaGeometryFromShape(shape: IShape): SpellAreaGeometry | undefined {
    if (shape instanceof Circle) {
        if (shape.viewingAngle !== null && shape.viewingAngle < Math.PI * 2) {
            return {
                kind: "cone",
                center: shape.center,
                radius: shape.r,
                angle: shape.angle,
                viewingAngle: shape.viewingAngle,
            };
        }
        return { kind: "circle", center: shape.center, radius: shape.r };
    }
    if (shape instanceof Rect) {
        return { kind: "square", center: shape.center, width: shape.w, height: shape.h, angle: shape.angle };
    }
    if (shape instanceof Polygon) {
        return { kind: "polygon", center: shape.center, vertices: shape.vertices, angle: shape.angle };
    }
    return undefined;
}

// Quem olha e mestre de verdade ve tudo, inclusive camada do mestre e
// token invisivel. Player (e mestre fingindo ser player) nao ve camada
// do mestre, e token invisivel so aparece para quem tem acesso de visao
// a ele, igual ao desenho da camada.
export function isTokenVisibleToViewer(options: {
    layerName: LayerName | undefined;
    isInvisible: boolean;
    isDm: boolean;
    isFakePlayer: boolean;
    hasVisionAccess: boolean;
}): boolean {
    if (options.isDm && !options.isFakePlayer) return true;
    if (options.layerName === LayerName.Dm) return false;
    if (options.isInvisible && !options.hasVisionAccess) return false;
    return true;
}

// HP de tracker so quando o nome diz que e HP. Sem isso, aplicar dano
// poderia mexer num contador qualquer do token.
export function pickHpTracker(trackers: readonly Tracker[]): Tracker | undefined {
    return trackers.find((tracker) => /hp|vida|pv|health/i.test(tracker.name));
}

// HP aparece para quem olha se o tracker esta visivel, se e o mestre de
// verdade ou se a pessoa tem acesso de visao ao token (dono dele).
export function isHpVisibleToViewer(options: {
    trackerVisible: boolean;
    isDm: boolean;
    isFakePlayer: boolean;
    hasVisionAccess: boolean;
}): boolean {
    if (options.isDm && !options.isFakePlayer) return true;
    return options.trackerVisible || options.hasVisionAccess;
}

export function applyHpToValue(value: number, maxValue: number, kind: "damage" | "heal", amount: number): number {
    if (kind === "damage") return Math.max(0, value - amount);
    const healed = value + amount;
    return maxValue > 0 ? Math.min(maxValue, healed) : healed;
}
