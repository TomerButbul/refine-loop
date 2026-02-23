@echo off
:: Auto-find Python and run the benchmark runner
:: Usage: run.bat -b codecontests --end 20 --oneshot

:: Set console to UTF-8 for Unicode support
chcp 65001 >nul 2>nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

set "PY="

:: Check the known working path first
if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python313\python.exe" (
    set "PY=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python313\python.exe"
    goto :found
)
if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312\python.exe" (
    set "PY=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python312\python.exe"
    goto :found
)
if exist "C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python311\python.exe" (
    set "PY=C:\Users\%USERNAME%\AppData\Local\Programs\Python\Python311\python.exe"
    goto :found
)
if exist "C:\Python313\python.exe" set "PY=C:\Python313\python.exe" && goto :found
if exist "C:\Python312\python.exe" set "PY=C:\Python312\python.exe" && goto :found

echo [ERROR] Python not found at expected locations.
echo Install from https://python.org or set PY environment variable.
exit /b 1

:found
echo Using: %PY%
"%PY%" "%~dp0run_benchmarks.py" %*
