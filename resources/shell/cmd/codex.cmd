@echo off
rem Found first on PATH in the cmd tabs of ADE: starts the agent under the profile the app wrote for this tab.
setlocal
rem The file is in UTF-8, and `where` also spoils letters outside the code page.
set "ADE_CP="
for /f "tokens=2 delims=:." %%C in ('chcp') do set "ADE_CP=%%C"
chcp 65001 >nul
if exist "%ADE_RUN_DIR%\codex" set /p CODEX_HOME=<"%ADE_RUN_DIR%\codex"
set "ADE_AGENT="
for /f "delims=" %%C in ('where codex.exe codex.cmd 2^>nul') do if /i not "%%~fC"=="%~f0" if not defined ADE_AGENT set "ADE_AGENT=%%~fC"
if not defined ADE_AGENT set "ADE_AGENT=codex.exe"
rem The script of npm ends with a `goto` that also ends this file, and the profile would be forgotten: Codex would take
rem the default one. So what stands behind that script is started, and any other script with `call`.
set ADE_START="%ADE_AGENT%"
if /i "%ADE_AGENT:~-4%"==".cmd" set ADE_START=call "%ADE_AGENT%"
set "ADE_NODE=node"
for %%C in ("%ADE_AGENT%") do if exist "%%~dpCnode.exe" set "ADE_NODE=%%~dpCnode.exe"
for %%C in ("%ADE_AGENT%") do if /i "%%~xC"==".cmd" if exist "%%~dpCnode_modules\@openai\codex\bin\codex.js" set ADE_START="%ADE_NODE%" "%%~dpCnode_modules\@openai\codex\bin\codex.js"
rem The built-in browser, if the app has written how. The line has no sign that must be masked.
set "ADE_WEB="
if exist "%ADE_RUN_DIR%\browser-codex" for /f "usebackq delims=" %%L in ("%ADE_RUN_DIR%\browser-codex") do set ADE_WEB= -c "%%L"
if defined ADE_CP chcp %ADE_CP% >nul
rem The title tells the app which conversation is open and how full its context is. A later option of the user counts more.
%ADE_START% -c "tui.terminal_title=['activity','thread-id','context-used']"%ADE_WEB% %*
