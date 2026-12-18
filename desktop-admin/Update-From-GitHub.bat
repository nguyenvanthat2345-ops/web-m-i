@echo off
setlocal EnableExtensions EnableDelayedExpansion

title Cap nhat nhanh Nostaldern tu GitHub

REM ---------------------------------------------------------------------------
REM Chay ban sao tam trong %TEMP% de khi git pull ghi de chinh file .bat nay,
REM cmd.exe khong bi lech vi tri doc dong (tranh loi 'node_modules)'...).
REM ---------------------------------------------------------------------------
if /I not "%~1"=="--runner" (
    set "ORIG_SCRIPT_DIR=%~dp0"
    if "!ORIG_SCRIPT_DIR:~-1!"=="\" set "ORIG_SCRIPT_DIR=!ORIG_SCRIPT_DIR:~0,-1!"
    for %%I in ("!ORIG_SCRIPT_DIR!\..") do set "ORIG_ROOT_DIR=%%~fI"
    set "TEMP_RUNNER=%TEMP%\Nostaldern-Update-Runner.bat"
    copy /Y "%~f0" "!TEMP_RUNNER!" >nul
    call "!TEMP_RUNNER!" --runner "!ORIG_ROOT_DIR!" "!ORIG_SCRIPT_DIR!"
    set "RUNNER_ERR=!ERRORLEVEL!"
    del /F /Q "!TEMP_RUNNER!" >nul 2>&1
    exit /b !RUNNER_ERR!
)

set "ROOT_DIR=%~2"
set "SCRIPT_DIR=%~3"

echo ========================================================
echo   CAP NHAT NHANH NOSTALDERN TU GITHUB - 1-CLICK
echo   Thu muc: %ROOT_DIR%
echo ========================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [LOI] May tinh chua cai Git.
    echo Tai Git mien phi tai: https://git-scm.com/download/win
    echo Hoac dung che do Cloud Online [Setup-Cloud-Admin.bat] de khong can Git hay Node.js!
    echo.
    pause
    exit /b 1
)

echo [1/4] Dang kiem tra khoa API [.env]...
if exist "%ROOT_DIR%\.env" (
    echo   [OK] Da phat hien file .env - he thong se GIU NGUYEN 100%% khoa API cua ban.
) else (
    echo   [LUU Y] Chua co file .env. Ban co the tao file .env chua GEMINI_API_KEY="...".
)

set "HASH_BEFORE="
for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 '%ROOT_DIR%\package.json').Hash"`) do set "HASH_BEFORE=%%H"

set "GIT_ERR=0"
if not exist "%ROOT_DIR%\.git" goto :first_link

echo.
echo [2/4] Dang keo code moi nhat tu GitHub...
pushd "%ROOT_DIR%"
git fetch origin
if errorlevel 1 (
    set "GIT_ERR=1"
    popd
    goto :after_git
)
git pull --ff-only
set "GIT_ERR=%ERRORLEVEL%"
if not "!GIT_ERR!"=="0" (
    echo   [TU DONG XU LY] Phat hien thay doi cuc bo - dang sao luu tam vao git stash truoc khi dong bo...
    git stash push -m "auto-backup-before-update" >nul 2>&1
    git show-ref --verify --quiet refs/remotes/origin/main
    if not errorlevel 1 (
        git reset --hard origin/main
        set "GIT_ERR=!ERRORLEVEL!"
    ) else (
        git reset --hard origin/master
        set "GIT_ERR=!ERRORLEVEL!"
    )
    echo   [LUU Y] Neu ban co sua code cuc bo, ban sao luu van an toan trong: git stash list
)
popd
goto :after_git

:first_link
echo.
echo [LIEN KET LAN DAU] Thu muc nay duoc tai dang ZIP nen chua noi voi GitHub.
echo Dan link kho GitHub cua ban vao day de tu dong lien ket [giu nguyen .env va node_modules]:
echo Vi du: https://github.com/ten-cua-ban/nostaldern.git
echo.
set "REPO_URL="
set /p "REPO_URL=Link GitHub: "
if "!REPO_URL!"=="" (
    echo [HUY] Ban chua nhap link GitHub.
    pause
    exit /b 1
)
echo.
echo [2/4] Dang lien ket va keo ban moi nhat tu GitHub...
pushd "%ROOT_DIR%"
git init
git remote remove origin >nul 2>&1
git remote add origin "!REPO_URL!"
git fetch origin
if errorlevel 1 (
    popd
    echo.
    echo [LOI] Khong ket noi duoc kho GitHub. Hay kiem tra lai link hoac quyen truy cap repo.
    pause
    exit /b 1
)
git show-ref --verify --quiet refs/remotes/origin/main
if not errorlevel 1 (
    git checkout -f -B main origin/main
    set "GIT_ERR=!ERRORLEVEL!"
) else (
    git checkout -f -B master origin/master
    set "GIT_ERR=!ERRORLEVEL!"
)
popd

:after_git
if not "!GIT_ERR!"=="0" (
    echo.
    echo [LOI] Khong the cap nhat tu dong tu GitHub - ma loi !GIT_ERR!.
    echo Co the ban da sua file thu cong tren may. Hay kiem tra bang lenh: git status
    echo.
    pause
    exit /b 1
)

set "HASH_AFTER="
for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 '%ROOT_DIR%\package.json').Hash"`) do set "HASH_AFTER=%%H"

echo.
if "%HASH_BEFORE%"=="%HASH_AFTER%" (
    if exist "%ROOT_DIR%\node_modules\.bin\vite.cmd" (
        echo [3/4] package.json khong doi - BO QUA npm install [giu nguyen node_modules]!
        goto :after_install
    )
)

echo [3/4] Phat hien thu vien moi trong package.json - dang cap nhat node_modules...
pushd "%ROOT_DIR%"
call npm install
set "NPM_ERR=%ERRORLEVEL%"
popd
if not "%NPM_ERR%"=="0" (
    echo [CANH BAO] npm install gap loi %NPM_ERR%. Hay thu chay lai voi Run as administrator.
)

:after_install
echo.
echo [4/4] Dang khoi dong lai Nostaldern Admin Studio...
if exist "%SCRIPT_DIR%\NostaldernAdmin.exe" (
    "%SCRIPT_DIR%\NostaldernAdmin.exe" --stop >nul 2>&1
    timeout /t 1 /nobreak >nul
    start "" "%SCRIPT_DIR%\NostaldernAdmin.exe"
)

echo.
echo ========================================================
echo   CAP NHAT HOAN TAT! [.env va node_modules duoc giu nguyen]
echo ========================================================
echo.
pause
endlocal
