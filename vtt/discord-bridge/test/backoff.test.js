import { test } from "node:test";
import assert from "node:assert/strict";

import { backoffDelayMs } from "../src/backoff.js";

test("sem variacao, a espera dobra a cada tentativa e respeita o teto", () => {
    const semJitter = { jitterRatio: 0 };
    assert.equal(backoffDelayMs(0, semJitter), 1000);
    assert.equal(backoffDelayMs(1, semJitter), 2000);
    assert.equal(backoffDelayMs(2, semJitter), 4000);
    assert.equal(backoffDelayMs(3, semJitter), 8000);
    assert.equal(backoffDelayMs(20, semJitter), 60000);
});

test("com variacao, fica dentro de mais ou menos 20 por cento", () => {
    assert.equal(backoffDelayMs(2, { random: () => 0 }), 3200);
    assert.equal(backoffDelayMs(2, { random: () => 1 }), 4800);
    assert.equal(backoffDelayMs(2, { random: () => 0.5 }), 4000);
});

test("tentativa torta vira a primeira espera", () => {
    assert.equal(backoffDelayMs(-3, { jitterRatio: 0 }), 1000);
    assert.equal(backoffDelayMs(undefined, { jitterRatio: 0 }), 1000);
});
