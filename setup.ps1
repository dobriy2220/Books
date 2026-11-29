$ErrorActionPreference = "Stop"

$projectDirectory = $PSScriptRoot
$envPath = Join-Path $projectDirectory ".env"

if (Test-Path $envPath) {
    Write-Error ".env уже существует. Чтобы сохранить настройки, скрипт не будет его перезаписывать."
}

$randomBytes = New-Object byte[] 48
$randomGenerator = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $randomGenerator.GetBytes($randomBytes)
}
finally {
    $randomGenerator.Dispose()
}
$sessionSecret = [Convert]::ToBase64String($randomBytes)
[Array]::Clear($randomBytes, 0, $randomBytes.Length)

$environment = @(
    "SESSION_SECRET=$sessionSecret"
    "PORT=3000"
    "HOST=127.0.0.1"
) -join "`n"

$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($envPath, "$environment`n", $utf8WithoutBom)

Write-Host ".env создан. Секреты сохранены только на этом компьютере."
Write-Host "Установите зависимости командой npm.cmd install, затем запустите start.bat."
Write-Host "Откройте в браузере: http://127.0.0.1:3000"
