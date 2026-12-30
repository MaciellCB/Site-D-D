"""Testes do falando via Discord: validacao da ponte, mapeamento e expiracao.

Roda sem aiohttp, sem banco e sem Discord real: importa so as funcoes
puras de src/api/common/speaking.py.

    python3 vtt/server/tests/test_speaking.py
"""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location(
    "speaking", ROOT / "vtt/server/src/api/common/speaking.py"
)
speaking = importlib.util.module_from_spec(spec)
spec.loader.exec_module(speaking)


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"ok: {message}")


# Segredo: sem configurar, endpoint desligado; comparacao exata.
check(not speaking.secret_matches("abc", None), "sem segredo configurado, nada casa")
check(not speaking.secret_matches("abc", ""), "segredo vazio nao casa")
check(not speaking.secret_matches(None, "abc"), "sem segredo enviado, nao casa")
check(not speaking.secret_matches("abd", "abc"), "segredo errado nao casa")
check(speaking.secret_matches("abc", "abc"), "segredo certo casa")
check(speaking.extract_secret({"X-Bridge-Secret": " abc "}) == "abc", "header X-Bridge-Secret")
check(speaking.extract_secret({"Authorization": "Bearer abc"}) == "abc", "header Bearer")
check(speaking.extract_secret({}) is None, "sem header, sem segredo")

# Evento da ponte valido.
event = speaking.parse_bridge_event(
    {"room": "pedro/mesa-1", "discordUserId": "123456789012345678", "speaking": True}
)
check(event is not None and event.room_path == "pedro/mesa-1", "evento valido com ID")
check(event.discord_user_id == "123456789012345678" and event.speaking, "campos do evento")
event = speaking.parse_bridge_event(
    {"room": "pedro/mesa-1", "discordUsername": "@Pedro.Mestre", "speaking": False}
)
check(event is not None and event.discord_username == "pedro.mestre", "username normalizado")

