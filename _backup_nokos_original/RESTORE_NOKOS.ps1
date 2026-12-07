$BackupRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $BackupRoot

$Files = @(
  'lib\smscode.ts',
  'app\(store)\nokos\page.tsx',
  'app\api\nokos\catalog\route.ts',
  'app\api\nokos\balance\route.ts',
  'app\api\nokos\order\route.ts',
  'app\api\nokos\order\[id]\route.ts',
  'app\api\nokos\order\[id]\cancel\route.ts',
  'app\api\nokos\order\[id]\change\route.ts',
  'app\api\nokos\order\[id]\finish\route.ts',
  'app\api\nokos\order\[id]\resend\route.ts',
  'app\api\nokos\webhook\route.ts',
  'app\api\orders\create\route.ts'
)

foreach ($RelPath in $Files) {
  $Src = Join-Path $BackupRoot ($RelPath + '.bak')
  $Dst = Join-Path $ProjectRoot $RelPath
  if (!(Test-Path -LiteralPath $Src)) {
    Write-Error "Backup tidak ditemukan: $Src"
    exit 1
  }
  $DstDir = Split-Path -Parent $Dst
  if (!(Test-Path -LiteralPath $DstDir)) {
    New-Item -ItemType Directory -Path $DstDir -Force | Out-Null
  }
  Copy-Item -LiteralPath $Src -Destination $Dst -Force
  Write-Host "Restored: $RelPath"
}

Write-Host "`nSemua file Nokos asli berhasil dikembalikan! Jalankan 'npm run build' lalu restart/redeploy."
