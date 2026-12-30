# Inicio local do Site D-D.
# Este script e chamado pelo iniciar-local.bat. Ele prepara o que falta,
# sem sobrescrever configuracao existente, sobe os servicos e abre as telas.
# Nenhum segredo e mostrado na tela.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$BridgeDir = Join-Path $Root "vtt\discord-bridge"
$RootEnv = Join-Path $Root ".env"
$BridgeEnv = Join-Path $BridgeDir ".env"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host $Message
}

function Write-Ready {
    param([string]$Message)
    Write-Host "Pronto: $Message"
}

function Write-WarningLocal {
    param([string]$Message)
    Write-Host "Aviso: $Message"
}

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return -join ($bytes | ForEach-Object { $_.ToString("x2") })
}

function Test-Placeholder {
    param([AllowEmptyString()][string]$Value)

    if ([string]::IsNullOrWhiteSpace($Value)) { return $true }
    $v = $Value.Trim()
    if ($v -match '^(replace-with-|token-falso-|segredo-falso-|criador-de-exemplo/|0{5,}$)') {
        return $true
    }
    return $false
}

function Get-EnvValue {
    param(
        [string]$Path,
        [string]$Key
    )

    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $pattern = '^\s*' + [regex]::Escape($Key) + '\s*=\s*(.*)$'
    $found = $null
    foreach ($line in Get-Content -LiteralPath $Path) {
        if ($line -match $pattern) {
            $found = $Matches[1].Trim()
            if ($found.Length -ge 2) {
                $first = $found.Substring(0, 1)
                $last = $found.Substring($found.Length - 1, 1)
                if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
                    $found = $found.Substring(1, $found.Length - 2)
                }
            }
        }
    }
    return $found
}

function Set-EnvValue {
    param(
        [string]$Path,
        [string]$Key,
        [string]$Value
    )

    $directory = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $directory)) {
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
    }

    $lines = @()
    if (Test-Path -LiteralPath $Path) {
        $lines = @(Get-Content -LiteralPath $Path)
    }

    $pattern = '^\s*' + [regex]::Escape($Key) + '\s*='
    $replaced = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $pattern) {
            $lines[$i] = "$Key=$Value"
            $replaced = $true
        }
    }
    if (-not $replaced) {
        $lines += "$Key=$Value"
    }

    # UTF8 sem BOM: o Docker Compose e o Node leem sem problema.
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($Path, [string[]]$lines, $utf8NoBom)
}

function Ensure-EnvValue {
    param(
        [string]$Path,
        [string]$Key,
        [string]$DefaultValue,
        [string]$Description
    )

    $current = Get-EnvValue -Path $Path -Key $Key
    if (Test-Placeholder $current) {
        Set-EnvValue -Path $Path -Key $Key -Value $DefaultValue
        Write-Host "Configurado: $Description."
        return $DefaultValue
    }
    return $current
}

function Ensure-EnvSecret {
    param(
        [string]$Path,
        [string]$Key,
        [string]$Description
    )

    $current = Get-EnvValue -Path $Path -Key $Key
    if (Test-Placeholder $current) {
        $secret = New-RandomSecret
        Set-EnvValue -Path $Path -Key $Key -Value $secret
        Write-Host "Gerado automaticamente: $Description."
        return $secret
    }
    return $current
}

function Read-MaskedToken {
    if ([Console]::IsInputRedirected) {
        return ""
    }

    Write-Host ""
    Write-Host "Primeira vez da ponte do Discord."
    Write-Host "Cole o token do bot e pressione Enter. Ele nao aparece na tela"
    Write-Host "e fica salvo so no arquivo local vtt\discord-bridge\.env."
    Write-Host "Se ainda nao tiver o token, pressione Enter para pular por agora."
    $secure = Read-Host "Token do bot" -AsSecureString
    if ($secure.Length -eq 0) { return "" }

    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim()
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $secure.Dispose()
    }
}