# Evento invalido vira None generico, sem dizer o motivo.
invalidos = [
    None,
    "texto",
    {},
    {"room": "sem-barra", "discordUserId": "123456789012345678", "speaking": True},
    {"room": "pedro/mesa/extra", "discordUserId": "123456789012345678", "speaking": True},
    {"room": "pedro/mesa", "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "abc", "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "123", "speaking": True},
    {"room": "pedro/mesa", "discordUsername": "nome com espaco", "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "123456789012345678", "speaking": "sim"},
    {"room": "pedro/mesa", "discordUserId": "123456789012345678"},
]
for payload in invalidos:
    check(speaking.parse_bridge_event(payload) is None, f"invalido rejeitado: {payload!r:.60}")

# Mapeamento do mestre: um Discord, um alvo.
data, error = speaking.parse_mapping_input(
    {"discordUserId": "123456789012345678", "characterId": "ficha-1"}
)
check(error is None and data.character_id == "ficha-1", "mapeamento por personagem")
data, error = speaking.parse_mapping_input({"discordUsername": "ana", "shape": "uuid-1"})
check(error is None and data.shape_uuid == "uuid-1", "mapeamento por token")
casos = [
    ({"characterId": "ficha-1"}, "invalid_request"),
    ({"discordUserId": "123456789012345678"}, "invalid_request"),
    ({"discordUserId": "123456789012345678", "characterId": "a", "shape": "b"}, "invalid_request"),
    ({"discordUserId": "xyz", "characterId": "a"}, "invalid_discord_id"),
    ({"discordUsername": "a b", "characterId": "a"}, "invalid_username"),
]
for payload, esperado in casos:
    data, error = speaking.parse_mapping_input(payload)
    check(data is None and error == esperado, f"mapeamento invalido: {esperado}")

# Estado efemero: expira sem heartbeat, heartbeat segura, parar limpa.
state = speaking.SpeakingState(ttl_seconds=5.0)
gen = state.set_speaking(1, "token-a", True, now=100.0)
check(state.is_speaking(1, "token-a", now=104.9), "falando dentro do prazo")
check(not state.expire(1, "token-a", gen, now=104.9), "nao expira antes do prazo")
check(state.expire(1, "token-a", gen, now=105.1), "expira sem heartbeat")
check(not state.is_speaking(1, "token-a", now=105.1), "expirado nao fala mais")

gen1 = state.set_speaking(1, "token-a", True, now=200.0)
gen2 = state.set_speaking(1, "token-a", True, now=204.0)
check(gen2 != gen1, "heartbeat gera nova geracao")
check(not state.expire(1, "token-a", gen1, now=206.0), "temporizador antigo nao desliga")
check(state.is_speaking(1, "token-a", now=208.9), "heartbeat segurou o falando")
state.set_speaking(1, "token-a", False, now=209.0)
check(not state.is_speaking(1, "token-a", now=209.0), "parar limpa na hora")
check(not state.expire(1, "token-a", gen2, now=300.0), "expirar depois de parar e no-op")

# Salas nao se misturam.
state.set_speaking(1, "token-a", True, now=0.0)
state.set_speaking(2, "token-a", True, now=0.0)
state.clear_room(1)
check(not state.is_speaking(1, "token-a", now=1.0), "limpar sala 1")
check(state.is_speaking(2, "token-a", now=1.0), "sala 2 intacta")

# Cargo do Discord: evento com cargos, resolucao e prioridade.
event = speaking.parse_bridge_event(
    {
        "room": "pedro/mesa-1",
        "discordUserId": "123456789012345678",
        "discordRoleIds": ["234567890123456789", "345678901234567890", "234567890123456789"],
        "discordRoleColors": {"234567890123456789": "#A855F7"},
        "speaking": True,
    }
)
check(event.discord_role_ids == ("234567890123456789", "345678901234567890"), "cargos sem repetidos")
check(event.discord_role_colors == {"234567890123456789": "#a855f7"}, "cor do cargo normalizada")
for payload in [
    {"room": "pedro/mesa", "discordUserId": "123456789012345678", "discordRoleIds": ["abc"], "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "123456789012345678", "discordRoleIds": "234567890123456789", "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "123456789012345678", "discordRoleIds": ["234567890123456789"], "discordRoleColors": {"999999999999999999": "#a855f7"}, "speaking": True},
    {"room": "pedro/mesa", "discordUserId": "123456789012345678", "discordRoleIds": ["234567890123456789"], "discordRoleColors": {"234567890123456789": "roxo"}, "speaking": True},
]:
    check(speaking.parse_bridge_event(payload) is None, "cargo torto rejeitado")


class FakeMapping:
    def __init__(self, character_id=None, shape_id=None, discord_role_id=None):
        self.character_id = character_id
        self.shape_id = shape_id
        self.discord_role_id = discord_role_id


direto = FakeMapping(character_id="ficha-direta")
cargo_a = FakeMapping(character_id="ficha-a", discord_role_id="111111111111111111")
cargo_b = FakeMapping(character_id="ficha-b", discord_role_id="222222222222222222")
cargos = [cargo_a, cargo_b]

res = speaking.resolve_speaking_mapping(direto, cargos, ["111111111111111111"])
check(res.mapping is direto and not res.via_role, "pessoa direta manda antes do cargo")
res = speaking.resolve_speaking_mapping(None, cargos, ["222222222222222222"])
check(res.mapping is cargo_b and res.via_role, "cargo sozinho resolve")
res = speaking.resolve_speaking_mapping(None, cargos, ["222222222222222222", "111111111111111111"])
check(res.mapping is cargo_a, "varios cargos: primeiro na ordem configurada")
check(speaking.has_role_conflict(res), "varios cargos com alvos diferentes e conflito")
mesmo_alvo = FakeMapping(character_id="ficha-a", discord_role_id="333333333333333333")
res = speaking.resolve_speaking_mapping(None, [cargo_a, mesmo_alvo], ["111111111111111111", "333333333333333333"])
check(not speaking.has_role_conflict(res), "cargos para o mesmo alvo nao e conflito")
res = speaking.resolve_speaking_mapping(None, cargos, ["999999999999999999"])
check(res.mapping is None, "sem mapeamento nenhum, ignorado")
res = speaking.resolve_speaking_mapping(None, cargos, [])
check(res.mapping is None, "sem cargo no evento, ignorado")

# Cadastro de cargo pelo mestre.
data, error = speaking.parse_mapping_input(
    {"discordRoleId": "234567890123456789", "discordRoleName": "Personagem da Ana", "characterId": "ficha-1"}
)
check(error is None and data.discord_role_id == "234567890123456789", "mapeamento por cargo")
check(data.discord_role_name == "Personagem da Ana", "nome de exibicao do cargo")
for payload, esperado in [
    ({"discordRoleId": "abc", "characterId": "a"}, "invalid_discord_role_id"),
    ({"discordRoleId": "234567890123456789", "discordUserId": "123456789012345678", "characterId": "a"}, "invalid_request"),
    ({"discordRoleName": "sem id", "characterId": "a"}, "invalid_request"),
]:
    data, error = speaking.parse_mapping_input(payload)
    check(data is None and error == esperado, f"cargo invalido: {esperado}")

# Trocar de cargo no meio da fala troca o token e para o anterior.
tracker = speaking.SpeakingSourceTracker()
ligar, desligar = tracker.update(1, "user-1", ["token-a"], True)
check(ligar == ["token-a"] and desligar == [], "fonte liga o primeiro token")
ligar, desligar = tracker.update(1, "user-1", ["token-b"], True)
check(ligar == ["token-b"] and desligar == ["token-a"], "troca de cargo para o token anterior")
ligar, desligar = tracker.update(1, "user-1", ["token-b"], False)
check(ligar == [] and desligar == ["token-b"], "parar desliga o token atual")

# Mestre falando como NPC: segurar sobre fixado sobre iniciativa.
check(speaking.resolve_dm_target("hold", "pin", "ini", True) == "hold", "segurar manda sobre fixado")
check(speaking.resolve_dm_target(None, "pin", "ini", True) == "pin", "fixado manda sobre iniciativa")
check(speaking.resolve_dm_target(None, None, "ini", True) == "ini", "sugestao da iniciativa")
check(speaking.resolve_dm_target(None, None, "ini", False) is None, "sugestao desligada nao manda")
check(speaking.resolve_dm_target(None, None, None, True) is None, "sem nada, vale cargo ou direto")

as_state = speaking.SpeakingAsState()
as_state.set_pin(1, "npc-1")
as_state.set_hold(1, "npc-2")
check(as_state.target(1, True) == "npc-2", "estado: segurado vence")
as_state.set_hold(1, None)
check(as_state.target(1, True) == "npc-1", "soltar a tecla volta para o fixado")
as_state.clear_shape(1, "npc-1")
check(as_state.target(1, True) is None, "token removido limpa o fixado")
as_state.set_initiative(1, "npc-3")
check(as_state.target(1, True) == "npc-3", "iniciativa sugere sem fixado")
check(as_state.target(1, False) is None, "interruptor desliga a sugestao")
as_state.clear_room(1)
check(as_state.target(1, True) is None, "limpar sala limpa tudo")

check(speaking.is_dm_identity("123", "pedro", "123", "outro"), "mestre pelo ID")
check(not speaking.is_dm_identity("123", "pedro", "999", "pedro"), "ID diferente nao e o mestre")
check(speaking.is_dm_identity(None, "pedro", "999", "pedro"), "mestre pelo nome sem ID cadastrado")
check(not speaking.is_dm_identity(None, "pedro", "999", "ana"), "jogador comum nao e o mestre")

data, error = speaking.parse_dm_identity_input(
    {"discordUserId": "123456789012345678", "initiativeSuggestion": False}
)
check(error is None and data.initiative_suggestion is False, "identidade do mestre com interruptor")
data, error = speaking.parse_dm_identity_input({"initiativeSuggestion": True})
check(data is None and error == "invalid_request", "identidade sem ID nem nome rejeitada")

print("todos os testes do falando passaram")
