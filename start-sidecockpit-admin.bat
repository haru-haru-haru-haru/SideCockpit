@echo off
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~dp0server\bin\Release\net10.0-windows10.0.19041.0\SideCockpit.exe' -WorkingDirectory '%~dp0' -Verb RunAs"
