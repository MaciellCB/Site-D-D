import { describe, expect, it } from "vitest";

import { GridType } from "../../../src/core/grid";
import {
    costInFeetAndMeters,
    hexMovementCost,
    movementCost,
    movementPathCells,
    parseSpeedToSceneUnits,
    speedBudget,
    squareMovementCost,
} from "../../../src/game/tools/variants/movementCost";

describe("movement cost, diagonal 5e", () => {
    it("reta custa uma casa por casa", () => {
        expect(squareMovementCost(6, 0, 5)).toEqual({ cells: 6, diagonals: 0, straights: 6, cost: 30 });
        expect(squareMovementCost(0, -4, 5).cost).toBe(20);
        expect(squareMovementCost(0, 0, 5).cost).toBe(0);
    });

    it("diagonal alterna 5 e 10 pes em grid de 5 pes", () => {
        expect(squareMovementCost(1, 1, 5).cost).toBe(5);
        expect(squareMovementCost(2, 2, 5).cost).toBe(15);
        expect(squareMovementCost(3, 3, 5).cost).toBe(20);
        expect(squareMovementCost(4, 4, 5).cost).toBe(30);
        expect(squareMovementCost(6, 6, 5).cost).toBe(45);
    });

    it("mistura diagonal e reta", () => {
        // 2 diagonais (5 + 10) e 2 retas (5 + 5).
        expect(squareMovementCost(4, 2, 5)).toEqual({ cells: 4, diagonals: 2, straights: 2, cost: 25 });
        expect(squareMovementCost(-4, -2, 5).cost).toBe(25);
        expect(squareMovementCost(2, -4, 5).cost).toBe(25);
    });

    it("respeita a unidade da cena em metros", () => {
        // Casa de 1,5 m: 2 diagonais custam 1,5 + 3.
        expect(squareMovementCost(2, 2, 1.5).cost).toBeCloseTo(4.5);
        expect(movementCost({ q: 2, r: 2 }, GridType.Square, 1.5).cost).toBeCloseTo(4.5);
    });

    it("hex cobra uma casa por casa, sem regra de diagonal", () => {
        expect(hexMovementCost(3, 0, 5)).toEqual({ cells: 3, diagonals: 0, straights: 3, cost: 15 });
        expect(hexMovementCost(2, -1, 5).cells).toBe(2);
        expect(movementCost({ q: 1, r: 1 }, GridType.PointyHex, 5).cost).toBe(10);
    });

    it("caminho casa a casa chega no destino com o numero de casas do custo", () => {
        const path = movementPathCells({ q: 0, r: 0 }, { q: 4, r: 2 }, GridType.Square);
        expect(path[0]).toEqual({ q: 0, r: 0 });
        expect(path.at(-1)).toEqual({ q: 4, r: 2 });
        expect(path.length - 1).toBe(squareMovementCost(4, 2, 5).cells);
        for (let i = 1; i < path.length; i++) {
            expect(Math.abs(path[i]!.q - path[i - 1]!.q)).toBeLessThanOrEqual(1);
            expect(Math.abs(path[i]!.r - path[i - 1]!.r)).toBeLessThanOrEqual(1);
        }
        expect(movementPathCells({ q: 2, r: 3 }, { q: 0, r: 0 }, GridType.Square)).toEqual([{ q: 2, r: 3 }]);
    });

    it("caminho hex chega no destino", () => {
        const path = movementPathCells({ q: 0, r: 0 }, { q: 3, r: -1 }, GridType.FlatHex);
        expect(path[0]).toEqual({ q: 0, r: 0 });
        expect(path.at(-1)).toEqual({ q: 3, r: -1 });
        expect(path.length - 1).toBe(hexMovementCost(3, -1, 5).cells);
    });
});

describe("movement cost, unidades e deslocamento", () => {
    it("converte pes e metros dos dois lados", () => {
        expect(costInFeetAndMeters(30, "ft")).toEqual({ feet: 30, meters: 30 * 0.3048 });
        const metric = costInFeetAndMeters(9, "m");
        expect(metric.meters).toBe(9);
        expect(metric.feet).toBeCloseTo(29.5276, 3);
    });

    it("le deslocamento numero, texto com unidade e rejeita lixo", () => {
        expect(parseSpeedToSceneUnits(30, "ft")).toBe(30);
        expect(parseSpeedToSceneUnits("30 ft", "ft")).toBe(30);
        expect(parseSpeedToSceneUnits("9m", "ft")).toBeCloseTo(29.5276, 3);
        expect(parseSpeedToSceneUnits("9 metros", "m")).toBe(9);
        expect(parseSpeedToSceneUnits("9,5 m", "m")).toBe(9.5);
        expect(parseSpeedToSceneUnits(9, "m")).toBe(9);
        expect(parseSpeedToSceneUnits(undefined, "ft")).toBeUndefined();
        expect(parseSpeedToSceneUnits("rapido", "ft")).toBeUndefined();
        expect(parseSpeedToSceneUnits(0, "ft")).toBeUndefined();
        expect(parseSpeedToSceneUnits(-5, "ft")).toBeUndefined();
    });

    it("orcamento informa resto e excesso sem travar", () => {
        expect(speedBudget(0, 20, 30)).toEqual({
            spentBefore: 0,
            cost: 20,
            total: 20,
            speed: 30,
            remaining: 10,
            over: false,
        });
        const over = speedBudget(25, 10, 30);
        expect(over.total).toBe(35);
        expect(over.remaining).toBe(-5);
        expect(over.over).toBe(true);
        const unknown = speedBudget(0, 50, undefined);
        expect(unknown.remaining).toBeUndefined();
        expect(unknown.over).toBe(false);
    });
});