function Get-NodeInfo {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) {
        $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    }
    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCommand) {
        $npmCommand = Get-Command npm -ErrorAction SilentlyContinue
    }

    if (-not $nodeCommand -or -not $npmCommand) {
        return [pscustomobject]@{
            Available = $false
            BridgeReady = $false
            Version = $null
            NpmPath = $null
            Problem = "Node.js e npm nao foram encontrados."
        }
    }

    $versionText = (& $nodeCommand.Source --version 2>$null | Select-Object -First 1)
    if ($versionText -notmatch '^v(\d+)\.(\d+)\.(\d+)') {
        return [pscustomobject]@{
            Available = $true
            BridgeReady = $false
            Version = $versionText
            NpmPath = $npmCommand.Source
            Problem = "Nao consegui conferir a versao do Node.js."
        }
    }

    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    $bridgeReady = ($major -gt 22) -or ($major -eq 22 -and $minor -ge 12)
    $problem = $null
    if (-not $bridgeReady) {
        $problem = "O Node.js atual e $versionText, mas a ponte do Discord precisa da versao 22.12 ou mais nova."
    }

    return [pscustomobject]@{
        Available = $true
        BridgeReady = $bridgeReady
        Version = $versionText
        NpmPath = $npmCommand.Source
        Problem = $problem
    }
}

function Get-DependencyHash {
    param([string]$Directory)

    $parts = @()
    foreach ($name in @("package.json", "package-lock.json")) {
        $file = Join-Path $Directory $name
        if (Test-Path -LiteralPath $file) {
            $parts += (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
        } else {
            $parts += "sem-$name"
        }
    }

    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes(($parts -join "|"))
        $hashBytes = $sha.ComputeHash($bytes)
        return -join ($hashBytes | ForEach-Object { $_.ToString("x2") })
    } finally {
        $sha.Dispose()
    }
}

function Ensure-Dependencies {
    param(
        [string]$Directory,
        [string]$Label,
        [string]$SentinelRelativePath,
        [string]$NpmPath
    )

    $nodeModules = Join-Path $Directory "node_modules"
    $sentinel = Join-Path $Directory $SentinelRelativePath
    $marker = Join-Path $nodeModules ".iniciar-local-deps.sha256"
    $currentHash = Get-DependencyHash -Directory $Directory

    $needsInstall = $false
    $reason = ""
    if (-not (Test-Path -LiteralPath $nodeModules) -or -not (Test-Path -LiteralPath $sentinel)) {
        $needsInstall = $true
        $reason = "ainda nao estava instalado"
    } elseif (-not (Test-Path -LiteralPath $marker)) {
        # Instalacao antiga, feita antes deste marcador existir. Como as
        # dependencias ja estao no lugar, nao instala de novo: so registra.
        Set-Content -LiteralPath $marker -Value $currentHash -Encoding ASCII
        Write-Ready "dependencias de $Label ja estavam instaladas."
        return $true
    } else {
        $savedHash = (Get-Content -LiteralPath $marker -Raw).Trim()
        if ($savedHash -ne $currentHash) {
            $needsInstall = $true
            $reason = "package.json ou package-lock.json mudou"
        }
    }

    if (-not $needsInstall) {
        Write-Ready "dependencias de $Label ja estavam instaladas e iguais."
        return $true
    }

    Write-Host "Instalando dependencias de $Label ($reason)..."
    Push-Location $Directory
    try {
        & $NpmPath install | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-WarningLocal "npm install de $Label terminou com erro $LASTEXITCODE. Confira as mensagens acima."
            return $false
        }
    } finally {
        Pop-Location
    }

    if (-not (Test-Path -LiteralPath $nodeModules)) {
        New-Item -ItemType Directory -Path $nodeModules -Force | Out-Null
    }
    Set-Content -LiteralPath $marker -Value $currentHash -Encoding ASCII
    Write-Ready "dependencias de $Label instaladas."
    return $true
}

