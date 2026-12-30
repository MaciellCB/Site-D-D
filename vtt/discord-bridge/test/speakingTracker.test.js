import { test } from "node:test";
import assert from "node:assert/strict";

import { createSpeakingTracker } from "../src/speakingTracker.js";
import { createFakeTimers } from "./fakeTimers.js";

function montar(opcoes = {}) {
    const timers = createFakeTimers();
    const eventos = [];
    const tracker = createSpeakingTracker({
        heartbeatMs: 2000,
        endDebounceMs: 350,
        onEvent: (evento) => eventos.push({ ...evento }),
        setIntervalImpl: timers.setIntervalImpl,
        clearIntervalImpl: timers.clearIntervalImpl,
        setTimeoutImpl: timers.setTimeoutImpl,
        clearTimeoutImpl: timers.clearTimeoutImpl,
        ...opcoes,
    });
    return { tracker, eventos, timers };
}

test("start avisa na hora e repete o heartbeat a cada 2 s enquanto fala", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111", "pedro.mestre");
    assert.deepEqual(eventos, [{ discordUserId: "111", speaking: true, discordUsername: "pedro.mestre" }]);

    timers.advance(6000);
    assert.equal(eventos.length, 4); // inicial + 3 heartbeats
    assert.ok(eventos.every((e) => e.speaking === true));
    assert.ok(tracker.isSpeaking("111"));
});

test("end espera o debounce e manda speaking false uma vez so", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111");
    tracker.end("111");
    timers.advance(349);
    assert.equal(eventos.length, 1);
    timers.advance(1);
    assert.deepEqual(eventos[1], { discordUserId: "111", speaking: false });
    assert.ok(!tracker.isSpeaking("111"));

    // Heartbeat parou junto: nada mais e enviado.
    timers.advance(10000);
    assert.equal(eventos.length, 2);
    assert.equal(timers.pendingCount(), 0);
});

test("voltar a falar dentro do debounce nao pisca: nenhum false no meio", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111");
    timers.advance(2000); // um heartbeat
    tracker.end("111");
    timers.advance(200); // pausa curta entre palavras
    tracker.start("111"); // voltou a falar
    timers.advance(2000); // heartbeat seguinte
    assert.ok(eventos.every((e) => e.speaking === true));
    assert.equal(eventos.length, 3); // inicial + 2 heartbeats
});

test("start repetido nao duplica aviso nem heartbeat", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111");
    tracker.start("111");
    tracker.start("111");
    timers.advance(2000);
    assert.equal(eventos.length, 2);
});

test("end de quem nao estava falando nao manda nada", () => {
    const { tracker, eventos, timers } = montar();
    tracker.end("999");
    timers.advance(5000);
    assert.deepEqual(eventos, []);
});

test("pessoas diferentes tem estados independentes", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111", "ana");
    tracker.start("222", "bruno");
    tracker.end("111");
    timers.advance(350);
    assert.deepEqual(tracker.speakingUserIds(), ["222"]);
    timers.advance(2000);
    const doBruno = eventos.filter((e) => e.discordUserId === "222");
    assert.ok(doBruno.length >= 2 && doBruno.every((e) => e.speaking));
});

test("nome que chega depois entra nos proximos heartbeats", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111"); // ainda sem nome
    tracker.setUsername("111", "pedro.mestre");
    timers.advance(2000);
    assert.equal(eventos[0].discordUsername, undefined);
    assert.equal(eventos[1].discordUsername, "pedro.mestre");
});

test("stopAll manda speaking false de todo mundo e limpa os timers", async () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111", "ana");
    tracker.start("222", "bruno");
    tracker.end("222"); // parada agendada, ainda conta como falando
    await tracker.stopAll();

    const falsos = eventos.filter((e) => e.speaking === false);
    assert.equal(falsos.length, 2);
    assert.deepEqual(tracker.speakingUserIds(), []);
    timers.advance(10000);
    assert.equal(eventos.filter((e) => e.speaking === false).length, 2);
    assert.equal(timers.pendingCount(), 0);
});

test("debounce zero confirma a parada na hora", () => {
    const { tracker, eventos } = montar({ endDebounceMs: 0 });
    tracker.start("111");
    tracker.end("111");
    assert.deepEqual(eventos.map((e) => e.speaking), [true, false]);
});

test("erro no onEvent nao derruba a maquina de estado", async () => {
    const timers = createFakeTimers();
    let chamadas = 0;
    const tracker = createSpeakingTracker({
        heartbeatMs: 2000,
        endDebounceMs: 0,
        onEvent: () => {
            chamadas += 1;
            throw new Error("falha falsa de envio");
        },
        setIntervalImpl: timers.setIntervalImpl,
        clearIntervalImpl: timers.clearIntervalImpl,
        setTimeoutImpl: timers.setTimeoutImpl,
        clearTimeoutImpl: timers.clearTimeoutImpl,
    });
    tracker.start("111");
    timers.advance(2000);
    tracker.end("111");
    await tracker.stopAll();
    assert.equal(chamadas, 3);
});

test("cargos vao junto no evento, com cor quando tem", () => {
    const { tracker, eventos, timers } = montar();
    tracker.start("111", "ana", [
        { id: "234567890123456789", color: "#a855f7" },
        { id: "345678901234567890" },
    ]);
    assert.deepEqual(eventos[0].discordRoleIds, ["234567890123456789", "345678901234567890"]);
    assert.deepEqual(eventos[0].discordRoleColors, { "234567890123456789": "#a855f7" });
    timers.advance(2000);
    assert.deepEqual(eventos[1].discordRoleIds, ["234567890123456789", "345678901234567890"]);
});

test("cargo que chega depois ou muda avisa na hora, sem esperar heartbeat", () => {
    const { tracker, eventos } = montar();
    tracker.start("111", "ana");
    assert.equal(eventos[0].discordRoleIds, undefined);
    tracker.setRoles("111", [{ id: "234567890123456789" }]);
    assert.equal(eventos.length, 2);
    assert.deepEqual(eventos[1].discordRoleIds, ["234567890123456789"]);
    assert.equal(eventos[1].speaking, true);
    // Mesmo cargo de novo nao repete aviso.
    tracker.setRoles("111", [{ id: "234567890123456789" }]);
    assert.equal(eventos.length, 2);
    // Trocar o cargo no meio da fala avisa o novo.
    tracker.setRoles("111", [{ id: "345678901234567890" }]);
    assert.deepEqual(eventos[2].discordRoleIds, ["345678901234567890"]);
});
