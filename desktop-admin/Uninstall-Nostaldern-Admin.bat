@echo off
setlocal
title Go cai dat Nostaldern Admin Studio

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

echo Dang go cai dat Nostaldern Admin Studio khoi Windows...
if exist "%SCRIPT_DIR%\NostaldernAdmin.exe" (
    "%SCRIPT_DIR%\NostaldernAdmin.exe" --stop
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "Get-Process -Name 'NostaldernAdmin' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " ^
    "$pids = @(); " ^
    "try { $pids += (Get-NetTCPConnection -LocalPort 3100 -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique) } catch {}; " ^
    "foreach ($id in ($pids | Sort-Object -Unique)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }; " ^
    "$paths = @(" ^
    "  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Nostaldern Admin Studio.lnk')," ^
    "  (Join-Path ([Environment]::GetFolderPath('Programs')) 'Nostaldern Admin Studio.lnk')," ^
    "  (Join-Path ([Environment]::GetFolderPath('Startup')) 'Nostaldern Admin Background.lnk')" ^
    "); " ^
    "foreach ($p in $paths) { if (Test-Path $p) { Remove-Item -Force $p; Write-Host ('Da xoa: ' + $p) } }; " ^
    "Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'NostaldernAdminStudio' -ErrorAction SilentlyContinue; " ^
    "Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NostaldernAdminStudio' -Recurse -Force -ErrorAction SilentlyContinue; " ^
    "Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\nostaldern-admin.exe' -Recurse -Force -ErrorAction SilentlyContinue; " ^
    "Remove-Item -Path 'HKCU:\Software\Classes\nostaldern-admin' -Recurse -Force -ErrorAction SilentlyContinue;"

echo Da go sach Nostaldern Admin Studio khoi Windows ^(ma nguon va du lieu Firebase van giu nguyen^).
pause
endlocal
