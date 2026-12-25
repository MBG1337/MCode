# Run with a single MCode window open, or specify -RootId for a particular instance.
[CmdletBinding()]
param(
    [int]$RootId,
    [ValidateRange(1, 120)][int]$Samples = 5
)

$ErrorActionPreference = 'Stop'
if (!$RootId) {
    $instances = @(Get-Process -Name mcode -ErrorAction SilentlyContinue)
    if ($instances.Count -ne 1) { throw 'Open one instance of MCode or pass -RootId.' }
    $RootId = $instances[0].Id
}
$root = Get-Process -Id $RootId
if ($root.ProcessName -ne 'mcode') { throw 'The target process must be MCode.' }

for ($i = 1; $i -le $Samples; $i++) {
    if ($root.HasExited) { throw 'MCode exited during sampling.' }
    # A single snapshot includes both parent IDs and private working sets.
    # Summing total working sets would count shared pages multiple times.
    $rows = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess,CreatingProcessID,WorkingSetPrivate,Name
    $ids = [System.Collections.Generic.HashSet[uint32]]::new()
    [void]$ids.Add($RootId)
    do {
        $count = $ids.Count
        foreach ($row in $rows) {
            if ($ids.Contains($row.CreatingProcessID)) { [void]$ids.Add($row.IDProcess) }
        }
    } while ($ids.Count -gt $count)
    $tree = @($rows | Where-Object { $ids.Contains($_.IDProcess) })
    if ($RootId -notin $tree.IDProcess) { throw 'Missing MCode performance counters.' }
    $web = @($tree | Where-Object { $_.Name -like 'msedgewebview2*' })
    [pscustomobject]@{
        Sample = $i
        Processes = $tree.Count
        PrivateMiB = [math]::Round(($tree | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB, 1)
        WebViewMiB = [math]::Round(($web | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB, 1)
    }
    if ($i -lt $Samples) { Start-Sleep -Seconds 2 }
}
