import { test } from "node:test";
import assert from "node:assert/strict";

import { createVttClient } from "../src/vttClient.js";

function clienteComFetch(fetchImpl) {
    return createVttClient({
        speakingUrl: "http://localhost:8000/api/discord-speaking",
        room: "pedro/minha-mesa",
        secret: "segredo-de-teste",
        fetchImpl,
    });
}

test("manda POST no contrato exato: URL, headers e corpo", async () => {
    const chamadas = [];
    const vtt = clienteComFetch(async (url, opcoes) => {
        chamadas.push({ url, opcoes });
        return { status: 200, text: async () => '{"ok":true}' };
    });

    const resultado = await vtt.sendSpeaking({
        discordUserId: "123456789012345678",
        discordUsername: "pedro.mestre",
        speaking: true,
    });

    assert.deepEqual(resultado, { ok: true, status: 200 });
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].url, "http://localhost:8000/api/discord-speaking");
    assert.equal(chamadas[0].opcoes.method, "POST");
    assert.equal(chamadas[0].opcoes.headers["Content-Type"], "application/json");
    assert.equal(chamadas[0].opcoes.headers["X-Bridge-Secret"], "segredo-de-teste");
    assert.deepEqual(JSON.parse(chamadas[0].opcoes.body), {
        room: "pedro/minha-mesa",
        discordUserId: "123456789012345678",
        discordUsername: "pedro.mestre",
        speaking: true,
    });
});

test("sem nome de usuario, o campo nem vai no corpo", async () => {
    let corpo;
    const vtt = clienteComFetch(async (url, opcoes) => {
        corpo = JSON.parse(opcoes.body);
        return { status: 200, text: async () => "" };
    });
    await vtt.sendSpeaking({ discordUserId: "111", speaking: false });
    assert.deepEqual(corpo, { room: "pedro/minha-mesa", discordUserId: "111", speaking: false });
});

test("404 generico do VTT vira ok false sem lancar", async () => {
    const vtt = clienteComFetch(async () => ({ status: 404, text: async () => '{"ok":false}' }));
    const resultado = await vtt.sendSpeaking({ discordUserId: "111", speaking: true });
    assert.deepEqual(resultado, { ok: false, status: 404 });
});

test("falha de rede vira status 0 sem lancar e sem vazar o segredo", async () => {
    const vtt = clienteComFetch(async () => {
        throw new TypeError("fetch failed");
    });
    const resultado = await vtt.sendSpeaking({ discordUserId: "111", speaking: true });
    assert.equal(resultado.ok, false);
    assert.equal(resultado.status, 0);
    assert.ok(!JSON.stringify(resultado).includes("segredo-de-teste"));
});
