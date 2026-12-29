@echo off
rem Found first on PATH in the cmd tabs of ADE: starts the agent under the profile the app wrote for this tab.
setlocal
rem The file is in UTF-8, and `where` also spoils letters outside the code page.
set "ADE_CP="
for /f "tokens=2 delims=:." %%C in ('chcp') do set "ADE_CP=%%C"
chcp 65001 >nul
if exist "%ADE_RUN_DIR%\claude" set /p CLAUDE_CONFIG_DIR=<"%ADE_RUN_DIR%\claude"
set "ADE_AGENT="
set "ADE_MORE="
set "ADE_WEB="
for /f "delims=" %%C in ('where claude.exe claude.cmd 2^>nul') do if /i not "%%~fC"=="%~f0" if not defined ADE_AGENT set "ADE_AGENT=%%~fC"
if not defined ADE_AGENT set "ADE_AGENT=claude.exe"
rem A script of npm may end with a `goto` that also ends this file, and the profile would be forgotten. So the program
rem behind the script is started, and any other script with `call`.
set ADE_START="%ADE_AGENT%"
if /i "%ADE_AGENT:~-4%"==".cmd" set ADE_START=call "%ADE_AGENT%"
for %%C in ("%ADE_AGENT%") do if /i "%%~xC"==".cmd" if exist "%%~dpCnode_modules\@anthropic-ai\claude-code\bin\claude.exe" set ADE_START="%%~dpCnode_modules\@anthropic-ai\claude-code\bin\claude.exe"
rem Settings that make Claude tell the app its context and limits. Not in front of a subcommand: Claude would take its
rem name for a message. A message has spaces. A status line of the user in this folder or in the profile stays.
if exist "%ADE_RUN_DIR%\status-settings.json" set ADE_MORE=--settings "%ADE_RUN_DIR%\status-settings.json"
rem The built-in browser, with the same rule about subcommands.
if exist "%ADE_RUN_DIR%\browser.json" set ADE_WEB= "--mcp-config=%ADE_RUN_DIR%\browser.json" --allowedTools=mcp__ade-browser
set "ADE_FIRST=%~1"
rem An empty variable would spoil the lines that change it.
if not defined ADE_FIRST set "ADE_FIRST=-"
set "ADE_FIRST=%ADE_FIRST:"=%"
if not defined ADE_FIRST set "ADE_FIRST=-"
if not "%ADE_FIRST:~0,1%"=="-" if "%ADE_FIRST: =%"=="%ADE_FIRST%" set "ADE_MORE=" & set "ADE_WEB="
set "ADE_PROFILE=%USERPROFILE%\.claude"
if defined CLAUDE_CONFIG_DIR set "ADE_PROFILE=%CLAUDE_CONFIG_DIR%"
for %%F in ("%CD%\.claude\settings.local.json" "%CD%\.claude\settings.json" "%ADE_PROFILE%\settings.json") do findstr /l /c:statusLine "%%~F" >nul 2>&1 && set "ADE_MORE="
if defined ADE_CP chcp %ADE_CP% >nul
%ADE_START% %ADE_MORE%%ADE_WEB% %*
