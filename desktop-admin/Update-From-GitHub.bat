@echo off
setlocal EnableExtensions

title Cap nhat nhanh Nostaldern tu GitHub (Giu nguyen .env & node_modules)

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "ROOT_DIR=%%~fI"

echo ========================================================
echo   CAP NHAT NHANH NOSTALDERN TU GITHUB (1-CLICK)
echo   Thu muc: %ROOT_DIR%
echo ========================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [LOI] May tinh chua cai Git.
    echo Tai Git mien phi tai: https://git-scm.com/download/win
    echo Hoac dung che do Cloud Online ^(Setup-Cloud-Admin.bat^) de khong can Git hay Node.js!
    echo.
    pause
    exit /b 1
)

if not exist "%ROOT_DIR%\.git" (
    echo [THONG BAO] Thu muc nay chua lien ket kho GitHub ^(.git^).
    echo Hay clone du an tu GitHub 1 lan bang lenh:
    echo   git clone https://github.com/TEN-CUA-BAN/nostaldern.git D:\nostaldern
    echo Sau do chay lai file nay bat cu luc nao de cap nhat trong 2 giay!
    echo.
    pause
    exit /b 1
)

echo [1/4] Dang kiem tra khoa API (.env)...
if exist "%ROOT_DIR%\.env" (
    echo   [OK] Da phat hien file .env - he thong se GIU NGUYEN 100%% khoa API cua ban.
) else (
    echo   [LUU Y] Chua co file .env. Ban co the tao file .env chua GEMINI_API_KEY="...".
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 '%ROOT_DIR%\package.json').Hash"`) do set "HASH_BEFORE=%%H"

echo.
echo [2/4] Dang keo code moi nhat tu GitHub...
pushd "%ROOT_DIR%"
git pull --ff-only
set "GIT_ERR=%ERRORLEVEL%"
popd

if not "%GIT_ERR%"=="0" (
    echo.
    echo [LOI] Khong the cap nhat tu dong tu GitHub ^(ma loi %GIT_ERR%^).
    echo Co the ban da sua file thu cong tren may. Hay kiem tra bang lenh: git status
    echo.
    pause
    exit /b 1
)

for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 '%ROOT_DIR%\package.json').Hash"`) do set "HASH_AFTER=%%H"

echo.
if "%HASH_BEFORE%"=="%HASH_AFTER%" (
    if exist "%ROOT_DIR%\node_modules\.bin\vite.cmd" (
        echo [3/4] package.json khong doi - BO QUA npm install ^(giu nguyen node_modules^)!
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
echo   CAP NHAT HOAN TAT! (.env va node_modules duoc giu nguyen)
echo ========================================================
echo.
pause
endlocal
