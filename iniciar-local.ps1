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

function Test-HttpOnce {
    param([string]$Url)

    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        return [pscustomobject]@{ Ok = ($null -ne $response); Error = $null }
    } catch {
        # Qualquer resposta HTTP, mesmo 404, prova que o servico subiu.
        if ($_.Exception.Response) {
            return [pscustomobject]@{ Ok = $true; Error = $null }
        }
        return [pscustomobject]@{ Ok = $false; Error = $_.Exception.Message }
    }
}

function Test-HttpResponding {
    param([string[]]$Urls)

    foreach ($url in $Urls) {
        if ((Test-HttpOnce -Url $url).Ok) { return $true }
    }
    return $false
}

# Espera varios servicos ao mesmo tempo, com teto de verdade pelo relogio
# e progresso a cada 15 segundos. As portas do Compose estao presas em
# 127.0.0.1, entao o teste usa 127.0.0.1 primeiro: localhost pode cair em
# IPv6 no Windows e nao responder mesmo com o conteiner rodando.
function Wait-Services {
    param(
        [object[]]$Services,
        [int]$Seconds = 90
    )

    $pending = @{}
    $lastError = @{}
    foreach ($service in $Services) {
        $pending[$service.Name] = $service
    }

    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $nextProgress = 15
    while ($pending.Count -gt 0 -and $watch.Elapsed.TotalSeconds -lt $Seconds) {
        foreach ($name in @($pending.Keys)) {
            if ($watch.Elapsed.TotalSeconds -ge $Seconds) { break }
            $service = $pending[$name]
            foreach ($url in $service.Urls) {
                $test = Test-HttpOnce -Url $url
                if ($test.Ok) {
                    Write-Ready "$($service.Label) respondeu em $url."
                    $pending.Remove($name)
                    break
                }
                $lastError[$name] = $test.Error
            }
        }
        if ($pending.Count -eq 0) { break }

        $elapsed = [int]$watch.Elapsed.TotalSeconds
        if ($elapsed -ge $nextProgress) {
            $waiting = (@($pending.Values) | ForEach-Object { $_.Label }) -join ", "
            Write-Host "Aguardando responder: $waiting... $elapsed segundos de ate $Seconds."
            $nextProgress += 15
        }
        Start-Sleep -Seconds 1
    }
    $watch.Stop()

    $result = @{}
    foreach ($service in $Services) {
        $ready = -not $pending.ContainsKey($service.Name)
        $result[$service.Name] = $ready
        if (-not $ready) {
            Write-WarningLocal "$($service.Label) nao respondeu depois de $Seconds segundos."
            if ($service.Hint) {
                Write-Host $service.Hint
            }
            if ($lastError[$service.Name]) {
                Write-Host "Erro tecnico: $($lastError[$service.Name])"
            }
        }
    }
    return $result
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

function Invoke-DockerCapture {
    param(
        [string]$DockerPath,
        [string[]]$Arguments
    )
    # No PowerShell do Windows, erro de programa externo com
    # ErrorActionPreference Stop vira excecao e pula a espera do Docker.
    # Aqui a chamada roda em Continue e quem decide e o codigo de saida.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $lines = @()
    $code = 1
    try {
        $lines = @(& $DockerPath @Arguments 2>&1 | ForEach-Object { "$_" })
        $code = $LASTEXITCODE
        if ($null -eq $code) { $code = 0 }
    } catch {
        $lines = @($_.Exception.Message)
        $code = 1
    } finally {
        $ErrorActionPreference = $previous
    }
    return [pscustomobject]@{
        ExitCode = $code
        Lines = @($lines)
        Text = ($lines -join "`n")
    }
}

function Test-DockerEngine {
    param([string]$DockerPath)
    $result = Invoke-DockerCapture -DockerPath $DockerPath -Arguments @("info", "--format", "{{.ServerVersion}}")
    $version = ($result.Lines | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1)
    $ok = ($result.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($version))
    $technical = ($result.Lines | Where-Object { $_ -match "failed to connect|dockerDesktopLinuxEngine|error during connect" } | Select-Object -First 1)
    if (-not $technical) {
        $technical = ($result.Lines | Where-Object { $_ -and $_.Trim() } | Select-Object -Last 1)
    }
    return [pscustomobject]@{ Ok = $ok; Technical = $technical }
}

function Ensure-DockerContext {
    param([string]$DockerPath)
    $show = Invoke-DockerCapture -DockerPath $DockerPath -Arguments @("context", "show")
    $current = ($show.Lines | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1)
    if ($current) { $current = $current.Trim() }
    if (-not $current -or $current -eq "desktop-linux" -or $current -eq "default") {
        return
    }
    $list = Invoke-DockerCapture -DockerPath $DockerPath -Arguments @("context", "ls", "--format", "{{.Name}}")
    $names = @($list.Lines | ForEach-Object { $_.Trim() })
    if ($names -contains "desktop-linux") {
        Write-Host "Contexto do Docker estava em $current. Trocando para desktop-linux, que e o motor Linux da mesa..."
        $use = Invoke-DockerCapture -DockerPath $DockerPath -Arguments @("context", "use", "desktop-linux")
        if ($use.ExitCode -eq 0) {
            Write-Ready "contexto do Docker em desktop-linux."
        } else {
            Write-WarningLocal "nao consegui trocar o contexto do Docker. Se der erro, abra o Docker Desktop e confira se esta em conteineres Linux."
        }
    } else {
        Write-WarningLocal "contexto atual do Docker: $current. Se der erro, abra o Docker Desktop e confira se esta em conteineres Linux, nao Windows."
    }
}

function Wait-DockerEngine {
    param(
        [string]$DockerPath,
        [int]$Seconds = 300
    )
    $elapsed = 0
    $last = $null
    while ($elapsed -lt $Seconds) {
        Start-Sleep -Seconds 5
        $elapsed += 5
        $test = Test-DockerEngine -DockerPath $DockerPath
        if ($test.Ok) { return $test }
        $last = $test
        if (($elapsed % 15) -eq 0 -and $elapsed -lt $Seconds) {
            Write-Host "Aguardando o motor do Docker ficar pronto... $elapsed segundos de ate 5 minutos."
        }
    }
    return $last
}

function Get-DockerHelpText {
    param([AllowEmptyString()][string]$Technical)
    $lines = @(
        "O motor Linux do Docker nao respondeu.",
        "Confira, nesta ordem:",
        "1. Abra o Docker Desktop e espere o icone dele parar de animar, com o motor rodando.",
        "2. Confira se o Docker Desktop esta em conteineres Linux, nao Windows.",
        "3. Se quiser conferir o WSL 2, abra um terminal e rode: wsl --status",
        "Depois rode o iniciar-local.bat de novo. Abrir o Docker Desktop antes, e esperar ele ficar pronto, costuma resolver."
    )
    if (-not [string]::IsNullOrWhiteSpace($Technical)) {
        $lines += "Erro tecnico: $Technical"
    }
    return ($lines -join "`n")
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
    $dockerPath = $docker.Source

    Ensure-DockerContext -DockerPath $dockerPath
    $test = Test-DockerEngine -DockerPath $dockerPath
    if ($test.Ok) {
        Write-Ready "Docker ja estava rodando."
        return $dockerPath
    }

    $desktop = Find-DockerDesktop
    if (-not $desktop) {
        throw "O Docker Desktop nao esta instalado ou nao pode ser iniciado. Instale em https://www.docker.com/products/docker-desktop/ e tente de novo."
    }

    Write-Host "O motor do Docker ainda nao respondeu. Iniciando o Docker Desktop automaticamente..."
    Start-Process -FilePath $desktop | Out-Null
    $test = Wait-DockerEngine -DockerPath $dockerPath -Seconds 300
    if ($test -and $test.Ok) {
        Write-Ready "Docker Desktop iniciou e o motor respondeu."
        return $dockerPath
    }
    $technical = $null
    if ($test) { $technical = $test.Technical }
    throw (Get-DockerHelpText -Technical $technical)
}

function Invoke-ComposeUp {
    param([string]$DockerPath)
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        if ($attempt -eq 1) {
            Write-Host "Iniciando MongoDB, backend e Mapa Grid..."
        } else {
            Write-Host "Tentando iniciar os servicos de novo..."
        }
        $previous = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $lines = @()
        $code = 1
        try {
            & $DockerPath compose up -d --build 2>&1 | ForEach-Object {
                $line = "$_"
                Write-Host $line
                $lines += $line
            }
            $code = $LASTEXITCODE
            if ($null -eq $code) { $code = 0 }
        } catch {
            $lines += $_.Exception.Message
            $code = 1
        } finally {
            $ErrorActionPreference = $previous
        }
        if ($code -eq 0) { return }

        $pipeError = ($lines | Where-Object { $_ -match "dockerDesktopLinuxEngine|failed to connect to the docker API" } | Select-Object -First 1)
        if ($pipeError -and $attempt -eq 1) {
            Write-WarningLocal "o motor do Docker caiu ou ainda estava subindo. Esperando ele responder para tentar uma vez de novo..."
            $desktop = Find-DockerDesktop
            if ($desktop) {
                Start-Process -FilePath $desktop | Out-Null
            }
            $test = Wait-DockerEngine -DockerPath $DockerPath -Seconds 300
            if ($test -and $test.Ok) {
                Write-Ready "motor do Docker respondeu de novo."
                continue
            }
            $technical = $pipeError
            if ($test -and $test.Technical) { $technical = $test.Technical }
            throw (Get-DockerHelpText -Technical $technical)
        }

        $technical = $pipeError
        if (-not $technical) {
            $technical = ($lines | Where-Object { $_ -and $_.Trim() } | Select-Object -Last 1)
        }
        $message = "Nao consegui iniciar MongoDB, backend e Mapa Grid pelo Docker Compose."
        if ($technical) { $message += "`nErro tecnico: $technical" }
        throw $message
    }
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
    if ((Get-EnvValue -Path $RootEnv -Key "PLANARALLY_URL") -eq "http://localhost:8000") {
        Set-EnvValue -Path $RootEnv -Key "PLANARALLY_URL" -Value "http://127.0.0.1:8000"
    }
    Ensure-EnvValue -Path $RootEnv -Key "PLANARALLY_URL" -DefaultValue "http://127.0.0.1:8000" -Description "endereco local do Mapa Grid" | Out-Null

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

    if ((Get-EnvValue -Path $BridgeEnv -Key "VTT_BASE_URL") -eq "http://localhost:8000") {
        Set-EnvValue -Path $BridgeEnv -Key "VTT_BASE_URL" -Value "http://127.0.0.1:8000"
    }
    Ensure-EnvValue -Path $BridgeEnv -Key "VTT_BASE_URL" -DefaultValue "http://127.0.0.1:8000" -Description "endereco local do VTT" | Out-Null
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
    Invoke-ComposeUp -DockerPath $dockerPath

    # 6. Frontend e ponte sobem ja, sem esperar backend e Mapa Grid.
    $frontendStarted = $false
    if (Test-HttpResponding -Urls @("http://127.0.0.1:5500/", "http://localhost:5500/")) {
        Write-Ready "frontend ja estava respondendo."
        $frontendStarted = $true
    } elseif ($nodeInfo.Available -and $frontendDepsReady) {
        Write-Host "Iniciando frontend local..."
        Start-Process -FilePath "cmd.exe" `
            -ArgumentList @("/k", "title Site D-D Frontend && npm run dev:frontend") `
            -WorkingDirectory $Root | Out-Null
        $frontendStarted = $true
    } else {
        Write-WarningLocal "frontend local nao iniciou porque o Node.js ou as dependencias dele nao estao prontos."
    }

    $bridgeStarted = $false
    if (-not $nodeInfo.BridgeReady) {
        Write-WarningLocal "ponte do Discord nao iniciou por causa da versao do Node.js."
    } elseif ([string]::IsNullOrWhiteSpace($bridgeToken)) {
        Write-WarningLocal "ponte do Discord nao iniciou porque o token do bot ainda nao foi informado."
    } elseif (-not $bridgeDepsReady) {
        Write-WarningLocal "ponte do Discord nao iniciou porque as dependencias dela nao ficaram prontas."
    } elseif (Test-BridgeAlreadyRunning) {
        Write-Ready "ponte do Discord ja estava rodando."
        $bridgeStarted = $true
    } else {
        Write-Host "Iniciando a ponte do Discord em janela propria..."
        Start-Process -FilePath "cmd.exe" `
            -ArgumentList @("/k", "title Site D-D Ponte Discord && npm start") `
            -WorkingDirectory $BridgeDir | Out-Null
        $bridgeStarted = $true
        Write-Ready "ponte do Discord iniciada. Se o Mapa Grid demorar, ela tenta de novo sozinha e o log fica na janela Site D-D Ponte Discord."
    }

    # 7. Esperar todo mundo junto, com teto e progresso. Mesmo se algo
    # nao responder, as telas abrem e o aviso diz onde conferir.
    $services = @(
        [pscustomobject]@{
            Name = "backend"; Label = "backend"
            Urls = @("http://127.0.0.1:3000/api/health", "http://localhost:3000/api/health")
            Hint = "Confira o conteiner backend no Docker Desktop: clique nele para ver o log e mande print se ele estiver parado ou reiniciando."
        },
        [pscustomobject]@{
            Name = "vtt"; Label = "Mapa Grid"
            Urls = @("http://127.0.0.1:8000/api/version", "http://localhost:8000/api/version")
            Hint = "Confira o conteiner planarally no Docker Desktop: clique nele para ver o log e mande print se ele estiver parado ou reiniciando."
        }
    )
    if ($frontendStarted) {
        $services += [pscustomobject]@{
            Name = "frontend"; Label = "site"
            Urls = @("http://127.0.0.1:5500/", "http://localhost:5500/")
            Hint = "Confira a janela Site D-D Frontend e mande print do erro que aparecer nela."
        }
    }
    $ready = Wait-Services -Services $services -Seconds 90
    $backendReady = [bool]$ready["backend"]
    $vttReady = [bool]$ready["vtt"]
    $frontendReady = $frontendStarted -and [bool]$ready["frontend"]

    # 8. Abrir as telas mesmo se algum servico ainda nao respondeu.
    Write-Step "Abrindo as telas"
    Start-Process "http://127.0.0.1:5500" | Out-Null
    if ($frontendReady) {
        Write-Ready "site aberto em http://127.0.0.1:5500."
    } else {
        Write-WarningLocal "site aberto em http://127.0.0.1:5500 mesmo sem responder ainda. Se a pagina nao carregar, confira os avisos acima."
    }
    Start-Process "http://127.0.0.1:8000" | Out-Null
    if ($vttReady) {
        Write-Ready "Mapa Grid aberto em http://127.0.0.1:8000."
    } else {
        Write-WarningLocal "Mapa Grid aberto em http://127.0.0.1:8000 mesmo sem responder ainda. Se a pagina nao carregar, confira o conteiner planarally no Docker Desktop."
    }

    Write-Host ""
    Write-Host "Resumo"
    Write-Host "Site:       http://127.0.0.1:5500"
    Write-Host "Backend:    http://127.0.0.1:3000"
    Write-Host "Mapa Grid:  http://127.0.0.1:8000"
    Write-Host "MongoDB:    127.0.0.1:27017"
    if ($bridgeStarted) {
        Write-Host "Discord:    ponte rodando na janela Site D-D Ponte Discord"
    } else {
        Write-Host "Discord:    ponte desligada nesta execucao, confira os avisos acima"
    }
    if (-not $backendReady -or -not $vttReady) {
        Write-Host ""
        Write-Host "Algum servico nao respondeu a tempo. Abra o Docker Desktop,"
        Write-Host "clique no conteiner que nao respondeu, backend ou planarally,"
        Write-Host "veja o log dele e mande print se ele estiver parado ou reiniciando."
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
