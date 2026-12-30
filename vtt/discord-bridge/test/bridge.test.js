import { test } from "node:test";
import assert from "node:assert/strict";

import { loadConfig } from "../src/config.js";
import { createBridge } from "../src/bridge.js";
import { createFakeTimers } from "./fakeTimers.js";

const config = loadConfig({
    DISCORD_BOT_TOKEN: "token-de-teste",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
    VTT_BASE_URL: "http://localhost:8000",
    VTT_ROOM: "pedro/minha-mesa",
    DISCORD_BRIDGE_SECRET: "segredo-de-teste-bem-longo-123456",
});

function montar(fetchImpl, opcoes = {}) {
    const timers = createFakeTimers();
    const avisos = [];
    const bridge = createBridge({
        config,
        fetchImpl,
        logger: { warn: (m) => avisos.push(m), log: () => {} },
        timers: {
            setIntervalImpl: timers.setIntervalImpl,
            clearIntervalImpl: timers.clearIntervalImpl,
            setTimeoutImpl: timers.setTimeoutImpl,
            clearTimeoutImpl: timers.clearTimeoutImpl,
        },
        ...opcoes,
    });
    return { bridge, timers, avisos };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("evento falso de falando vira POST com heartbeat e depois speaking false", async () => {
    const corpos = [];
    const { bridge, timers } = montar(async (url, opcoes) => {
        corpos.push(JSON.parse(opcoes.body));
        return { status: 200, text: async () => '{"ok":true}' };
    });

    bridge.speakingStarted("111", "ana");
    await tick();
    timers.advance(4000); // dois heartbeats
    await tick();
    bridge.speakingEnded("111");
    timers.advance(350); // debounce
    await tick();

    assert.deepEqual(
        corpos.map((c) => c.speaking),
        [true, true, true, false],
    );
    assert.ok(corpos.every((c) => c.room === "pedro/minha-mesa" && c.discordUserId === "111"));
});

test("404 repetido avisa uma vez so a cada 30 s, sem segredo no log", async () => {
    let instante = 0;
    const { bridge, timers, avisos } = montar(
        async () => ({ status: 404, text: async () => '{"ok":false}' }),
        { agora: () => instante },
    );

    bridge.speakingStarted("111", "ana");
    await tick();
    timers.advance(10000); // varios heartbeats recusados
    await tick();
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /404/);
    assert.ok(!avisos[0].includes(config.secret));

    instante += 31000;
    timers.advance(2000);
    await tick();
    assert.equal(avisos.length, 2);
});

test("VTT fora do ar avisa com freio e nao derruba a ponte", async () => {
    const { bridge, timers, avisos } = montar(async () => {
        throw new TypeError("fetch failed");
    });

    bridge.speakingStarted("111");
    await tick();
    timers.advance(6000);
    await tick();
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /Nao consegui falar com o VTT/);
    assert.ok(bridge.isSpeaking("111"));
});

test("stopAll na saida manda speaking false de quem estava falando", async () => {
    const corpos = [];
    const { bridge } = montar(async (url, opcoes) => {
        corpos.push(JSON.parse(opcoes.body));
        return { status: 200, text: async () => "" };
    });

    bridge.speakingStarted("111", "ana");
    bridge.speakingStarted("222", "bruno");
    await tick();
    await bridge.stopAll();

    const falsos = corpos.filter((c) => c.speaking === false);
    assert.deepEqual(falsos.map((c) => c.discordUserId).sort(), ["111", "222"]);
});

test("cargos da pessoa vao no POST para o VTT identificar pelo cargo", async () => {
    const corpos = [];
    const { bridge } = montar(async (url, opcoes) => {
        corpos.push(JSON.parse(opcoes.body));
        return { status: 200, text: async () => '{"ok":true}' };
    });
    bridge.speakingStarted("111", "ana", [{ id: "234567890123456789", color: "#a855f7" }]);
    await tick();
    assert.deepEqual(corpos[0].discordRoleIds, ["234567890123456789"]);
    assert.deepEqual(corpos[0].discordRoleColors, { "234567890123456789": "#a855f7" });
    bridge.setRoles("111", [{ id: "345678901234567890" }]);
    await tick();
    assert.deepEqual(corpos[1].discordRoleIds, ["345678901234567890"]);
    assert.equal(corpos[1].discordRoleColors, undefined);
});
