import { GridType } from "../../../core/grid";
import type { AxialCoords } from "../../../core/grid/types";

// Custo de movimento no grid, regra de diagonal do D&D 5e: a primeira
// diagonal custa uma casa, a segunda custa duas, a terceira uma, e
// assim por diante. Casa reta sempre custa uma casa. O custo sai na
// unidade configurada da cena (unitSize por casa, ex.: 5 ft ou 1,5 m).
export interface MovementCost {
    cells: number;
    diagonals: number;
    straights: number;
    // Custo total na unidade da cena.
    cost: number;
}

export function squareMovementCost(dx: number, dy: number, unitSize: number): MovementCost {
    const diagonals = Math.min(Math.abs(dx), Math.abs(dy));
    const straights = Math.abs(Math.abs(dx) - Math.abs(dy));
    const diagonalCost = diagonals + Math.floor(diagonals / 2);
    return {
        cells: diagonals + straights,
        diagonals,
        straights,
        cost: (straights + diagonalCost) * unitSize,
    };
}

export function hexMovementCost(dq: number, dr: number, unitSize: number): MovementCost {
    const cells = (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
    return { cells, diagonals: 0, straights: cells, cost: cells * unitSize };
}

export function movementCost(delta: AxialCoords, gridType: GridType, unitSize: number): MovementCost {
    if (gridType === GridType.Square) return squareMovementCost(delta.q, delta.r, unitSize);
    return hexMovementCost(delta.q, delta.r, unitSize);
}

// Caminho casa a casa da origem ao destino, incluindo as duas pontas.
// No quadrado vai de diagonal ate alinhar e depois reto, que e um
// caminho de custo minimo pela regra acima em qualquer ordem.
export function movementPathCells(start: AxialCoords, delta: AxialCoords, gridType: GridType): AxialCoords[] {
    if (gridType !== GridType.Square) {
        const steps = hexMovementCost(delta.q, delta.r, 1).cells;
        if (steps === 0) return [start];
        const cells: AxialCoords[] = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            cells.push(axialRoundLerp(start, delta, t));
        }
        return cells.filter((cell, i) => i === 0 || cell.q !== cells[i - 1]!.q || cell.r !== cells[i - 1]!.r);
    }

    const cells: AxialCoords[] = [{ ...start }];
    let { q, r } = start;
    let remainingQ = delta.q;
    let remainingR = delta.r;
    while (remainingQ !== 0 && remainingR !== 0) {
        const stepQ = Math.sign(remainingQ);
        const stepR = Math.sign(remainingR);
        q += stepQ;
        r += stepR;
        remainingQ -= stepQ;
        remainingR -= stepR;
        cells.push({ q, r });
    }
    while (remainingQ !== 0) {
        const stepQ = Math.sign(remainingQ);
        q += stepQ;
        remainingQ -= stepQ;
        cells.push({ q, r });
    }
    while (remainingR !== 0) {
        const stepR = Math.sign(remainingR);
        r += stepR;
        remainingR -= stepR;
        cells.push({ q, r });
    }
    return cells;
}

function axialRoundLerp(start: AxialCoords, delta: AxialCoords, t: number): AxialCoords {
    const q = start.q + delta.q * t;
    const r = start.r + delta.r * t;
    const s = -q - r;
    let rq = Math.round(q);
    let rr = Math.round(r);
    const rs = Math.round(s);
    const dq = Math.abs(rq - q);
    const dr = Math.abs(rr - r);
    const ds = Math.abs(rs - s);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return { q: rq, r: rr };
}

// A unidade da cena e metro quando configurada assim; qualquer outra
// coisa segue a convencao da ferramenta de magia e conta como pe.
export function isMetricUnit(unit: string): boolean {
    return ["m", "meter", "meters", "metre", "metres", "metro", "metros"].includes(unit.trim().toLowerCase());
}

export function costInFeetAndMeters(cost: number, sceneUnit: string): { feet: number; meters: number } {
    if (isMetricUnit(sceneUnit)) return { feet: cost / 0.3048, meters: cost };
    return { feet: cost, meters: cost * 0.3048 };
}

// Deslocamento informado pela ficha ou por tracker. Numero puro conta
// na unidade da cena; texto com unidade ("9m", "30 ft", "9 metros")
// converte para a unidade da cena. Sem valor legivel, undefined.
export function parseSpeedToSceneUnits(raw: unknown, sceneUnit: string): number | undefined {
    let value: number;
    let unit: string | undefined;
    if (typeof raw === "number") {
        value = raw;
    } else if (typeof raw === "string") {
        const match = /([\d]+(?:[.,][\d]+)?)\s*(m|metros?|ft|pés|pes|feet|foot)?/i.exec(raw.trim());
        if (match === null) return undefined;
        value = Number.parseFloat(match[1]!.replace(",", "."));
        unit = match[2]?.toLowerCase();
    } else {
        return undefined;
    }
    if (!Number.isFinite(value) || value <= 0) return undefined;
    if (unit === undefined) return value;

    const valueIsMetric = unit.startsWith("m");
    const sceneIsMetric = isMetricUnit(sceneUnit);
    if (valueIsMetric === sceneIsMetric) return value;
    return valueIsMetric ? value / 0.3048 : value * 0.3048;
}

export interface SpeedBudget {
    spentBefore: number;
    cost: number;
    total: number;
    speed: number | undefined;
    remaining: number | undefined;
    over: boolean;
}

// So informa, nunca trava: passar do deslocamento vira aviso visual.
export function speedBudget(spentBefore: number, cost: number, speed: number | undefined): SpeedBudget {
    const total = spentBefore + cost;
    return {
        spentBefore,
        cost,
        total,
        speed,
        remaining: speed === undefined ? undefined : speed - total,
        over: speed !== undefined && total > speed,
    };
}
