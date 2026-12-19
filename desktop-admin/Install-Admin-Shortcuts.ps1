param(
    [string]$ScriptDir = $PSScriptRoot,
    [string]$RootDir = '',
    [string]$EnableStartup = 'Y',
    [string]$CloudUrl = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ScriptDir)) {
    $ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$ScriptDir = $ScriptDir.TrimEnd('\')

if ([string]::IsNullOrWhiteSpace($RootDir)) {
    $RootDir = Split-Path -Parent $ScriptDir
}
$RootDir = $RootDir.TrimEnd('\')

$isCloudInstall = -not [string]::IsNullOrWhiteSpace($CloudUrl)
$localAppBase = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'NostaldernAdminStudio'
$permanentAppDir = Join-Path $localAppBase 'app'

$buildExeScript = Join-Path $ScriptDir 'Build-Exe.ps1'
$sourceIco = Join-Path $ScriptDir 'nostaldern-admin.ico'
$sourceUninstallBat = Join-Path $ScriptDir 'Uninstall-Nostaldern-Admin.bat'

if ($isCloudInstall) {
    # Install standalone EXE + icon into permanent %LOCALAPPDATA%\NostaldernAdminStudio\app
    # so deleting the Downloads ZIP folder never breaks shortcuts!
    New-Item -ItemType Directory -Path $permanentAppDir -Force | Out-Null
    $targetExeDir = $permanentAppDir
    $workingDir = $permanentAppDir
    if (Test-Path $sourceIco) {
        Copy-Item -Path $sourceIco -Destination (Join-Path $permanentAppDir 'nostaldern-admin.ico') -Force
    }
    if (Test-Path $sourceUninstallBat) {
        Copy-Item -Path $sourceUninstallBat -Destination (Join-Path $permanentAppDir 'Uninstall-Nostaldern-Admin.bat') -Force
    }
    $icoPath = Join-Path $permanentAppDir 'nostaldern-admin.ico'
    $uninstallBat = Join-Path $permanentAppDir 'Uninstall-Nostaldern-Admin.bat'
}
else {
    $targetExeDir = $ScriptDir
    $workingDir = $RootDir
    $icoPath = $sourceIco
    $uninstallBat = $sourceUninstallBat
}

$exePath = Join-Path $targetExeDir 'NostaldernAdmin.exe'
$vbsPath = Join-Path $ScriptDir 'Launch-Nostaldern-Admin.vbs'
$bgVbsPath = Join-Path $ScriptDir 'Start-Admin-Background.vbs'

if (Test-Path $buildExeScript) {
    try {
        & $buildExeScript -ScriptDir $ScriptDir -OutDir $targetExeDir
    }
    catch {
        Write-Host '[CANH BAO] Khong tao duoc file .exe, se dung Launch-Nostaldern-Admin.vbs.'
    }
}

$useExe = Test-Path $exePath
if (-not $useExe -and -not (Test-Path $vbsPath)) {
    throw "Khong tim thay NostaldernAdmin.exe hoac Launch-Nostaldern-Admin.vbs tai $targetExeDir"
}

# Persist Cloud or Local mode configuration cleanly in %LOCALAPPDATA%\NostaldernAdminStudio\config.txt
New-Item -ItemType Directory -Path $localAppBase -Force | Out-Null
$configPath = Join-Path $localAppBase 'config.txt'
$hasProjectPkg = (-not [string]::IsNullOrWhiteSpace($RootDir)) -and (Test-Path (Join-Path $RootDir 'package.json'))
$savedProjectRoot = if ($hasProjectPkg) { $RootDir } else { '' }
if ($isCloudInstall) {
    $cleanUrl = $CloudUrl.Trim()
    if ($cleanUrl -eq '__PROMPT__') {
        $cfgLines = @(
            '# Nostaldern Admin Studio Windows Config',
            'MODE=cloud',
            "PROJECT_ROOT=$savedProjectRoot",
            'CLOUD_URL='
        )
    }
    else {
        if ($cleanUrl -notmatch '^https?://') {
            $cleanUrl = 'https://' + $cleanUrl
        }
        $cleanUrl = $cleanUrl.TrimEnd('/')
        $cleanUrl = $cleanUrl -replace '/\?mode=admin$', ''
        $cleanUrl = $cleanUrl -replace '/admin-studio$', ''
        $cfgLines = @(
            '# Nostaldern Admin Studio Windows Config',
            'MODE=cloud',
            "PROJECT_ROOT=$savedProjectRoot",
            "CLOUD_URL=$cleanUrl"
        )
    }
    Set-Content -Path $configPath -Value $cfgLines -Encoding ASCII
    Write-Host "[OK] Da luu cau hinh Cloud Online tai: $configPath"
}
elseif (-not (Test-Path $configPath)) {
    $cfgLines = @(
        '# Nostaldern Admin Studio Windows Config',
        'MODE=local',
        "PROJECT_ROOT=$savedProjectRoot",
        'CLOUD_URL='
    )
    Set-Content -Path $configPath -Value $cfgLines -Encoding ASCII
}

$ws = New-Object -ComObject WScript.Shell
$wscriptPath = Join-Path $env:SystemRoot 'System32\wscript.exe'

function New-AdminShortcut {
    param([string]$ShortcutPath)

    $parent = Split-Path -Parent $ShortcutPath
    if (-not (Test-Path $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }

    $sc = $ws.CreateShortcut($ShortcutPath)
    if ($useExe) {
        $sc.TargetPath = $exePath
        $sc.Arguments = ''
    }
    else {
        $sc.TargetPath = $wscriptPath
        $sc.Arguments = '"' + $vbsPath + '"'
    }
    $sc.WorkingDirectory = $workingDir
    if (Test-Path $icoPath) {
        $sc.IconLocation = $icoPath + ',0'
    }
    $sc.Description = 'Nostaldern Admin Studio'
    $sc.Save()
}

# 1. Desktop & Start Menu shortcuts
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Nostaldern Admin Studio.lnk'
$startMenuLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Nostaldern Admin Studio.lnk'
$oldStartupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Nostaldern Admin Background.lnk'

New-AdminShortcut -ShortcutPath $desktopLnk
New-AdminShortcut -ShortcutPath $startMenuLnk

Write-Host "[OK] Desktop shortcut: $desktopLnk"
Write-Host "[OK] Start Menu shortcut: $startMenuLnk"

if (Test-Path $oldStartupLnk) {
    Remove-Item -Path $oldStartupLnk -Force -ErrorAction SilentlyContinue
}

# 2. Register deep Windows OS integration in HKCU
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\NostaldernAdminStudio'
$appPathKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\nostaldern-admin.exe'
$protoKey = 'HKCU:\Software\Classes\nostaldern-admin'
$protoCmdKey = 'HKCU:\Software\Classes\nostaldern-admin\shell\open\command'

$iconRegValue = if (Test-Path $icoPath) { "$icoPath,0" } elseif ($useExe) { "$exePath,0" } else { '' }
$launchCommand = if ($useExe) { "`"$exePath`"" } else { "`"$wscriptPath`" `"$vbsPath`"" }

New-Item -Path $uninstallKey -Force | Out-Null
Set-ItemProperty -Path $uninstallKey -Name 'DisplayName' -Value 'Nostaldern Admin Studio'
Set-ItemProperty -Path $uninstallKey -Name 'Publisher' -Value 'Nostaldern Studio'
Set-ItemProperty -Path $uninstallKey -Name 'DisplayVersion' -Value '2.0.0'
Set-ItemProperty -Path $uninstallKey -Name 'InstallLocation' -Value $workingDir
Set-ItemProperty -Path $uninstallKey -Name 'UninstallString' -Value "cmd.exe /c `"$uninstallBat`""
Set-ItemProperty -Path $uninstallKey -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $uninstallKey -Name 'NoRepair' -Value 1 -Type DWord
if ($iconRegValue) {
    Set-ItemProperty -Path $uninstallKey -Name 'DisplayIcon' -Value $iconRegValue
}
Write-Host '[OK] Da dang ky trong Windows Settings -> Apps (Installed apps).'

if ($useExe) {
    New-Item -Path $appPathKey -Force | Out-Null
    Set-ItemProperty -Path $appPathKey -Name '(Default)' -Value $exePath
    Set-ItemProperty -Path $appPathKey -Name 'Path' -Value $targetExeDir
    Write-Host '[OK] Da dang ky lenh mo nhanh Win+R -> go: nostaldern-admin'
}

New-Item -Path $protoKey -Force | Out-Null
Set-ItemProperty -Path $protoKey -Name '(Default)' -Value 'URL:Nostaldern Admin Studio Protocol'
Set-ItemProperty -Path $protoKey -Name 'URL Protocol' -Value ''
if ($iconRegValue) {
    New-Item -Path "$protoKey\DefaultIcon" -Force | Out-Null
    Set-ItemProperty -Path "$protoKey\DefaultIcon" -Name '(Default)' -Value $iconRegValue
}
New-Item -Path $protoCmdKey -Force | Out-Null
Set-ItemProperty -Path $protoCmdKey -Name '(Default)' -Value $launchCommand
Write-Host '[OK] Da dang ky giao thuc Windows: nostaldern-admin://'

if ($EnableStartup -match '^[Yy]') {
    if (-not (Test-Path $runKey)) {
        New-Item -Path $runKey -Force | Out-Null
    }
    if ($useExe) {
        Set-ItemProperty -Path $runKey -Name 'NostaldernAdminStudio' -Value "`"$exePath`" --tray"
        Write-Host '[OK] Da bat tu dong chay ngam vao khay he thong (System Tray) khi mo Windows.'
    }
    elseif (Test-Path $bgVbsPath) {
        Set-ItemProperty -Path $runKey -Name 'NostaldernAdminStudio' -Value "`"$wscriptPath`" `"$bgVbsPath`""
        Write-Host '[OK] Da bat tu dong chay ngam cung Windows.'
    }
}
else {
    Remove-ItemProperty -Path $runKey -Name 'NostaldernAdminStudio' -ErrorAction SilentlyContinue
}

if ($useExe) {
    Start-Process -FilePath $exePath -ArgumentList '--tray' -WorkingDirectory $workingDir
    Write-Host '[OK] Da kich hoat bieu tuong Nostaldern tren khay he thong Windows (goc phai duoi).'
}
