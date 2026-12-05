$Host.UI.RawUI.WindowTitle = 'KDL 实时转写监控'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
node scripts/watch-m021-asr.mjs
