@echo off
setlocal EnableExtensions

title Cai dat Nostaldern Admin Cloud App (Khong can tai ZIP nua)

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

echo ========================================================
echo   CAI DAT NOSTALDERN ADMIN CLOUD APP CHO WINDOWS
echo   (Mo thang web online - Khong can Node.js / npm!)
echo ========================================================
echo.

if not exist "%SCRIPT_DIR%\Install-Admin-Shortcuts.ps1" (
    echo [LOI] Khong tim thay Install-Admin-Shortcuts.ps1.
    echo Hay giai nen thu muc desktop-admin ra khoi file ZIP roi chay lai.
    echo.
    pause
    exit /b 1
)

echo Dan link web online Render cua ban ^(vi du: https://nostaldern-studio.onrender.com^).
echo Neu chua deploy Render, cu bam Enter de cai app truoc, sau nay dan link trong khay he thong.
echo.
set "CLOUD_URL="
set /p "CLOUD_URL=[1/2] Link web Render cua ban: "
if "%CLOUD_URL%"=="" set "CLOUD_URL=__PROMPT__"

echo.
set "ENABLE_STARTUP=Y"
set /p "ENABLE_STARTUP=[2/2] Tu dong chay ngam vao khay he thong khi mo Windows (Y/N, mac dinh Y)? "
if "%ENABLE_STARTUP%"=="" set "ENABLE_STARTUP=Y"

echo.
echo Dang cai dat Nostaldern Admin Cloud App vao he thong Windows...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\Install-Admin-Shortcuts.ps1" -ScriptDir "%SCRIPT_DIR%" -CloudUrl "%CLOUD_URL%" -EnableStartup "%ENABLE_STARTUP%"
if errorlevel 1 (
    echo.
    echo [LOI] Cai dat that bai. Hay xem thong bao loi o tren.
    echo.
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   CAI DAT THANH CONG!
echo   - Da cai co dinh vao: %%LOCALAPPDATA%%\NostaldernAdminStudio\app
echo   - Ban co the XOA file ZIP trong Downloads ma app van chay binh thuong!
echo   - Moi lan sua code tren AI Studio -> day len GitHub -> Render tu cap nhat.
echo   - Mo icon "Nostaldern Admin Studio" ngoai Desktop la co ban moi nhat ngay!
echo   - Muon doi link web: chuot phai icon Nostaldern o goc phai duoi man hinh.
echo ========================================================
echo.
pause
endlocal
