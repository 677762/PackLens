param([switch]$QA,[string]$OutputDir)
$ErrorActionPreference='Stop'
$argList=@()
if($QA -and !$OutputDir){throw 'Specify a separate output directory for QA.'}
if($OutputDir){
    $argList+=if($QA){'--qa'}else{'--release'}
    $argList+=(New-Item -ItemType Directory -Path $OutputDir -Force).FullName
}
& node (Join-Path $PSScriptRoot '../scripts/windows.mjs') @argList
if($LASTEXITCODE){throw 'Windows x64 build failed'}
