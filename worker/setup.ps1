# お小遣い手帖 初回セットアップ（Windows PowerShell）
# 使い方: worker フォルダで  powershell -ExecutionPolicy Bypass -File .\setup.ps1
# 2回目以降に実行しても安全（作成済みのものは飛ばす）。
# 親のリンクだけ作り直す:  powershell -ExecutionPolicy Bypass -File .\setup.ps1 -NewParentLink
param([switch]$NewParentLink)
Set-Location $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# wrangler を cmd 経由で実行（PowerShell 5.1 が警告で止まらないように）
function Wr([string]$argline) {
  $out = cmd /c "npx wrangler $argline 2>&1"
  $code = $LASTEXITCODE
  $text = ($out | Out-String)
  Write-Host $text
  return @{ text = $text; code = $code }
}
function Fail([string]$msg) {
  Write-Host ''
  Write-Host "× $msg" -ForegroundColor Red
  Write-Host '   この画面の内容をそのままClaudeに見せてね（.links.txt の中身は見せなくてOK）' -ForegroundColor Red
  exit 1
}

Write-Host '== 1/5 部品のインストール ==' -ForegroundColor Cyan
cmd /c "npm install --no-fund --no-audit 2>&1"
if ($LASTEXITCODE -ne 0) { Fail 'npm install に失敗' }

Write-Host '== 2/5 Cloudflare のログイン確認 ==' -ForegroundColor Cyan
$who = Wr 'whoami'
if ($who.text -match 'not authenticated|You are not logged in') {
  Write-Host 'ログインが必要。ブラウザが開くので「Allow」を押してね' -ForegroundColor Yellow
  cmd /c "npx wrangler login"
}

Write-Host '== 3/5 データベース(D1)の作成 ==' -ForegroundColor Cyan
$guid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
$toml = [IO.File]::ReadAllText("$PSScriptRoot\wrangler.toml")
if ($toml -match 'REPLACE_WITH_D1_ID') {
  $list = Wr 'd1 list'
  $m = [regex]::Match($list.text, "($guid)\s*\S*\s*okozukai-techo\b")
  if ($m.Success) { $id = $m.Groups[1].Value; Write-Host "既にあるD1を使う: $id" }
  else {
    $r = Wr 'd1 create okozukai-techo'
    $m = [regex]::Match($r.text, $guid)
    if (-not $m.Success) { Fail 'D1 の作成に失敗' }
    $id = $m.Value
  }
  $toml = $toml -replace 'REPLACE_WITH_D1_ID', $id
  [IO.File]::WriteAllText("$PSScriptRoot\wrangler.toml", $toml, $utf8)
} else { Write-Host 'D1 は設定済み（スキップ）' }

Write-Host '== 4/5 テーブルと専用リンク ==' -ForegroundColor Cyan
$r = Wr 'd1 execute okozukai-techo --remote --file=schema.sql --yes'
if ($r.code -ne 0) { Fail 'テーブル作成に失敗' }
if ($NewParentLink) { cmd /c "node make-links.mjs parent 2>&1" } else { cmd /c "node make-links.mjs 2>&1" }
if ($LASTEXITCODE -ne 0) { Fail 'リンクの作成に失敗' }
# 登録に失敗したら .seed.sql が残るので、もう一度実行すれば続きからできる
if (Test-Path "$PSScriptRoot\.seed.sql") {
  $r = Wr 'd1 execute okozukai-techo --remote --file=.seed.sql --yes'
  if ($r.code -ne 0) { Fail 'リンクの登録に失敗' }
  Remove-Item "$PSScriptRoot\.seed.sql"
}

Write-Host '== 5/5 デプロイ ==' -ForegroundColor Cyan
$dep = Wr 'deploy'
$url = [regex]::Match($dep.text, 'https://okozukai-techo\.[a-z0-9-]+\.workers\.dev').Value
if ($dep.code -ne 0 -or -not $url) { Fail 'デプロイに失敗' }
if ($url -ne 'https://okozukai-techo.ykdtm-home.workers.dev') { Fail "サーバーの場所が予定と違う: $url（docs/config.js を直す必要がある）" }

Write-Host ''
Write-Host '完了！ 専用リンクは worker\.links.txt に保存した。人に見せないでね' -ForegroundColor Green
Get-Content "$PSScriptRoot\.links.txt" -Encoding UTF8
