@echo off
setlocal
title Nostaldern Auto-Sync -> GitHub (Dang theo doi thu muc)

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\Watch-And-Sync-GitHub.ps1"
if errorlevel 1 (
    echo.
    echo [LOI] Khong the chay bo theo doi tu dong.
    pause
)
endlocal
