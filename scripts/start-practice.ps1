[CmdletBinding()]
param(
    [ValidatePattern('^[a-f0-9]{64}$')][string]$ProjectId = '9ed241644c86c0422f8e308051b17894ec3f42d9e7e234b43e167f88fe46ca85',
    [ValidateRange(1024,65535)][int]$Port = 8791
)

$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'practice-server.cjs') $ProjectId $Port
exit $LASTEXITCODE
