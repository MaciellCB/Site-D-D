@echo off
setlocal
cd /d "%~dp0"

if not exist ".env" (
    echo Arquivo .env nao encontrado.
    echo Copie .env.example para .env e configure JWT_SECRET e SSO_SECRET.
    pause
    exit /b 1
)

set "DOCKER_DESKTOP="
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
    set "DOCKER_DESKTOP=%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
)
if not defined DOCKER_DESKTOP if exist "%ProgramFiles(x86)%\Docker\Docker\Docker Desktop.exe" (
    set "DOCKER_DESKTOP=%ProgramFiles(x86)%\Docker\Docker\Docker Desktop.exe"
)
if not defined DOCKER_DESKTOP if exist "%LocalAppData%\Docker\Docker Desktop.exe" (
    set "DOCKER_DESKTOP=%LocalAppData%\Docker\Docker Desktop.exe"
)
if not defined DOCKER_DESKTOP if exist "%LocalAppData%\Programs\Docker\Docker\Docker Desktop.exe" (
    set "DOCKER_DESKTOP=%LocalAppData%\Programs\Docker\Docker\Docker Desktop.exe"
)

if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" (
    set "PATH=%ProgramFiles%\Docker\Docker\resources\bin;%PATH%"
) else if exist "%ProgramFiles(x86)%\Docker\Docker\resources\bin\docker.exe" (
    set "PATH=%ProgramFiles(x86)%\Docker\Docker\resources\bin;%PATH%"
)

where docker >nul 2>&1
if errorlevel 1 (
    echo Docker nao foi encontrado. Instale o Docker Desktop e tente novamente.
    pause
    exit /b 1
)

docker info >nul 2>&1
if errorlevel 1 (
    if not defined DOCKER_DESKTOP (
        echo O Docker Desktop nao esta instalado ou nao pode ser iniciado.
        pause
        exit /b 1
    )
    echo Iniciando Docker Desktop automaticamente...
    start "" "%DOCKER_DESKTOP%"
    call :wait_for_docker
    if errorlevel 1 (
        echo O Docker Engine nao iniciou em ate 5 minutos.
        echo Verifique o Docker Desktop e tente novamente.
        pause
        exit /b 1
    )
)

if not exist "node_modules\.bin\serve.cmd" (
    echo Instalando as dependencias do frontend...
    call npm install
    if errorlevel 1 goto failed
)

echo Iniciando MongoDB, backend e Mapa Grid...
docker compose up -d --build
if errorlevel 1 goto failed

echo Iniciando frontend local...
start "Site D-D Frontend" /D "%~dp0" cmd /k "npm run dev:frontend"

curl.exe --fail --silent --show-error --retry 30 --retry-delay 1 --retry-all-errors ^
    http://localhost:5500/ >nul
if errorlevel 1 (
    echo O frontend nao ficou disponivel em http://localhost:5500.
    echo Confira a janela "Site D-D Frontend".
    pause
    exit /b 1
)

start "" "http://localhost:5500"

echo.
echo Frontend:   http://localhost:5500
echo Backend:    http://localhost:3000
echo Mapa Grid:  http://localhost:8000
echo MongoDB:    localhost:27017
echo.
echo Para encerrar, feche a janela do frontend com Ctrl+C e execute:
echo docker compose down
pause
exit /b 0

:wait_for_docker
for /L %%i in (1,1,60) do (
    docker info >nul 2>&1
    if not errorlevel 1 exit /b 0
    timeout /t 5 /nobreak >nul
)
exit /b 1

:failed
echo.
echo Nao foi possivel iniciar o ambiente. Confira as mensagens acima.
pause
exit /b 1
