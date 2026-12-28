@echo off
rem AgentRoom local start script (Windows).
rem Installs dependencies if needed, builds the app, then runs "npm start".
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :nonode
where npm >nul 2>nul
if errorlevel 1 goto :nonode

rem Check GitHub for a newer version and offer to update (skipped when AGENTROOM_SKIP_UPDATE=1).
node scripts\check-update.mjs
set "UPDATE_EXIT=%errorlevel%"
if "%UPDATE_EXIT%"=="42" (
  rem The update changed start.bat itself: restart with the updated script, without checking again.
  set "AGENTROOM_SKIP_UPDATE=1"
  "%~f0" %*
  exit /b %errorlevel%
)
if not "%UPDATE_EXIT%"=="0" goto :failed

if not exist "node_modules\" (
  echo Installing dependencies ^(npm install^)...
  call npm install
  if errorlevel 1 goto :failed
)

echo Building AgentRoom ^(npm run build^)...
call npm run build
if errorlevel 1 goto :failed

echo Starting AgentRoom... Open http://127.0.0.1:3000 in your browser ^(or the port set in PORT^).
if exist ".env" (
  rem npm start does not read .env by itself; load it here when present ^(optional SMTP settings^).
  node --env-file=.env scripts\start-server.mjs
) else (
  call npm start
)
if errorlevel 1 goto :failed
goto :end

:nonode
echo Node.js and npm are required. Install Node.js 20.19+ or 22.12+ from https://nodejs.org and try again.
pause
exit /b 1

:failed
echo.
echo AgentRoom could not start. See the messages above.
pause
exit /b 1

:end
endlocal
