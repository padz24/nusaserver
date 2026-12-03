@echo off
setlocal
REM ==============================================================================
REM NusaServer - Windows Automated Setup Wrapper (calls setup.ps1)
REM ==============================================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" (
  echo.
  echo [ERR] Setup gagal dengan kode %EXITCODE%.
)
exit /b %EXITCODE%
