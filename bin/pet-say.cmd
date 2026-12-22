@echo off
rem For PowerShell and cmd: the Orca pet says it in a speech bubble. Git Bash uses the script of the same name without .cmd.
rem The app's own program runs pet-say.js as plain Node, because a batch file cannot write Thai text to a file.
setlocal EnableExtensions DisableDelayedExpansion
set "me=%~n0"
set "app=%LOCALAPPDATA%\Programs\%me:~0,-4%-pet-talk"
if not exist "%app%\PetTalk.exe" (
  echo %me%: the pet's app is not running, nothing shown
  exit /b 0
)
set ELECTRON_RUN_AS_NODE=1
"%app%\PetTalk.exe" "%app%\resources\app\bin\pet-say.js" "%me%" %*
if %errorlevel%==64 exit /b 64
exit /b 0
