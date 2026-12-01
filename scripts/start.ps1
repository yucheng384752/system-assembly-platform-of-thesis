# 全自動啟動 Composer GUI：檢查 Node → 必要時安裝依賴 → 啟動案例庫服務與 dev server → 等待就緒 → 開啟瀏覽器。
# 用法：start.cmd [-Port 5173] [-NoBrowser] [-Check] [-Page aov-canvas.html] [-NoCaseStore]
# 啟動的是目前簽出的分支與工作樹內容；開始時會印出分支與提交。案例庫服務（AoV 管理的後端）需要 Node 22.13 以上。
param(
  [int]$Port = 5173,
  [switch]$NoBrowser,
  [switch]$Check,
  [string]$Page = '',
  [switch]$NoCaseStore
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail([string]$message) {
  Write-Host "[start] 失敗：$message" -ForegroundColor Red
  exit 1
}
function Info([string]$message) { Write-Host "[start] $message" }

# 1. Node 版本須符合 Vite 7 的 engines：^20.19.0 || >=22.12.0
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) { Fail '找不到 Node.js，請先安裝 Node 22.12 以上版本。' }
$nodeVersion = [version]((& node -v).TrimStart('v'))
$nodeOk = ($nodeVersion.Major -eq 20 -and $nodeVersion.Minor -ge 19) -or ($nodeVersion -ge [version]'22.12.0')
if (-not $nodeOk) { Fail "Node $nodeVersion 不符合需求（^20.19.0 或 >=22.12.0）。" }
Info "Node $nodeVersion"

# 讓使用者看見啟動的是哪個版本：分支、提交，以及有沒有未提交的變更
try {
  $branch = (& git -c "safe.directory=$root" rev-parse --abbrev-ref HEAD 2>$null)
  $commit = (& git -c "safe.directory=$root" rev-parse --short HEAD 2>$null)
  $dirty = (& git -c "safe.directory=$root" status --porcelain --untracked-files=no 2>$null)
  if ($branch -and $commit) { Info ("版本：$branch @ $commit" + $(if ($dirty) { '（含未提交的變更）' } else { '' })) }
} catch { Info '版本：無法讀取 git 資訊。' }

# 2. 依賴：node_modules 不存在或 package-lock.json 比已安裝紀錄新時，執行 npm ci
$installed = Join-Path $root 'node_modules\.package-lock.json'
$lock = Join-Path $root 'package-lock.json'
if (-not (Test-Path $installed) -or (Get-Item $lock).LastWriteTime -gt (Get-Item $installed).LastWriteTime) {
  Info '安裝依賴（npm ci）...'
  & npm.cmd ci --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci 失敗，請檢查網路或 package-lock.json。' }
} else {
  Info '依賴已是最新，略過安裝。'
}

# 3. 可選：啟動前執行型別檢查與測試
if ($Check) {
  Info '執行 typecheck 與 test...'
  & npm.cmd run typecheck
  if ($LASTEXITCODE -ne 0) { Fail 'typecheck 未通過。' }
  & npm.cmd test
  if ($LASTEXITCODE -ne 0) { Fail '測試未通過。' }
}

# 4. 連接埠：只有服務回報的工作樹（案例庫另加資料檔）與目前這份相同才沿用；另一個工作樹的服務或其他程式占用則改用下一個可用埠
function Test-PortInUse([int]$p) {
  return [bool](Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $p -State Listen -ErrorAction SilentlyContinue)
}
function Get-Instance([string]$uri) {
  try { return (Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 2).Content | ConvertFrom-Json } catch { return $null }
}
function Test-SamePath([string]$a, [string]$b) {
  if (-not $a -or -not $b) { return $false }
  # 另一個服務回報的值不一定是合法路徑；無法解析就當作不相符，不中止啟動
  try { return [IO.Path]::GetFullPath($a).TrimEnd('\') -ieq [IO.Path]::GetFullPath($b).TrimEnd('\') } catch { return $false }
}
$caseStoreDb = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $(if ($env:CASE_STORE_DB) { $env:CASE_STORE_DB } else { 'data\case-store.sqlite3' })))
function Test-CaseStore([int]$p) {
  $instance = Get-Instance "http://127.0.0.1:$p/instance"
  return [bool]($instance -and (Test-SamePath $instance.workspace $root) -and (Test-SamePath $instance.db $caseStoreDb))
}
function Test-ComposerServer([int]$p) {
  $instance = Get-Instance "http://127.0.0.1:$p/__composer-instance"
  return [bool]($instance -and (Test-SamePath $instance.workspace $root))
}
# 占用者若是可辨識的 Composer 或案例庫，說出它屬於哪個工作樹，讓使用者知道為什麼不沿用
function Write-PortOwner([int]$p, [string]$path, [string]$label) {
  $other = Get-Instance "http://127.0.0.1:$p/$path"
  if ($other -and $other.workspace) {
    Info ("連接埠 $p 上是另一個$label（工作樹 $($other.workspace)" + $(if ($other.db) { "，資料檔 $($other.db)" } else { '' }) + '），不沿用。')
  }
}
$caseStorePort = if ($env:CASE_STORE_PORT) { [int]$env:CASE_STORE_PORT } else { 18788 }
$original = $Port
while (Test-PortInUse $Port) {
  if (Test-ComposerServer $Port) {
    Info "本工作樹的 Composer 已在 http://127.0.0.1:$Port/ 執行，直接沿用。"
    if (-not $NoCaseStore -and -not (Test-CaseStore $caseStorePort)) {
      Info "提醒：127.0.0.1:$caseStorePort 上沒有本工作樹的案例庫服務，案例庫頁面可能無法使用。請關閉現有的 dev server 後重新執行 start.cmd。"
    }
    if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port/$Page" }
    exit 0
  }
  Write-PortOwner $Port '__composer-instance' ' Composer'
  $Port++
  if ($Port -gt $original + 20) { Fail "連接埠 $original 到 $Port 都被占用。" }
}
if ($Port -ne $original) { Info "連接埠 $original 已被占用，改用 $Port。" }

