@echo off
setlocal

set ROOT_DIR=%~dp0
set RUST_DIR=%ROOT_DIR%rust
set FRONTEND_WASM_DIR=%ROOT_DIR%js\wasm

if not exist "%FRONTEND_WASM_DIR%" mkdir "%FRONTEND_WASM_DIR%"

cd /d "%RUST_DIR%"
if errorlevel 1 goto :error

cargo build --target wasm32-unknown-unknown --release
if errorlevel 1 goto :error

set WASM_ARTIFACT=target\wasm32-unknown-unknown\release\rust_sim.wasm
if not exist "%WASM_ARTIFACT%" (
    echo Не удалось найти собранный wasm-файл: %WASM_ARTIFACT%
    goto :error
)

wasm-bindgen "%WASM_ARTIFACT%" --out-dir "%FRONTEND_WASM_DIR%" --target web
if errorlevel 1 goto :error

echo Wasm-артефакты скопированы в %FRONTEND_WASM_DIR%
cd ..\js
npm start
goto :eof

:error
echo Сборка завершилась с ошибкой.
exit /b 1
