import { test } from "node:test";
import assert from "node:assert/strict";

import { createFollowMaster } from "../src/followMaster.js";

const CANAL_A = "1486438694692061205";
const CANAL_B = "1486438721988333839";
const CANAL_C = "1486438783460315188";
const FORA = "999999999999999999";

function montar() {
    const acoes = [];
    const logs = [];
    const follow = createFollowMaster({
        allowedChannelIds: [CANAL_A, CANAL_B, CANAL_C],
        entrar: async (canalId, motivo) => acoes.push(["entrar", canalId, motivo]),
        sair: async (motivo) => acoes.push(["sair", motivo]),
        logger: { log: (m) => logs.push(m) },
    });
    return { follow, acoes, logs };
}

test("mestre entra em canal permitido, bot entra junto", async () => {
    const { follow, acoes } = montar();
    await follow.mestreNoCanal(CANAL_A);
    assert.deepEqual(acoes, [["entrar", CANAL_A, "mestre-entrou"]]);
    assert.equal(follow.canalAtual(), CANAL_A);
    assert.equal(follow.deveReconectar(), true);
});

test("mestre ja em canal permitido na subida, bot entra direto", async () => {
    const { follow, acoes } = montar();
    await follow.mestreNoCanal(CANAL_B, "inicial");
    assert.deepEqual(acoes, [["entrar", CANAL_B, "inicial"]]);
});

test("mestre troca entre canais permitidos, bot acompanha", async () => {
    const { follow, acoes, logs } = montar();
    await follow.mestreNoCanal(CANAL_A);
    await follow.mestreNoCanal(CANAL_C);
    assert.deepEqual(acoes, [
        ["entrar", CANAL_A, "mestre-entrou"],
        ["entrar", CANAL_C, "acompanhou"],
    ]);
    assert.equal(follow.canalAtual(), CANAL_C);
    assert.ok(logs.some((m) => m.includes("Acompanhei o mestre")));
});

test("mestre sai de voz, bot sai e nao reconecta sozinho", async () => {
    const { follow, acoes, logs } = montar();
    await follow.mestreNoCanal(CANAL_A);
    await follow.mestreNoCanal(null);
    assert.deepEqual(acoes, [
        ["entrar", CANAL_A, "mestre-entrou"],
        ["sair", "mestre-saiu"],
    ]);
    assert.equal(follow.canalAtual(), null);
    assert.equal(follow.deveReconectar(), false);
    assert.ok(logs.some((m) => m.includes("mestre saiu de voz")));
});

test("canal fora da lista e ignorado, e sair para ele tira o bot", async () => {
    const { follow, acoes, logs } = montar();
    await follow.mestreNoCanal(FORA);
    assert.deepEqual(acoes, []);
    await follow.mestreNoCanal(CANAL_B);
    await follow.mestreNoCanal(FORA);
    assert.deepEqual(acoes, [
        ["entrar", CANAL_B, "mestre-entrou"],
        ["sair", "fora-da-lista"],
    ]);
    assert.ok(logs.some((m) => m.includes("fora da lista permitida")));
});

test("mesmo canal de novo nao entra duas vezes", async () => {
    const { follow, acoes } = montar();
    await follow.mestreNoCanal(CANAL_A);
    await follow.mestreNoCanal(CANAL_A);
    assert.equal(acoes.length, 1);
});

test("troca rapida em sequencia termina no ultimo canal", async () => {
    const { follow, acoes } = montar();
    const promessas = [
        follow.mestreNoCanal(CANAL_A),
        follow.mestreNoCanal(CANAL_B),
        follow.mestreNoCanal(null),
        follow.mestreNoCanal(CANAL_C),
    ];
    await Promise.all(promessas);
    assert.equal(follow.canalAtual(), CANAL_C);
    assert.equal(acoes.at(-1)[0], "entrar");
    assert.equal(acoes.at(-1)[1], CANAL_C);
});
