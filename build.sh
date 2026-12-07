#!/usr/bin/env bash
# Recompila el motor con Docker y lo copia a app/. Uso: bash build.sh
set -euo pipefail
cd "$(dirname "$0")"
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd)/engine:/src" -w /src \
  emscripten/emsdk:latest bash mgba-splitscreen/web/build.sh > build.log 2>&1 || { tail -n 30 build.log; exit 1; }
cp engine/mgba-splitscreen/web/mgba-splitscreen-web.{js,wasm} app/
cp engine/LICENSE app/LICENSE-mGBA.txt
mkdir -p motor
cp engine/mgba-splitscreen/web/{mgba_splitscreen_web.c,build.sh} motor/
echo "Motor copiado a app/"
