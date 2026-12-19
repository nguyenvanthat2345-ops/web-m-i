param(
  [int]$DebounceSeconds = 12,
  [switch]$SkipTests
)

$ErrorActionPreference = 'Continue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = (Resolve-Path (Join-Path $ScriptDir '..')).Path
Set-Location $RootDir

function Write-Log {
  param([string]$Message, [string]$Color = 'Gray')
  $ts = Get-Date -Format 'HH:mm:ss'
  Write-Host "[$ts] $Message" -ForegroundColor $Color
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Log 'LOI: May tinh chua cai Git.' 'Red'
  exit 1
}

if (-not (Test-Path (Join-Path $RootDir '.git'))) {
  Write-Log 'LOI: Thu muc nay chua lien ket GitHub (.git). Hay chay Update-From-GitHub.bat lan dau.' 'Red'
  exit 1
}

$IgnoreRegex = '(\\|/|^)(\.git|node_modules|dist|dev-dist|\.wrangler|coverage|\.aistudio)(\\|/|$)|\.env(\.|$)|\.log$|\.tmp$|desktop-admin(\\|/)NostaldernAdmin\.exe$'

$watcher = New-Object System.IO.FileSystemWatcher
$watcher.Path = $RootDir
$watcher.IncludeSubdirectories = $true
$watcher.NotifyFilter = [System.IO.NotifyFilters]'FileName, LastWrite, DirectoryName, Size'
$watcher.EnableRaisingEvents = $true

$script:PendingChange = $false
$script:LastEventAt = Get-Date
$script:ChangedSamples = New-Object System.Collections.Generic.HashSet[string]

$handler = {
  param($sender, $e)
  $rel = $e.FullPath.Replace($RootDir, '').TrimStart('\', '/')
  if (-not $rel) { return }
  if ($rel -match $IgnoreRegex) { return }
  $script:PendingChange = $true
  $script:LastEventAt = Get-Date
  [void]$script:ChangedSamples.Add($rel)
}

$sub1 = Register-ObjectEvent -InputObject $watcher -EventName Changed -Action $handler
$sub2 = Register-ObjectEvent -InputObject $watcher -EventName Created -Action $handler
$sub3 = Register-ObjectEvent -InputObject $watcher -EventName Deleted -Action $handler
$sub4 = Register-ObjectEvent -InputObject $watcher -EventName Renamed -Action $handler

Write-Host '================================================================' -ForegroundColor Cyan
Write-Host '  NOSTALDERN AUTO-WATCH -> GITHUB PIPELINE (DANG CHAY NEN)' -ForegroundColor Cyan
Write-Host "  Thu muc theo doi : $RootDir" -ForegroundColor Cyan
Write-Host "  Thoi gian cho    : ${DebounceSeconds}s sau khi ngung sua file" -ForegroundColor Cyan
Write-Host '  Bao ve           : Tu bo qua .env, node_modules, dist' -ForegroundColor Cyan
Write-Host '  Nhan Ctrl+C de dung theo doi.' -ForegroundColor DarkGray
Write-Host '================================================================' -ForegroundColor Cyan

function Invoke-GitAutoSync {
  $samples = @($script:ChangedSamples | Select-Object -First 4)
  $sampleCount = $script:ChangedSamples.Count
  $script:ChangedSamples.Clear()

  $statusLines = @(git status --porcelain | Where-Object { $_ -and ($_ -notmatch '\.env($|\.)') })
  if ($statusLines.Count -eq 0) {
    Write-Log 'Khong co thay doi nao can dong bo.' 'DarkGray'
    return
  }

  Write-Log "Phat hien $sampleCount thay doi ($($samples -join ', ')). Dang kiem tra chat luong code..." 'Yellow'

  if (-not $SkipTests) {
    npm run lint *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Log 'TAM DUNG PUSH: npm run lint bao loi. Hay sua loi TypeScript/ESLint truoc!' 'Red'
      return
    }
    npm test *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-Log 'TAM DUNG PUSH: npm test co test that bai. Khong day code loi len GitHub!' 'Red'
      return
    }
  }

  git add -A
  # Extra safety: never stage .env or .dev.vars files at any folder depth
  $sensitiveStaged = @(git diff --cached --name-only | Where-Object { $_ -match '(^|/|\\)(\.env(\..+)?|\.dev\.vars)$' })
  if ($sensitiveStaged.Count -gt 0) {
    git reset -- $sensitiveStaged 2>$null | Out-Null
  }

  $staged = @(git diff --cached --name-only)
  if ($staged.Count -eq 0) {
    Write-Log 'Khong co file hop le de commit.' 'DarkGray'
    return
  }

  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if (-not $branch -or $branch -eq 'HEAD') { $branch = 'main' }

  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  $commitMsg = "chore(auto-sync): update $($staged.Count) file(s) [$stamp]"
  git commit -m $commitMsg *> $null
  if ($LASTEXITCODE -ne 0) {
    Write-Log 'Khong the tao commit.' 'Red'
    return
  }

  Write-Log "Dang day $($staged.Count) file len GitHub ($branch)..." 'Cyan'
  git push origin $branch 2>$null
  if ($LASTEXITCODE -ne 0) {
    Write-Log 'Remote co commit moi, dang git pull --rebase roi push lai...' 'Yellow'
    git pull --rebase origin $branch *> $null
    if ($LASTEXITCODE -eq 0) {
      git push origin $branch *> $null
    }
  }

  if ($LASTEXITCODE -eq 0) {
    Write-Log "THANH CONG! Da dong bo len GitHub -> Render & Admin se tu nhan ban moi." 'Green'
  } else {
    Write-Log 'LOI: Chua day duoc len GitHub. Kiem tra mang hoac xung dot Git.' 'Red'
  }
}

try {
  while ($true) {
    Start-Sleep -Milliseconds 1000
    if ($script:PendingChange) {
      $elapsed = ((Get-Date) - $script:LastEventAt).TotalSeconds
      if ($elapsed -ge $DebounceSeconds) {
        $script:PendingChange = $false
        Invoke-GitAutoSync
      }
    }
  }
} finally {
  $watcher.EnableRaisingEvents = $false
  Unregister-Event -SubscriptionId $sub1.Id -ErrorAction SilentlyContinue
  Unregister-Event -SubscriptionId $sub2.Id -ErrorAction SilentlyContinue
  Unregister-Event -SubscriptionId $sub3.Id -ErrorAction SilentlyContinue
  Unregister-Event -SubscriptionId $sub4.Id -ErrorAction SilentlyContinue
  $watcher.Dispose()
  Write-Log 'Da dung bo theo doi tu dong.' 'Yellow'
}
