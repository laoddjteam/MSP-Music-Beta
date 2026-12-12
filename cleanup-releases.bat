@echo off
REM One-shot cleanup for leftover app.asar files locked during this session.
REM Run AFTER closing WorkBuddy / rebooting, from an elevated cmd:
cd /d E:/mspmusic/MSP-Music-Beta
for /d %%D in (release-*) do rd /s /q "%%D"
echo Done.
pause
