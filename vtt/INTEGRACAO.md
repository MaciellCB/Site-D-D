# Integração do VTT com o Site-D-D

Registro de leitura, feito em 29/12/2026. Este arquivo não muda o código do VTT.

## Base identificada

- O código em `vtt/` é um fork do PlanarAlly.
- A versão declarada em `vtt/server/pyproject.toml` é `2026.2.0`.
- O formato de save ativo em `vtt/server/src/save.py` é `SAVE_VERSION = 127`.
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

## Personagem pulando ao falar (ponte do Discord)

Lado do VTT pronto; a ponte (bot que escuta a voz no Discord) é uma frente separada e chama este contrato:

- Rota: `POST /api/discord-speaking` no servidor do VTT.
- Headers: `Content-Type: application/json` e `X-Bridge-Secret: <segredo>` (também aceita `Authorization: Bearer <segredo>`).
- Corpo JSON: `{"room": "criador/nome-da-sala", "discordUserId": "123456789012345678", "discordUsername": "pedro.mestre", "discordRoleIds": ["234567890123456789"], "discordRoleColors": {"234567890123456789": "#a855f7"}, "speaking": true}`. `room` é o mesmo caminho de `/game/<criador>/<sala>`. Precisa de `discordUserId` ou `discordUsername`; se os dois vierem, o ID manda. `discordRoleIds` traz os cargos da pessoa, só IDs, e a cor é opcional e fica guardada para o anel de falando.
- Heartbeat obrigatório: repetir `speaking: true` a cada ~2 segundos enquanto a pessoa fala. Sem heartbeat, o falando expira sozinho em 5 segundos, mesmo sem o `speaking: false` de parar.
- Respostas: sucesso `200 {"ok": true}`. Qualquer falha (segredo errado, sala errada, sem mapeamento, corpo inválido, ponte desligada) responde igual: `404 {"ok": false}`, sem dizer o motivo.
- Segredo: variável de ambiente `DISCORD_BRIDGE_SECRET` no servidor do VTT, nunca no repositório. Sem a variável, o endpoint fica desligado. Quem for subir a ponte precisa configurar a mesma variável no ambiente do VTT (compose/serviço), fora deste código.
- Mapeamento: aba Discord nas configurações do mestre, ligando ID ou nome de usuário do Discord, ou o ID de um cargo do Discord, ao personagem (id da ficha) ou a um token. Pessoa direta manda antes do cargo; vários cargos ligados usam o primeiro na ordem configurada, com aviso na aba. Um Discord e um cargo apontam para um alvo por sala; um personagem pode ter vários Discord e cargos. Só o mestre vê e mexe; jogador comum não recebe a lista.
- Mestre falando como NPC: o mestre cadastra o Discord dele na mesma aba e fixa um token com a tecla F ou botão no inspetor, ou segura V ou o botão segurado para falar temporariamente como o token selecionado. Segurar manda sobre fixado, fixado sobre a sugestão da iniciativa (vez de NPC, com interruptor), e tudo isso manda sobre cargo e ligação direta do mestre. Estado efêmero no servidor, token removido ou troca de cena limpa.
- Efeito: estado efêmero distribuído para a sala, token sobe 4% da altura (teto de 7 px de tela) em ciclo suave com anel verde e nome em destaque, sem gravar posição. Botão Testar falando no inspetor do token selecionado (só mestre) simula sem Discord.
- Banco: tabela `discord_speaking_map`, migrações do save 125 para 126 e 126 para 127 em `server/src/save.py`.

## Cuidados ao atualizar o PlanarAlly

- Conferir se as rotas de integração acima continuam existindo depois do merge com o upstream.
- Conferir o `SAVE_VERSION` antes e depois, e testar a migração do banco do VTT numa cópia.
- Testar o fluxo completo com conta de jogador: SSO, entrada no mapa, token com vida e condições, mudança de condição no VTT voltando para a ficha e anotação editada no VTT voltando para a ficha.
