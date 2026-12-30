# Ponte do Discord para o VTT (personagem falando)

Serviço pequeno em Node que entra no canal de voz da mesa no Discord e
avisa o VTT quem está falando. Com isso, o personagem da pessoa pula um
pouquinho e ganha um anel verde no mapa enquanto ela fala, igual ao anel
que acende no próprio Discord.

## O que a ponte faz e o que ela não faz

Faz só isto:

- Entra no canal de voz configurado, mutada, e escuta o sinal de
  "começou a falar / parou de falar" de cada pessoa.
- Manda para o VTT só o estado falando/parou, com o ID e o nome de
  usuário do Discord e os IDs dos cargos da pessoa naquele servidor
  (e a cor do cargo, quando tem), repetindo o aviso a cada 2 segundos
  enquanto a pessoa fala (heartbeat). Sem repetir, o VTT expira o
  "falando" em 5 segundos sozinho.

Não faz, de propósito:

- **Não grava áudio. Não transcreve. Não guarda a voz de ninguém.**
- Nenhum stream de áudio é aberto ou consumido no código (nunca chama
  `receiver.subscribe`). Só o evento de falando do receiver é usado.
- Não lê mensagens de texto, não manda mensagem, não mexe em cargo nem
  em canal.

Mesmo sem gravar nada, **o bot precisa estar no canal de voz e todo
mundo da mesa precisa saber que ele está lá detectando quem fala**.
Avise a mesa antes de ligar, e deixe o nome do bot claro, por exemplo
"VTT falando" ou algo que todo mundo reconheça.

## Limite honesto

Sem um bot e um servidor reais do Discord, isto **não foi testado de
ponta a ponta**. O que foi testado: a lógica de falando/parou com
heartbeat, a configuração, o envio HTTP no contrato exato do servidor
do VTT e uma simulação local com um servidor falso recebendo os avisos.
A entrada no canal de voz usa as bibliotecas oficiais `discord.js` e
`@discordjs/voice` do jeito documentado, mas a primeira vez com o seu
bot de verdade é o teste real. Se algo falhar, o log da ponte diz em
português o que conferir.

## Pré-requisitos

- Node.js 22.12 ou mais novo (a biblioteca de voz atual pede isso;
  Node 24 serve). Confira com `node --version`.
- O servidor do VTT rodando e acessível da máquina onde a ponte roda.
- Um servidor do Discord seu (ou onde você pode convidar bot) e um
  canal de voz para a mesa.

## Passo 1: criar a aplicação e o bot no Discord

1. Entre no portal de desenvolvedores do Discord:
   https://discord.com/developers/applications
2. Clique em **New Application**, dê um nome claro (por exemplo
   "VTT falando") e crie.
3. No menu da esquerda, abra **Bot** e clique em **Add Bot** se ele
   ainda não existir.
4. Ainda em **Bot**, desligue **Public Bot** se quiser que só você
   consiga convidar esse bot para servidores. Recomendado.
5. Não precisa ligar nenhuma intenção privilegiada. Em especial, a
   **Server Members Intent** (nome no código: `GuildMembers`) **não**
   precisa ser ligada no portal: ela só serve para eventos de membro
   e lista completa do servidor. Os cargos de quem fala a ponte pega
   buscando um membro só, que a documentação do Discord libera sem
   essa intenção. A ponte usa só as intenções comuns de servidor e
   estados de voz.
6. Clique em **Reset Token** (ou **Copy**, se o token estiver
   visível) e guarde o token. Ele vai no `.env` da ponte no passo 3.
   Token é segredo: não cole em chat, não commite, não compartilhe.
   Se vazar, volte aqui e gere outro com Reset Token.

## Passo 2: convidar o bot para o seu servidor

Permissões mínimas que a ponte precisa: **ver o canal** e **conectar
na voz**. Nada além disso.

1. No portal, abra **OAuth2 > URL Generator**.
2. Em **Scopes**, marque só `bot`.
3. Em **Bot Permissions**, marque só **View Channel** (ver canal) e
   **Connect** (conectar). Se preferir montar o link na mão, o número
   dessas duas permissões juntas é `1049600`.
4. Copie a URL gerada, abra no navegador, escolha o seu servidor e
   autorize. Você precisa ter permissão de gerenciar o servidor para
   convidar bot.
5. Confira se o canal de voz da mesa não bloqueia o bot: se o canal
   tiver permissões próprias, o cargo do bot precisa poder ver o canal
   e conectar nele.

## Passo 3: preencher as variáveis

