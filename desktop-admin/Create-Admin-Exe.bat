@echo off
setlocal EnableExtensions

title Tao file .exe cho Nostaldern Admin Studio

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
for %%I in ("%SCRIPT_DIR%\..") do set "ROOT_DIR=%%~fI"

echo ==============================================================
echo   TAO FILE .EXE CHO NOSTALDERN ADMIN STUDIO
echo ==============================================================
echo.

if not exist "%SCRIPT_DIR%\Build-Exe.ps1" (
    echo [LOI] Khong tim thay file Build-Exe.ps1 trong thu muc desktop-admin.
    echo Hay giai nen day du toan bo file ZIP ra thu muc co dinh ^(vi du D:\nostaldern^).
    echo.
    pause
    exit /b 1
)

if not exist "%ROOT_DIR%\package.json" (
    echo [LOI] Khong tim thay package.json tai "%ROOT_DIR%".
    echo Hay giu file nay trong thu muc desktop-admin cua du an.
    echo.
    pause
    exit /b 1
)

echo Dang bien dich NostaldernAdmin.exe co san icon logo Nostaldern...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\Build-Exe.ps1"
if errorlevel 1 (
    echo.
    echo [LOI] Khong the tao NostaldernAdmin.exe.
    echo Ban van co the dung file Launch-Nostaldern-Admin.vbs.
    echo.
    pause
    exit /b 1
)

if exist "%SCRIPT_DIR%\NostaldernAdmin.exe" (
    echo.
    echo ==============================================================
    echo   THANH CONG! Da tao file app:
    echo   "%SCRIPT_DIR%\NostaldernAdmin.exe"
    echo.
    echo   Luu y: Giu file .exe nay ben trong thu muc desktop-admin.
    echo   De dua ra Desktop, hay chay Install-Nostaldern-Admin.bat
    echo   hoac chuot phai -^> Send to -^> Desktop ^(create shortcut^).
    echo ==============================================================
) else (
    echo [THONG BAO] He thong khong co trinh bien dich .NET csc.exe.
    echo Ban co the dung file Launch-Nostaldern-Admin.vbs.
)

echo.
pause
endlocal