# 5. 啟動案例庫服務（若需要）與 dev server，等待就緒（各最多 60 秒）後開啟瀏覽器；關閉此視窗或按 Ctrl+C 即停止
#    dev server 的代理在啟動時讀 CASE_STORE_PORT，所以先決定案例庫的連接埠並設進環境變數，兩個程序才會對上。
$url = "http://127.0.0.1:$Port/$Page"
$caseStore = $null
$server = $null
try {
  if ($NoCaseStore) {
    Info '略過案例庫服務（-NoCaseStore）。'
  } elseif ($nodeVersion -lt [version]'22.13.0') {
    Info "注意：案例庫服務需要 Node 22.13 以上，目前是 $nodeVersion，案例庫頁面將無法使用。"
  } else {
    $csOriginal = $caseStorePort
    $csReused = $false
    while (Test-PortInUse $caseStorePort) {
      if (Test-CaseStore $caseStorePort) { $csReused = $true; break }
      Write-PortOwner $caseStorePort 'instance' '案例庫服務'
      $caseStorePort++
      if ($caseStorePort -gt $csOriginal + 20) { Fail "案例庫連接埠 $csOriginal 到 $caseStorePort 都被占用。" }
    }
    $env:CASE_STORE_PORT = "$caseStorePort"
    if ($csReused) {
      Info "本工作樹的案例庫服務已在 127.0.0.1:$caseStorePort 執行（資料檔 $caseStoreDb），直接沿用。"
    } else {
      Info "啟動案例庫服務：127.0.0.1:$caseStorePort"
      $caseStore = Start-Process -FilePath 'node' -ArgumentList @('services/case-store/start.mjs') -NoNewWindow -PassThru
      $csDeadline = (Get-Date).AddSeconds(60)
      while (-not (Test-CaseStore $caseStorePort)) {
        if ($caseStore.HasExited) { Fail "案例庫服務啟動失敗（exit $($caseStore.ExitCode)）。" }
        if ((Get-Date) -gt $csDeadline) { Fail '案例庫服務 60 秒內未就緒。' }
        Start-Sleep -Milliseconds 500
      }
      Info "案例庫服務就緒（資料檔 $caseStoreDb）。"
    }
  }
  Info "啟動 dev server：$url"
  $server = Start-Process -FilePath 'npm.cmd' -ArgumentList @('run', 'dev', '--', '--port', "$Port", '--strictPort') -NoNewWindow -PassThru
  $deadline = (Get-Date).AddSeconds(60)
  while (-not (Test-ComposerServer $Port)) {
    if ($server.HasExited) { Fail "dev server 啟動失敗（exit $($server.ExitCode)）。" }
    if ((Get-Date) -gt $deadline) { Fail 'dev server 60 秒內未就緒。' }
    Start-Sleep -Milliseconds 500
  }
  Info "就緒：$url（按 Ctrl+C 停止）"
  Info "獨立 AoV 畫布：http://127.0.0.1:$Port/aov-canvas.html"
  if (-not $NoBrowser) { Start-Process $url }
  Wait-Process -Id $server.Id
} finally {
  if ($server -and -not $server.HasExited) {
    Info '停止 dev server...'
    & taskkill.exe /PID $server.Id /T /F | Out-Null
  }
  if ($caseStore -and -not $caseStore.HasExited) {
    Info '停止案例庫服務...'
    & taskkill.exe /PID $caseStore.Id /T /F | Out-Null
  }
}
