@echo off
setlocal
title Dung Nostaldern Admin Studio

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

echo Dang dung Nostaldern Admin Studio va dich vu cong 3000...
if exist "%SCRIPT_DIR%\NostaldernAdmin.exe" (
    "%SCRIPT_DIR%\NostaldernAdmin.exe" --stop
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "Get-Process -Name 'NostaldernAdmin' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " ^
    "$pids = @(); " ^
    "try { $pids += (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique) } catch {}; " ^
    "if ($pids.Count -eq 0) { " ^
    "  netstat -ano | Select-String ':3000\s+.*LISTENING\s+(\d+)$' | ForEach-Object { $pids += [int]$_.Matches[0].Groups[1].Value } " ^
    "}; " ^
    "$pids = $pids | Sort-Object -Unique; " ^
    "foreach ($id in $pids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }"

echo Da dung xong.
pause
endlocal
