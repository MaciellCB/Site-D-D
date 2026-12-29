# Integração do VTT com o Site-D-D

Registro de leitura, feito em 29/12/2026. Este arquivo não muda o código do VTT.

## Base identificada

- O código em `vtt/` é um fork do PlanarAlly.
- A versão declarada em `vtt/server/pyproject.toml` é `2026.2.0`.
- O formato de save ativo em `vtt/server/src/save.py` é `SAVE_VERSION = 125`.
- O `vtt/CHANGELOG.md` tem seção `Unreleased` com mudanças ainda sem versão fechada, então a base exata pode estar entre a `2026.2.0` e a próxima versão. Sem uma tag ou commit do upstream registrado no repositório, não dá para fechar o commit de origem só pela leitura.

## Customizações de integração encontradas

Estas são as partes que ligam o VTT ao backend do site e que uma atualização do PlanarAlly precisa preservar ou refazer:

- SSO: rota `GET /api/sso` no VTT, chamada pelo backend do site em `GET /api/mapa-sso` com token JWT curto assinado com `SSO_SECRET`.
- Sincronização de ficha: rota `POST /api/sync-ficha` no VTT. O backend do site manda nome, personagem, vida, condições, CA, inventário rápido e anotações.
- Condições de volta para a ficha: o VTT chama `POST /api/sync-condition` no backend do site, usando `DNDCHAN_INTERNAL_URL` e o mesmo segredo compartilhado. Os ids de condição aceitos são os de `CONDITION_IDS` em `backend/server.js`, incluindo `exhaustion` e `concentrating`.
- Anotações de volta para a ficha: o VTT chama `POST /api/sync-notes` no backend do site, com tópicos de anotação da ficha.
- Mapas: rotas `GET /api/mapas` e `POST /api/mapas` no VTT, usadas pelo painel do mestre para listar e criar grids.
- Vínculo ficha e mapa: rotas `POST /api/associar-mapa` e `POST /api/revogar-mapa` no VTT, usadas pelo painel do mestre para dar e tirar acesso de jogador a uma localização.
- Variáveis de ambiente da integração: `SSO_SECRET`, `PLANARALLY_URL` e `PLANARALLY_INTERNAL_URL` no backend do site; `DNDCHAN_INTERNAL_URL` no VTT.

## Contratos que o backend do site mantém

- A ficha guarda `_rev` numérico. Salvamento com `_baseRev` velho mescla só os `_changedFields`, preservando `conditions` e `description` vindos do VTT quando esses campos não estão na lista de alterados.
- `sync-condition` e `sync-notes` incrementam o `_rev` da ficha e devolvem a revisão nova.
- Exaustão fica em `exhaustionLevel` de 0 a 6, com o id `exhaustion` dentro de `conditions` quando o nível é maior que 0. Alternar a condição pelo VTT ajusta o nível, e salvar nível pela ficha ajusta a condição.
- A CA salva é `classeArmadura`, calculada no frontend. O backend só valida que é número.

## Cuidados ao atualizar o PlanarAlly

- Conferir se as rotas de integração acima continuam existindo depois do merge com o upstream.
- Conferir o `SAVE_VERSION` antes e depois, e testar a migração do banco do VTT numa cópia.
- Testar o fluxo completo com conta de jogador: SSO, entrada no mapa, token com vida e condições, mudança de condição no VTT voltando para a ficha e anotação editada no VTT voltando para a ficha.
