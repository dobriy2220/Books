@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js не установлен. Установите Node.js версии 18 или новее и запустите файл снова.
    pause
    exit /b 1
)

if not exist "node_modules\express\package.json" (
    echo Не установлены зависимости проекта.
    echo Откройте PowerShell в этой папке и выполните: npm.cmd install
    pause
    exit /b 1
)

echo Запускается сервер регистрации.
echo Не закрывайте это окно, пока пользуетесь сайтом.
echo Откройте в браузере http://127.0.0.1:3000
echo.
node server.js

echo.
echo Сервер регистрации остановлен.
pause
