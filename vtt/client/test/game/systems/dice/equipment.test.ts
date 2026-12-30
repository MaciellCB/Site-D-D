import { describe, expect, it } from "vitest";

import { criticalExpression } from "../../../../src/game/systems/dice/equipment";

describe("expressao de dano critico dos equipados", () => {
    it("multiplica os dados e soma o bonus de critico uma vez", () => {
        expect(criticalExpression("1d8+3", 2, 5)).toBe("2d8+3+5");
        expect(criticalExpression("2d6+1d4-1", 2, 0)).toBe("4d6+2d4-1");
        expect(criticalExpression("d10+2", 3, -2)).toBe("3d10+2-2");
    });

    it("sem dado ou com expressao invalida nao inventa critico", () => {
        expect(criticalExpression("5", 2, 5)).toBeUndefined();
        expect(criticalExpression("1d8; alert(1)", 2, 5)).toBeUndefined();
        expect(criticalExpression("1d8", 0, 5)).toBeUndefined();
    });
});
