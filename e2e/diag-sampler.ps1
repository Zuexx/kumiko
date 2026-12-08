$prev = @{}
while ($true) {
  $now = @{}
  Get-Process | ForEach-Object { $now["$($_.Id) $($_.ProcessName)"] = $_.CPU }
  $top = $now.Keys | ForEach-Object { [pscustomobject]@{ k = $_; d = ($now[$_] - ($prev[$_] ?? $now[$_])) } } | Sort-Object d -Descending | Select-Object -First 4
  $line = (Get-Date -Format "HH:mm:ss.fff") + " " + (($top | ForEach-Object { "$($_.k)=$([math]::Round($_.d,1))" }) -join " ")
  Add-Content -Path $env:SAMPLES -Value $line
  $prev = $now
  Start-Sleep -Seconds 1
}
