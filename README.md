# Herdeiros do Caos

## Estrutura

- `docs/`: frontend do site (ficha, painel do mestre, mapa e iniciativa).
- `backend/`: API em Express com MongoDB e Socket.io. Os catálogos do jogo
  ficam em `backend/data/*.json`, que é a única fonte dos dados.
- `vtt/`: PlanarAlly com as integrações do site (SSO, sincronização de ficha
  e condições).

Dependências instaladas (`node_modules/`) não vão para o Git: rode
`npm install` na raiz e `npm install --prefix backend` depois de clonar.

## Executar com Docker Compose

Na raiz do projeto, crie o arquivo local de configuração e defina dois segredos
aleatórios e independentes:

```powershell
Copy-Item .env.example .env
```

Edite `.env` e substitua `JWT_SECRET` e `SSO_SECRET` por valores fortes. O mesmo
`SSO_SECRET` é compartilhado pelo backend e pelo PlanarAlly. Depois, construa e
inicie os três serviços com duplo clique em `iniciar-local.bat`. Ele inicia o
Docker Desktop se necessário, sobe os containers, inicia o frontend e abre o
navegador em **http://localhost:5500**. Alternativamente, rode:

```powershell
docker compose up -d --build
npm run dev:frontend
```

O backend fica em **http://localhost:3000**, o PlanarAlly em
**http://localhost:8000** e o MongoDB em `localhost:27017`. Para acompanhar os
containers, use `docker compose logs -f`; para pará-los, pressione `Ctrl+C` na
janela do frontend e rode `docker compose down`. Os dados do MongoDB e do
PlanarAlly permanecem nos volumes/diretórios locais.

Esta configuração é para desenvolvimento local: antes de publicar, configure
segredos próprios, credenciais fortes para o MongoDB e acesso externo via HTTPS
e proxy reverso. Não publique o arquivo `.env`.

## Executar localmente

Na primeira vez, instale as dependências na raiz e no backend:

```powershell
npm install
npm install --prefix backend
```

Inicie cada serviço em um terminal separado, a partir da pasta raiz do projeto:

```powershell
npm run dev:mongo
```

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

Abra **http://localhost:5500**. Nesse endereço, a aplicação usa automaticamente a API local em `http://localhost:3000` e o MongoDB local. No site publicado, continua usando a API e o banco de produção.

Para encerrar cada serviço, pressione `Ctrl+C` no terminal correspondente. O banco local é executado em Docker e mantém os dados entre inicializações.

## Conta para testes locais

Use esta conta para entrar no site local:

- **Usuário:** `TesteLocal`
- **Senha:** `Teste123!`
- **Ficha disponível:** `Pessoa1`

Essa conta e a ficha foram criadas no MongoDB local; não são credenciais do site publicado. Para usar a conta, mantenha o MongoDB e o backend locais em execução.

Conta de mestre para testar o painel de gerenciamento:

- **Usuário:** `MestreLocal`
- **Senha:** `Mestre123!`

Ela existe somente no MongoDB local.

## Integração local com PlanarAlly

O arquivo `backend/.env` deve definir `PLANARALLY_URL` e `SSO_SECRET`. A URL padrão local é `http://localhost:8000`; o segredo precisa ser igual ao configurado no PlanarAlly. Reinicie o backend após alterar essas variáveis.

O botão **Abrir Tabuleiro VTT** usa `/api/mapa-sso` para gerar um token temporário. No painel do mestre, **Modo OBS** abre o grid sem os controles do PlanarAlly, para captura/transmissão. Ao salvar a ficha, o backend envia os dados de vida e condições para `/api/sync-ficha` sem atrasar o salvamento principal. As condições também podem ser alternadas no painel do token e são sincronizadas de volta para a ficha. Fora do Docker Compose, configure `DNDCHAN_INTERNAL_URL` no PlanarAlly para apontar ao backend do site.

Ao abrir um mapa pelo painel do mestre, os valores e a ordem do tracker de iniciativa do site são enviados aos tokens correspondentes no PlanarAlly. O vínculo usa as associações de fichas e tokens configuradas para o mapa, com correspondência pelo nome como alternativa. A iniciativa do site continua sendo a fonte dos valores; rodada e turno ativo não são sincronizados.

As ferramentas do grid usam português como idioma padrão; uma preferência de idioma já salva no navegador continua sendo respeitada.

Novos grids usam hexágonos de ponta como padrão. Em **Configurações do Mestre > Grid** ou nas configurações de um local, escolha entre quadrados, hexágonos de ponta ou hexágonos de lado plano. Essa mudança não altera automaticamente os grids existentes.

## Contas, aprovação e variáveis do backend

A primeira conta criada num banco vazio nasce mestre e ativa. Depois disso,
o cadastro público (`POST /api/register`, também em `/api/accounts/register`)
cria uma conta **pendente**, sem token de sessão. O mestre aprova ou recusa
no painel, pelas rotas `GET /api/mestre/contas-pendentes`,
`POST /api/mestre/contas-pendentes/:username/aprovar` e
`POST /api/mestre/contas-pendentes/:username/recusar`. Conta pendente que
tenta entrar recebe `403` com `code: "pending"`.

O aviso por email ao mestre é opcional e usa SMTP nativo do Node, sem
dependência nova. Configure no `backend/.env` (veja `backend/.env.example`):
`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` e
`MASTER_EMAIL`. Porta 465 usa TLS direto e a 587 usa STARTTLS quando o
servidor anuncia. Sem SMTP, o cadastro pendente funciona igual, o servidor
só registra um aviso no log e a aprovação segue pelo painel.

`JWT_SECRET` precisa ser um segredo aleatório próprio, com pelo menos 32
caracteres. Se ele estiver ausente ou fraco, o servidor gera um segredo
aleatório efêmero a cada boot, avisa no log e as sessões caem ao reiniciar.
Nunca há um segredo fixo conhecido de reserva no código.

O encontro montado pelo mestre fica salvo no servidor
(`GET` e `PUT /api/mestre/encontro`, só mestre) e sincroniza entre aparelhos.
Todos os pins do mapa são públicos: `GET /api/mapa-pins` devolve todos,
sem filtro, e só o mestre cria, edita ou apaga pins.
