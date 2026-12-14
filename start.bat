@echo off
rem Double-click to open your grades. Leave this window open (minimized is fine):
rem while it is open, Gradeline checks for new grades every 15 minutes.
cd /d "%~dp0"
node server.js
if errorlevel 1 pause
