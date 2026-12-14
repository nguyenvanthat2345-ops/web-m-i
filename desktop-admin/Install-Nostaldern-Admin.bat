@echo off
setlocal EnableExtensions

title Cai dat Nostaldern Admin Studio cho Windows

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "ROOT_DIR=%%~fI"

echo ==============================================
echo   CAI DAT NOSTALDERN ADMIN STUDIO CHO WINDOWS
echo ==============================================
echo Thu muc du an: %ROOT_DIR%
echo.

if not exist "%ROOT_DIR%\package.json" (
    echo [LOI] Khong tim thay package.json trong thu muc cha.
    echo Hay giai nen TOAN BO file ZIP ra thu muc co dinh ^(vi du D:\nostaldern^)
    echo va chay lai file desktop-admin\Install-Nostaldern-Admin.bat ben trong thu muc do.
    echo ^(Khong nhap dup truc tiep file .bat khi dang mo file .zip!^)
    echo.
    pause
    exit /b 1
)

if not exist "%SCRIPT_DIR%\Install-Admin-Shortcuts.ps1" (
    echo [LOI] Thieu file Install-Admin-Shortcuts.ps1 trong thu muc desktop-admin.
    echo Hay giai nen day du toan bo thu muc du an roi chay lai.
    echo.
    pause
    exit /b 1
)

echo "%ROOT_DIR%" | findstr /i /c:"\Downloads\" /c:"\AppData\Local\Temp\" >nul
if not errorlevel 1 (
    echo [CANH BAO] Ban dang de du an trong thu muc Downloads hoac Temp:
    echo   %ROOT_DIR%
    echo Windows Defender thuong chan npm cai thu vien ^(loi EPERM^) o Downloads,
    echo va neu sau nay di chuyen thu muc thi icon Desktop se bao khong tim thay file.
    echo Khuyen nghi: Copy toan bo thu muc sang D:\nostaldern hoac C:\nostaldern roi cai.
    echo.
)

where node >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js tren may tinh.
    echo Hay cai Node.js LTS tai https://nodejs.org roi chay lai.
    echo.
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay npm tren may tinh.
    echo Hay cai lai Node.js LTS roi chay lai.
    echo.
    pause
    exit /b 1
)

if exist "%ROOT_DIR%\node_modules\.bin\vite.cmd" goto :deps_ok

echo [1/3] Dang cai dat thu vien du an...
pushd "%ROOT_DIR%"
call npm install
set "NPM_ERR=%ERRORLEVEL%"
popd
if not "%NPM_ERR%"=="0" goto :npm_failed
goto :after_deps

:deps_ok
echo [1/3] Thu vien du an da san sang.
goto :after_deps

:npm_failed
echo.
echo [LOI] Cai dat thu vien that bai ^(ma loi %NPM_ERR%^).
echo Cach khac phuc nhanh:
echo   1. Chuyen thu muc du an ra khoi Downloads, vi du: D:\nostaldern
echo   2. Dong VS Code hoac cua so dang mo thu muc nay
echo   3. Chuot phai Install-Nostaldern-Admin.bat -^> Run as administrator
echo.
pause
exit /b 1

:after_deps
echo.
set "ENABLE_STARTUP=Y"
set /p "ENABLE_STARTUP=[2/3] Tu dong khoi dong ngam vao khay he thong khi mo Windows (Y/N, mac dinh Y)? "
if "%ENABLE_STARTUP%"=="" set "ENABLE_STARTUP=Y"

echo.
echo [3/3] Dang cai sau Nostaldern Admin Studio vao Windows...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\Install-Admin-Shortcuts.ps1" -EnableStartup "%ENABLE_STARTUP%"
if errorlevel 1 (
    echo.
    echo [LOI] Cai dat app / tich hop Windows that bai. Hay xem thong bao loi phia tren.
    echo.
    pause
    exit /b 1
)

echo.
echo ==============================================
echo   CAI DAT HOAN TAT!
echo   Nostaldern Admin Studio da tich hop sau vao Windows:
echo   1. Icon Desktop ^& Start Menu ^(co the chuot phai -^> Pin to taskbar^)
echo   2. Bieu tuong thuong truc o khay he thong ^(goc phai duoi gan dong ho^)
echo   3. Co mat trong Windows Settings -^> Apps -^> Installed apps
echo   4. Bam Win+R -^> go: nostaldern-admin -^> Enter de mo ngay
echo   Luu y: Giu co dinh thu muc "%ROOT_DIR%".
echo ==============================================
echo.
pause
endlocal
