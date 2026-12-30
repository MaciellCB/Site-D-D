import { test } from "node:test";
import assert from "node:assert/strict";

import { loadConfig, ConfigError } from "../src/config.js";

const VALIDO = {
    DISCORD_BOT_TOKEN: "token-de-teste",
    DISCORD_GUILD_ID: "123456789012345678",
    DISCORD_VOICE_CHANNEL_ID: "234567890123456789",
    VTT_BASE_URL: "http://localhost:8000",
    VTT_ROOM: "pedro/minha-mesa",
    DISCORD_BRIDGE_SECRET: "segredo-de-teste-bem-longo-123456",
};

test("configuracao valida monta a URL do endpoint do contrato", () => {
    const config = loadConfig(VALIDO);
    assert.equal(config.speakingUrl, "http://localhost:8000/api/discord-speaking");
    assert.equal(config.room, "pedro/minha-mesa");
    assert.equal(config.heartbeatMs, 2000);
    assert.equal(config.endDebounceMs, 350);
    assert.deepEqual(config.avisos, []);
});

test("barra final do VTT_BASE_URL e removida, caminho e mantido", () => {
    const config = loadConfig({ ...VALIDO, VTT_BASE_URL: "https://exemplo.com/vtt/" });
    assert.equal(config.speakingUrl, "https://exemplo.com/vtt/api/discord-speaking");
});

test("sem segredo a ponte nao roda e o erro nao imprime segredo nenhum", () => {
    assert.throws(
        () => loadConfig({ ...VALIDO, DISCORD_BRIDGE_SECRET: "" }),
        (erro) => {
            assert.ok(erro instanceof ConfigError);
            assert.match(erro.message, /DISCORD_BRIDGE_SECRET/);
            assert.match(erro.message, /nao roda sem segredo/);
            assert.ok(!erro.message.includes(VALIDO.DISCORD_BOT_TOKEN));
            return true;
        },
    );
});

test("tudo faltando lista todos os problemas de uma vez, sem vazar valores", () => {
    assert.throws(
        () => loadConfig({}),
        (erro) => {
            for (const nome of [
                "DISCORD_BOT_TOKEN",
                "DISCORD_GUILD_ID",
                "DISCORD_VOICE_CHANNEL_ID",
                "VTT_BASE_URL",
                "VTT_ROOM",
                "DISCORD_BRIDGE_SECRET",
            ]) {
                assert.match(erro.message, new RegExp(nome));
            }
            assert.equal(erro.problemas.length, 6);
            return true;
        },
    );
});

test("IDs precisam ser so digitos", () => {
    assert.throws(() => loadConfig({ ...VALIDO, DISCORD_GUILD_ID: "meu-servidor" }), ConfigError);
    assert.throws(() => loadConfig({ ...VALIDO, DISCORD_VOICE_CHANNEL_ID: "canal-geral" }), ConfigError);
});

test("sala precisa ser criador/nome-da-sala, sem espacos nem barra sobrando", () => {
    assert.throws(() => loadConfig({ ...VALIDO, VTT_ROOM: "so-a-sala" }), ConfigError);
    assert.throws(() => loadConfig({ ...VALIDO, VTT_ROOM: "a/b/c" }), ConfigError);
    assert.throws(() => loadConfig({ ...VALIDO, VTT_ROOM: "pedro/minha mesa" }), ConfigError);
    const config = loadConfig({ ...VALIDO, VTT_ROOM: "/pedro/minha-mesa/" });
    assert.equal(config.room, "pedro/minha-mesa");
});

test("heartbeat fora da faixa segura e recusado (VTT expira em 5 s)", () => {
    assert.throws(() => loadConfig({ ...VALIDO, DISCORD_BRIDGE_HEARTBEAT_MS: "9000" }), ConfigError);
    assert.throws(() => loadConfig({ ...VALIDO, DISCORD_BRIDGE_HEARTBEAT_MS: "abc" }), ConfigError);
    const config = loadConfig({ ...VALIDO, DISCORD_BRIDGE_HEARTBEAT_MS: "1500", DISCORD_BRIDGE_END_DEBOUNCE_MS: "0" });
    assert.equal(config.heartbeatMs, 1500);
    assert.equal(config.endDebounceMs, 0);
});

test("segredo curto gera aviso, mas nao bloqueia", () => {
    const config = loadConfig({ ...VALIDO, DISCORD_BRIDGE_SECRET: "x9z" });
    assert.equal(config.avisos.length, 1);
    assert.ok(!config.avisos[0].includes("x9z"));
});

test("modo fixo antigo continua igual, sem seguir ninguem", () => {
    const config = loadConfig(VALIDO);
    assert.equal(config.seguirMestre, false);
    assert.equal(config.masterUserId, null);
    assert.equal(config.voiceChannelId, VALIDO.DISCORD_VOICE_CHANNEL_ID);
    assert.deepEqual(config.voiceChannelIds, [VALIDO.DISCORD_VOICE_CHANNEL_ID]);
});

test("seguir o mestre com lista de canais e ID do mestre", () => {
    const { DISCORD_VOICE_CHANNEL_ID, ...resto } = VALIDO;
    void DISCORD_VOICE_CHANNEL_ID;
    const config = loadConfig({
        ...resto,
        DISCORD_GUILD_ID: "1288894985588052090",
        DISCORD_VOICE_CHANNEL_IDS:
            "1486438694692061205, 1486438721988333839,1486438783460315188",
        DISCORD_MASTER_USER_ID: "345678901234567890",
    });
    assert.equal(config.seguirMestre, true);
    assert.equal(config.masterUserId, "345678901234567890");
    assert.deepEqual(config.voiceChannelIds, [
        "1486438694692061205",
        "1486438721988333839",
        "1486438783460315188",
    ]);
});

test("lista de canais sem ID do mestre e recusada com orientacao", () => {
    assert.throws(
        () =>
            loadConfig({
                ...VALIDO,
                DISCORD_VOICE_CHANNEL_IDS: "1486438694692061205,1486438721988333839",
            }),
        (erro) => {
            assert.ok(erro instanceof ConfigError);
            assert.match(erro.message, /DISCORD_MASTER_USER_ID/);
            return true;
        },
    );
});

test("ID do mestre com canal unico antigo segue so naquele canal", () => {
    const config = loadConfig({ ...VALIDO, DISCORD_MASTER_USER_ID: "345678901234567890" });
    assert.equal(config.seguirMestre, true);
    assert.deepEqual(config.voiceChannelIds, [VALIDO.DISCORD_VOICE_CHANNEL_ID]);
});

test("canal repetido na lista entra uma vez so, ID torto e recusado", () => {
    const config = loadConfig({
        ...VALIDO,
        DISCORD_VOICE_CHANNEL_IDS: "1486438694692061205,1486438694692061205",
        DISCORD_MASTER_USER_ID: "345678901234567890",
    });
    assert.ok(config.voiceChannelIds.includes("1486438694692061205"));
    assert.equal(
        config.voiceChannelIds.filter((id) => id === "1486438694692061205").length,
        1,
    );
    assert.throws(
        () =>
            loadConfig({
                ...VALIDO,
                DISCORD_VOICE_CHANNEL_IDS: "canal-geral,1486438694692061205",
                DISCORD_MASTER_USER_ID: "345678901234567890",
            }),
        ConfigError,
    );
    assert.throws(
        () => loadConfig({ ...VALIDO, DISCORD_MASTER_USER_ID: "pedro" }),
        ConfigError,
    );
});