No Windows, o caminho normal agora é rodar o `iniciar-local.bat` na raiz do
projeto. Na primeira vez, ele cria o `.env` desta pasta já com servidor,
canais permitidos, mestre, endereço local do VTT e sala padrão, pede o token
do bot uma única vez com entrada mascarada, gera o segredo da ponte e grava o
mesmo valor no `.env` da raiz para o Docker Compose repassar ao VTT. Ele
também instala as dependências da ponte só se ainda não estiverem instaladas
ou se `package.json`/`package-lock.json` tiver mudado. Nas próximas vezes, é
só rodar o `iniciar-local.bat`: ele confere o que já está pronto, sobe o VTT,
abre site e Mapa Grid e inicia a ponte em janela própria.

Para configurar na mão, nesta pasta (`vtt/discord-bridge/`):

```sh
npm install
cp .env.example .env
```

No Windows, copie o arquivo pelo Explorer ou com
`copy .env.example .env`. Depois edite o `.env` (ele fica fora do git):

| Variável | O que é |
| --- | --- |
| `DISCORD_BOT_TOKEN` | Token do bot, do passo 1. Segredo. |
| `DISCORD_GUILD_ID` | ID numérico do servidor do Discord. |
| `DISCORD_VOICE_CHANNEL_ID` | ID numérico do canal de voz da mesa, no modo fixo de um canal só. |
| `DISCORD_VOICE_CHANNEL_IDS` | Opcional, modo seguir o mestre: lista de IDs de canais de voz permitidos, separados por vírgula. Veja a seção abaixo. |
| `DISCORD_MASTER_USER_ID` | Opcional, modo seguir o mestre: ID numérico do usuário mestre no Discord. |
| `VTT_BASE_URL` | Endereço do servidor do VTT, sem barra no final. Local costuma ser `http://localhost:8000`. Se o VTT roda atrás de um caminho, inclua o caminho. |
| `VTT_ROOM` | Sala no formato `criador/nome-da-sala`, o mesmo trecho de `/game/<criador>/<sala>`. |
| `DISCORD_BRIDGE_SECRET` | Segredo compartilhado com o servidor do VTT. Veja abaixo. |

Para copiar os IDs: no Discord, **Configurações > Avançado > Modo do
desenvolvedor** ligado; depois botão direito no servidor > **Copiar ID
do servidor**, e botão direito no canal de voz > **Copiar ID do canal**.
Para o ID do mestre: botão direito no nome dele > **Copiar ID do
usuário**.

### Mesa em mais de um canal de voz: seguir o mestre

Um bot só não fica em dois canais de voz do mesmo servidor ao mesmo
tempo. Se a mesa joga em vários canais, o modo seguir o mestre
resolve sem precisar de vários bots: o bot entra no canal permitido
onde o mestre estiver, acompanha ele trocando de canal entre os
permitidos e sai quando ele sair de voz ou for para um canal fora
da lista. Se o mestre já estiver num canal permitido quando a ponte
subir, o bot entra direto nele. Ao trocar de canal, a ponte avisa o
VTT que quem falava no canal anterior parou, para nenhum personagem
ficar pulando fantasma.

Exemplo com 3 canais permitidos, sem segredo nenhum, só IDs:

```text
DISCORD_GUILD_ID=1288894985588052090
DISCORD_VOICE_CHANNEL_IDS=1486438694692061205,1486438721988333839,1486438783460315188
DISCORD_MASTER_USER_ID=<ID do usuário mestre>
```

Com essas duas variáveis novas preenchidas, pode apagar
`DISCORD_VOICE_CHANNEL_ID`. Quem já configurou o canal único antigo
continua funcionando igual, sem seguir ninguém. Também dá para
preencher só `DISCORD_MASTER_USER_ID` junto do canal único antigo:
aí o bot só fica naquele canal enquanto o mestre estiver nele.

Limite honesto: grupo dividido em dois canais ao mesmo tempo só tem
um canal ouvido, o do mestre. Para ouvir os 3 canais ao mesmo tempo
seriam 3 bots e 3 cópias da ponte, uma por canal.

### O segredo, igual nos dois lados

`DISCORD_BRIDGE_SECRET` precisa ter **exatamente o mesmo valor** na
ponte e no servidor do VTT. Rodando pelo `iniciar-local.bat`, ele gera esse
valor automaticamente se estiver vazio e mantém os dois lados iguais, sem
mostrar o segredo na tela. Para fazer na mão:

1. Gere um valor longo e aleatório, por exemplo:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Cole esse valor no `.env` da ponte, em `DISCORD_BRIDGE_SECRET`.
3. Configure a mesma variável `DISCORD_BRIDGE_SECRET` no ambiente do
   servidor do VTT (no compose/serviço onde ele roda, fora do
   repositório) e reinicie o servidor do VTT para ele pegar o valor.
4. Sem essa variável no servidor do VTT, o endpoint fica desligado e
   a ponte recebe recusa genérica. Sem ela na ponte, a ponte nem roda.

