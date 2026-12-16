# @raycast.schemaVersion 1
# @raycast.title 打开 AI Screen Coach
# @raycast.mode silent
# @raycast.packageName AI Screen Coach
# @raycast.icon 🎯
# @raycast.description 打开只读 AI 屏幕教练小窗

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
& (Join-Path $root "start.ps1") | Out-Null