function Test-HttpResponding {
    param([string]$Url)

    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        return ($null -ne $response)
    } catch {
        # Qualquer resposta HTTP, mesmo 404, prova que o servico subiu.
        if ($_.Exception.Response) { return $true }
        return $false
    }
}

function Wait-Http {
    param(
        [string]$Url,
        [string]$Label,
        [int]$Seconds = 60
    )

    for ($i = 0; $i -lt $Seconds; $i++) {
        if (Test-HttpResponding -Url $Url) {
            Write-Ready "$Label respondeu em $Url."
            return $true
        }
        Start-Sleep -Seconds 1
    }
    Write-WarningLocal "$Label nao respondeu em $Url depois de $Seconds segundos."
    return $false
}

function Join-PathIfBase {
    param(
        [AllowEmptyString()][string]$Base,
        [string]$Child
    )
    if ([string]::IsNullOrWhiteSpace($Base)) { return $null }
    return Join-Path $Base $Child
}

function Find-DockerDesktop {
    $candidates = @(
        (Join-PathIfBase $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"),
        (Join-PathIfBase ${env:ProgramFiles(x86)} "Docker\Docker\Docker Desktop.exe"),
        (Join-PathIfBase $env:LocalAppData "Docker\Docker Desktop.exe"),
        (Join-PathIfBase $env:LocalAppData "Programs\Docker\Docker\Docker Desktop.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }
    return $null
}

function Ensure-Docker {
    $dockerBinDirs = @(
        (Join-PathIfBase $env:ProgramFiles "Docker\Docker\resources\bin"),
        (Join-PathIfBase ${env:ProgramFiles(x86)} "Docker\Docker\resources\bin")
    )
    foreach ($dir in $dockerBinDirs) {
        if ($dir -and (Test-Path -LiteralPath (Join-Path $dir "docker.exe"))) {
            if ($env:Path -notlike "*$dir*") {
                $env:Path = "$dir;$env:Path"
            }
            break
        }
    }

    $docker = Get-Command docker.exe -ErrorAction SilentlyContinue
    if (-not $docker) {
        $docker = Get-Command docker -ErrorAction SilentlyContinue
    }
    if (-not $docker) {
        throw "Docker nao foi encontrado. Instale o Docker Desktop em https://www.docker.com/products/docker-desktop/ e rode o iniciar-local.bat de novo."
    }

    & $docker.Source info *> $null
    if ($LASTEXITCODE -eq 0) {
        Write-Ready "Docker ja estava rodando."
        return $docker.Source
    }

    $desktop = Find-DockerDesktop
    if (-not $desktop) {
        throw "O Docker Desktop nao esta instalado ou nao pode ser iniciado. Instale em https://www.docker.com/products/docker-desktop/ e tente de novo."
    }

    Write-Host "Iniciando o Docker Desktop automaticamente..."
    Start-Process -FilePath $desktop | Out-Null
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 5
        & $docker.Source info *> $null
        if ($LASTEXITCODE -eq 0) {
            Write-Ready "Docker Desktop iniciou."
            return $docker.Source
        }
    }
    throw "O Docker Engine nao iniciou em ate 5 minutos. Verifique o Docker Desktop e tente de novo."
}

function Test-BridgeAlreadyRunning {
    try {
        $processes = Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'cmd.exe'" -ErrorAction Stop
        foreach ($process in $processes) {
            if ($process.CommandLine -and (
                $process.CommandLine -like "*Site D-D Ponte Discord*" -or
                $process.CommandLine -like "*discord-bridge*" -or
                $process.CommandLine -like "*--env-file-if-exists=.env*src/index.js*"
            )) {
                return $true
            }
        }
    } catch {
        # Sem conseguir conferir, e melhor nao abrir outra ponte igual.
        return $false
    }
    return $false
}

try {
    Set-Location $Root
    Write-Host "Site D-D local"
    Write-Host "Preparando configuracao, servicos e telas..."

    # 1. .env da raiz, sem trocar segredo ja configurado.
    Write-Step "Configuracao principal"
    if (-not (Test-Path -LiteralPath $RootEnv)) {
        $example = Join-Path $Root ".env.example"
        if (Test-Path -LiteralPath $example) {
            Copy-Item -LiteralPath $example -Destination $RootEnv
            Write-Host "Criado .env da raiz a partir do .env.example."
        } else {
            New-Item -ItemType File -Path $RootEnv | Out-Null
            Write-Host "Criado .env da raiz."
        }
    } else {
        Write-Ready ".env da raiz ja existia, mantendo o que ja estava configurado."
    }
    Ensure-EnvSecret -Path $RootEnv -Key "JWT_SECRET" -Description "segredo JWT da raiz" | Out-Null
    Ensure-EnvSecret -Path $RootEnv -Key "SSO_SECRET" -Description "segredo SSO da raiz" | Out-Null
    Ensure-EnvValue -Path $RootEnv -Key "PLANARALLY_URL" -DefaultValue "http://localhost:8000" -Description "endereco local do Mapa Grid" | Out-Null

    # 2. Node, sem travar o resto se faltar ou estiver velho para a ponte.
    Write-Step "Node.js"
    $nodeInfo = Get-NodeInfo
    if ($nodeInfo.Available) {
        Write-Ready "Node.js $($nodeInfo.Version) encontrado."
    }
    if ($nodeInfo.Problem) {
        Write-WarningLocal $nodeInfo.Problem
        Write-Host "Instale ou atualize o Node.js LTS em https://nodejs.org/ e rode o iniciar-local.bat de novo."
        Write-Host "O restante vai subir sem a ponte do Discord."
    }

    # 3. .env da ponte, completando so o que falta.
    Write-Step "Configuracao da ponte do Discord"
    $bridgeEnvExisted = Test-Path -LiteralPath $BridgeEnv
    if (-not $bridgeEnvExisted) {
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllLines(
            $BridgeEnv,
            [string[]]@(
                "# Configuracao local da ponte do Discord. Este arquivo fica fora do git.",
                "# Criado pelo iniciar-local.bat. Token e segredo nunca vao para o repositorio."
            ),
            $utf8NoBom
        )
        Write-Host "Criado .env da ponte do Discord."
    } else {
        Write-Ready ".env da ponte ja existia, completando so o que faltar."
    }

    Ensure-EnvValue -Path $BridgeEnv -Key "DISCORD_GUILD_ID" -DefaultValue "1288894985588052090" -Description "servidor do Discord da mesa" | Out-Null

    $singleChannel = Get-EnvValue -Path $BridgeEnv -Key "DISCORD_VOICE_CHANNEL_ID"
    $channelList = Get-EnvValue -Path $BridgeEnv -Key "DISCORD_VOICE_CHANNEL_IDS"
    $masterId = Get-EnvValue -Path $BridgeEnv -Key "DISCORD_MASTER_USER_ID"
    $hasFixedChannelConfig = (-not (Test-Placeholder $singleChannel)) -and (Test-Placeholder $channelList) -and (Test-Placeholder $masterId)
    if (-not $hasFixedChannelConfig) {
        Ensure-EnvValue -Path $BridgeEnv -Key "DISCORD_VOICE_CHANNEL_IDS" -DefaultValue "1486438694692061205,1486438721988333839,1486438783460315188" -Description "canais de voz permitidos da mesa" | Out-Null
        Ensure-EnvValue -Path $BridgeEnv -Key "DISCORD_MASTER_USER_ID" -DefaultValue "548224277606826012" -Description "usuario mestre que o bot segue" | Out-Null
        if (Test-Placeholder $singleChannel) {
            Set-EnvValue -Path $BridgeEnv -Key "DISCORD_VOICE_CHANNEL_ID" -Value ""
        }
    } else {
        Write-Ready "modo de canal fixo da ponte mantido como ja estava."
    }

    Ensure-EnvValue -Path $BridgeEnv -Key "VTT_BASE_URL" -DefaultValue "http://localhost:8000" -Description "endereco local do VTT" | Out-Null
    Ensure-EnvValue -Path $BridgeEnv -Key "VTT_ROOM" -DefaultValue "MestreLocal/Pamonhas" -Description "sala padrao do VTT, editavel no .env da ponte" | Out-Null

    $bridgeToken = Get-EnvValue -Path $BridgeEnv -Key "DISCORD_BOT_TOKEN"
    if (Test-Placeholder $bridgeToken) {
        $typedToken = Read-MaskedToken
        if (-not [string]::IsNullOrWhiteSpace($typedToken)) {
            Set-EnvValue -Path $BridgeEnv -Key "DISCORD_BOT_TOKEN" -Value $typedToken
            $bridgeToken = $typedToken
            Write-Ready "token do bot salvo no .env local da ponte."
        } else {
            $bridgeToken = ""
            Write-WarningLocal "token do bot nao informado. A ponte fica desligada nesta execucao e o restante sobe normalmente."
        }
    } else {
        Write-Ready "token do bot ja estava configurado."
    }

    # Segredo da ponte igual nos dois lados, gerando so se faltar.
    $rootBridgeSecret = Get-EnvValue -Path $RootEnv -Key "DISCORD_BRIDGE_SECRET"
    $bridgeSecret = Get-EnvValue -Path $BridgeEnv -Key "DISCORD_BRIDGE_SECRET"
    if ((Test-Placeholder $rootBridgeSecret) -and (Test-Placeholder $bridgeSecret)) {
        $bridgeSecret = New-RandomSecret
        Set-EnvValue -Path $BridgeEnv -Key "DISCORD_BRIDGE_SECRET" -Value $bridgeSecret
        Set-EnvValue -Path $RootEnv -Key "DISCORD_BRIDGE_SECRET" -Value $bridgeSecret
        Write-Host "Gerado automaticamente: segredo da ponte, igual no VTT e na ponte."
    } elseif (Test-Placeholder $rootBridgeSecret) {
        Set-EnvValue -Path $RootEnv -Key "DISCORD_BRIDGE_SECRET" -Value $bridgeSecret
        Write-Host "Segredo da ponte copiado para o .env da raiz, para o VTT receber o mesmo valor."
    } elseif (Test-Placeholder $bridgeSecret) {
        Set-EnvValue -Path $BridgeEnv -Key "DISCORD_BRIDGE_SECRET" -Value $rootBridgeSecret
        Write-Host "Segredo da ponte copiado do .env da raiz para a ponte."
    } elseif ($rootBridgeSecret -ne $bridgeSecret) {
        Set-EnvValue -Path $RootEnv -Key "DISCORD_BRIDGE_SECRET" -Value $bridgeSecret
        Write-WarningLocal "os segredos da ponte estavam diferentes. O .env da raiz foi alinhado com o da ponte, sem mostrar nenhum valor."
    } else {
        Write-Ready "segredo da ponte ja estava igual nos dois lados."
    }

    # 4. Dependencias, so instalando se faltar ou mudar.
    $frontendDepsReady = $false
    $bridgeDepsReady = $false
    if ($nodeInfo.Available) {
        Write-Step "Dependencias"
        $frontendDepsReady = Ensure-Dependencies `
            -Directory $Root `
            -Label "frontend" `
            -SentinelRelativePath "node_modules\.bin\serve.cmd" `
            -NpmPath $nodeInfo.NpmPath
        if ($nodeInfo.BridgeReady) {
            $bridgeDepsReady = Ensure-Dependencies `
                -Directory $BridgeDir `
                -Label "ponte do Discord" `
                -SentinelRelativePath "node_modules\discord.js\package.json" `
                -NpmPath $nodeInfo.NpmPath
        }
    }

    # 5. Docker, backend e Mapa Grid.
    Write-Step "Servicos"
    $dockerPath = Ensure-Docker
    Write-Host "Iniciando MongoDB, backend e Mapa Grid..."
    & $dockerPath compose up -d --build
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose up terminou com erro $LASTEXITCODE. Confira as mensagens acima."
    }

    $backendReady = Wait-Http -Url "http://localhost:3000" -Label "backend" -Seconds 90
    $vttReady = Wait-Http -Url "http://localhost:8000" -Label "Mapa Grid" -Seconds 90

    # 6. Frontend local, sem abrir janela duplicada se ja estiver no ar.
    $frontendReady = Test-HttpResponding -Url "http://localhost:5500"
    if ($frontendReady) {
        Write-Ready "frontend ja estava respondendo em http://localhost:5500."
    } elseif ($nodeInfo.Available -and $frontendDepsReady) {
        Write-Host "Iniciando frontend local..."
        Start-Process -FilePath "cmd.exe" `
            -ArgumentList @("/k", "title Site D-D Frontend && npm run dev:frontend") `
            -WorkingDirectory $Root | Out-Null
        $frontendReady = Wait-Http -Url "http://localhost:5500" -Label "frontend" -Seconds 30
    } else {
        Write-WarningLocal "frontend local nao iniciou porque o Node.js ou as dependencias dele nao estao prontos."
    }

    # 7. Ponte do Discord em janela propria, sem derrubar o resto.
    $bridgeStarted = $false
    if (-not $nodeInfo.BridgeReady) {
        Write-WarningLocal "ponte do Discord nao iniciou por causa da versao do Node.js."
    } elseif ([string]::IsNullOrWhiteSpace($bridgeToken)) {
        Write-WarningLocal "ponte do Discord nao iniciou porque o token do bot ainda nao foi informado."
    } elseif (-not $bridgeDepsReady) {
        Write-WarningLocal "ponte do Discord nao iniciou porque as dependencias dela nao ficaram prontas."
    } elseif (-not $vttReady) {
        Write-WarningLocal "ponte do Discord nao iniciou porque o Mapa Grid nao respondeu."
    } elseif (Test-BridgeAlreadyRunning) {
        Write-Ready "ponte do Discord ja estava rodando."
        $bridgeStarted = $true
    } else {
        Write-Host "Iniciando a ponte do Discord em janela propria..."
        Start-Process -FilePath "cmd.exe" `
            -ArgumentList @("/k", "title Site D-D Ponte Discord && npm start") `
            -WorkingDirectory $BridgeDir | Out-Null
        $bridgeStarted = $true
        Write-Ready "ponte do Discord iniciada. O log dela fica na janela Site D-D Ponte Discord."
    }

    # 8. Abrir as telas.
    Write-Step "Abrindo as telas"
    if ($frontendReady) {
        Start-Process "http://localhost:5500" | Out-Null
        Write-Ready "site aberto em http://localhost:5500."
    }
    if ($vttReady) {
        Start-Process "http://localhost:8000" | Out-Null
        Write-Ready "Mapa Grid aberto em http://localhost:8000."
    }

    Write-Host ""
    Write-Host "Resumo"
    Write-Host "Site:       http://localhost:5500"
    Write-Host "Backend:    http://localhost:3000"
    Write-Host "Mapa Grid:  http://localhost:8000"
    Write-Host "MongoDB:    localhost:27017"
    if ($bridgeStarted) {
        Write-Host "Discord:    ponte rodando na janela Site D-D Ponte Discord"
    } else {
        Write-Host "Discord:    ponte desligada nesta execucao, confira os avisos acima"
    }
    Write-Host ""
    Write-Host "Para encerrar: feche as janelas do frontend e da ponte com Ctrl+C"
    Write-Host "e execute docker compose down nesta pasta."
} catch {
    Write-Host ""
    Write-Host "Nao foi possivel iniciar o ambiente."
    Write-Host $_.Exception.Message
    if (-not [Console]::IsInputRedirected) {
        Read-Host "Pressione Enter para fechar" | Out-Null
    }
    exit 1
}

if (-not [Console]::IsInputRedirected) {
    Read-Host "Pressione Enter para fechar esta janela" | Out-Null
}
exit 0