Nunca coloque o segredo nem o token no repositório. O `.env.example`
só tem valores falsos de propósito.

## Passo 4: ligar pessoa ou cargo ao personagem

No VTT, como mestre, abra as **configurações do mestre** e a aba
**Discord (falando)**. Tem dois jeitos, e dá para misturar:

**Por cargo, o jeito fácil:** crie um cargo por personagem no
Discord (Configurações do servidor > Cargos), dê o cargo para a
pessoa, e na aba ligue o ID do cargo ao personagem. Quem tiver o
cargo pula como aquele personagem, sem mapear pessoa por pessoa.
Trocar o cargo da pessoa troca o personagem que pula, sem remapear
nada. Para copiar o ID do cargo: Modo do desenvolvedor ligado
(Configurações > Avançado), depois Configurações do servidor >
Cargos, botão direito no cargo > **Copiar ID do cargo**. O nome do
cargo na aba é só exibição, quem manda é o ID.

**Por pessoa:** ligue o ID ou o nome de usuário do Discord dela ao
personagem (ou token) certo. O ID manda se os dois estiverem
preenchidos, então prefira cadastrar o ID: nome de usuário muda, ID
não. Para pegar o ID de alguém: botão direito na pessoa > **Copiar
ID do usuário**.

Prioridade: ligação direta da pessoa manda antes do cargo. Pessoa
com vários cargos ligados usa o primeiro da lista de cargos da aba,
as setas ordenam, e a aba mostra um aviso quando isso acontece.
Quem não tiver cargo ligado nem ligação direta simplesmente não
anima nada, sem erro para a mesa. A ponte recebe a recusa genérica
do VTT e avisa no log, no máximo uma vez a cada 30 segundos.

### Mestre falando como NPC

Na mesma aba, cadastre o **seu Discord de mestre**. Com isso:

- **Fixar, o modo principal:** selecione o token do NPC e aperte
  **F**, ou use o botão "Falar como este" no inspetor. Enquanto
  fixado, quando você falar no Discord quem pula é esse token,
  mesmo sem cargo e sem ligação direta para ele. Um indicador no
  topo da tela mostra quem está fixado, com botão para soltar.
  Fixar outro token troca na hora. Token removido ou troca de cena
  limpa o fixado.
- **Segurar, o modo rápido:** segure **V** com o token selecionado,
  ou segure o botão "Segurar para falar como este" no inspetor
  (serve no celular). Enquanto segurar, você fala como aquele
  token; soltou, volta para o fixado ou para ninguém. Segurar manda
  sobre o fixado.
- **Sugestão pela iniciativa:** na vez de um NPC, sem nada fixado,
  sua fala vai para o token da vez. Tem interruptor na aba para
  desligar.

Segurar e fixado mandam sobre o seu cargo e a sua ligação direta.
Para jogador comum nada muda. Limite honesto: com vários NPCs
falando em sequência, cargo sozinho não resolve, porque você é uma
pessoa só com um cargo só. É para isso que servem fixar e segurar,
e o botão Testar falando continua valendo para conferir o visual.

## Passo 5: testar

1. **Antes do Discord, teste o visual:** no mapa, selecione um token e
   use o botão **Testar falando** no inspetor. O personagem pula e
   ganha o anel verde. Se não pular, o problema é no VTT (configuração
   "Personagem falando" / "Pular um pouquinho ao falar"), não na ponte.
2. Suba tudo pelo `iniciar-local.bat` na raiz do projeto. Ele sobe o VTT,
   abre site e Mapa Grid e inicia a ponte na janela
   **Site D-D Ponte Discord**. Para rodar só a ponte na mão, depois do VTT
   no ar:

   ```sh
   npm start
   ```

   O log deve dizer que o bot conectou e entrou no canal de voz,
   mutada, só detectando quem fala.
3. Entre no mesmo canal de voz e fale. O seu personagem mapeado deve
   pular e ganhar o anel verde enquanto você fala, e parar logo depois
   que você cala. Peça para outra pessoa da mesa falar e confira o
   personagem dela.
4. Para desligar, `Ctrl+C` no terminal da ponte. Ela avisa o VTT que
   quem estava falando parou e sai limpa.

A ponte roda **junto** do VTT, como um processo separado: pode ficar
na mesma máquina do servidor ou em outra, desde que alcance o
`VTT_BASE_URL` e a internet (para o Discord). Uma ponte atende uma
sala e um canal de voz por vez, ou segue o mestre entre os canais
permitidos; para outra mesa, rode outra cópia com outro `.env`.

## Se algo der errado

O log é curto, em português, e nunca mostra token, segredo nem voz.

- **"Configuração incompleta ou inválida"**: falta variável ou alguma
  está torta no `.env`. A mensagem lista todas de uma vez.
