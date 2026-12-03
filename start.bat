@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules" (
  echo [NusaServer] node_modules belum ditemukan. Menjalankan setup.bat...
  call "%~dp0setup.bat"
  if errorlevel 1 exit /b %ERRORLEVEL%
)

echo [NusaServer] Menjalankan panel NusaServer di Windows...
npm start