- **"Não consegui entrar no Discord"**: token errado. Confira se é o
  token da aba Bot, não o segredo do cliente nem a chave pública.
- **"Não achei o servidor / canal de voz"**: ID errado, bot ainda não
  convidado, ou o canal bloqueia o bot. A ponte tenta de novo com
  espera crescente (1 s, 2 s, 4 s... até 60 s), então corrigir a
  permissão com ela rodando costuma bastar.
- **"O VTT recusou o aviso (404)"**: o VTT responde igual para tudo,
  sem dizer o motivo. Confira nesta ordem: segredo igual nos dois
  lados (e servidor do VTT reiniciado depois de configurar), `VTT_ROOM`
  certo, pessoa mapeada na aba Discord (falando).
- **"Não consegui falar com o VTT"**: servidor do VTT desligado ou
  `VTT_BASE_URL` errado. A mesa não trava: o "falando" expira sozinho
  no servidor em 5 segundos.
- **Bot no canal, mas ninguém anima**: confira o mapeamento, o cargo
  da pessoa e se ela está falando no mesmo canal onde o bot está.
  Quem está mutado no Discord não gera sinal de falando.
- **Bot não entra ou não acompanha o mestre**: no modo seguir o
  mestre, confira `DISCORD_MASTER_USER_ID` e se o canal onde o
  mestre está na lista `DISCORD_VOICE_CHANNEL_IDS`. O log diz quando
  ele entrou, acompanhou a troca e saiu porque o mestre saiu.
- **Personagem errado pulando**: a pessoa pode ter vários cargos
  ligados, vale o primeiro da lista na aba, e a aba mostra o aviso.
  Ligação direta da pessoa também manda antes do cargo. Se for você,
  mestre, confira o token fixado ou segurado no indicador do topo.

## Como funciona por dentro

- `src/index.js`: fiação com o Discord. Entra no canal com
  `selfDeaf: false` (precisa perceber quem fala) e `selfMute: true`
  (nunca fala), escuta `receiver.speaking` start/end por usuário,
  busca o membro de quem fala para mandar os IDs dos cargos dele
  (sem a Server Members Intent), reconecta com espera crescente e
  sai limpo em SIGINT/SIGTERM mandando speaking false de quem estava
  falando.
- `src/bridge.js`: cola entre os eventos e o envio, com log com freio.
- `src/speakingTracker.js`: máquina de estado falando por pessoa, com
  heartbeat de 2 s e debounce curto de 350 ms ao parar, para não
  piscar entre palavras.
- `src/vttClient.js`: o POST do contrato, com fetch injetável.
  `POST /api/discord-speaking`, header `X-Bridge-Secret`, corpo
  `{"room": "...", "discordUserId": "...", "discordUsername": "...",
  "discordRoleIds": ["..."], "speaking": true}`.
- `src/config.js`: validação das variáveis, com erro claro e sem
  imprimir segredo. `src/backoff.js`: espera crescente da reconexão.
- `test/`: testes automatizados com eventos falsos, sem Discord real
  e sem rede: `npm test`.

## Ideias para depois (não implementadas)

Baratas e seguras, reaproveitando o sinal de falando que já existe:

1. **Indicador de quem fala na iniciativa**: destacar a linha do
   personagem na lista de iniciativa enquanto a pessoa fala. Só visual,
   mesmo dado de hoje.
2. **Luz ou anel mais forte no token**: além do pulo, um halo que
   cresce com o tempo falando. Só visual.
3. **Imagem de boca aberta ao falar**, usando a galeria de imagens do
   personagem: trocar para a imagem "falando" enquanto fala e voltar
   depois. Precisa de imagem cadastrada por personagem e cuidado para
   não piscar (o debounce atual já ajuda).
4. **Reação automática configurável**: por exemplo, o personagem solta
   uma reação quando a pessoa fala por muito tempo seguido. Só visual,
   com limite para não virar spam.

Arriscadas ou que pedem decisão e consentimento da mesa antes:

5. **Sussurro pelo Discord**: mandar áudio ou mensagem privada para um
   jogador a partir do VTT. Mexe com o bot falando/mandando mensagem,
   outra permissão e outra superfície de abuso.
6. **Gravar ou transcrever para resumo da sessão**: só com
   consentimento explícito de todo mundo da mesa, aviso claro de que
   está gravando, onde o áudio/texto fica guardado e por quanto tempo.
   É o oposto do desenho atual da ponte, que não grava nada. Não ligar
   escondido nunca.
7. **Comandos de voz** ("rola iniciativa"): depende de transcrição,
   cai no mesmo cuidado do item 6, e erro de reconhecimento em mesa
   barulhenta vira frustração.
