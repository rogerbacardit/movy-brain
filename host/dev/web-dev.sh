#!/bin/sh
# Web manager on the Mac, no Move: serves a COPY of ../sets-backup/Movy
# (host/build/web-dev-lib, never the original) at http://127.0.0.1:7750 with a
# fixed PIN (env WEB_DEV_PIN, default 1234). Usage: host/dev/web-dev.sh [--fresh] [--demo]
# env WEB_DEV_PORT picks another port (default 7750).
# --fresh re-copies the library (drops edits made through the web).
# --demo  serves a generated demo library (gen-demo-lib.mjs: ~15 Sets, brains,
#         setlists) from host/build/web-dev-demo-lib instead of sets-backup;
#         regenerated on every start (edits are dropped).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
HOST=$(dirname "$HERE")
REPO=$(dirname "$HOST")
SRC="$REPO/../sets-backup/Movy"
LIB="$HOST/build/web-dev-lib"
DEMO=0; FRESH=0
for a in "$@"; do case "$a" in --demo) DEMO=1 ;; --fresh) FRESH=1 ;; esac; done
BIN="$HOST/build/web-dev"
PIN=${WEB_DEV_PIN:-1234}
mkdir -p "$HOST/build"
if [ "$DEMO" = 1 ]; then
    LIB="$HOST/build/web-dev-demo-lib"
    node "$HERE/gen-demo-lib.mjs" "$LIB"
else
    [ -d "$SRC/Sets" ] || { echo "missing $SRC" >&2; exit 1; }
    if [ "$FRESH" = 1 ] || [ ! -d "$LIB/Sets" ]; then
        rm -rf "$LIB"; cp -R "$SRC" "$LIB"
    fi
fi
if [ ! -f "$REPO/dist/esm/brain/web-api.js" ] || [ -n "$(find "$REPO/src/brain" -name 'web-*.ts' -newer "$REPO/dist/esm/brain/web-api.js" 2>/dev/null)" ]; then
    (cd "$REPO" && node build/browser.mjs)
fi
# embed the current host/web/index.html (the server only serves the embedded copy)
bash "$REPO/scripts/gen-web-index.sh"
# web.c with the random PIN swapped for WEB_DEV_PIN (a patched copy: web.c itself is untouched)
# WEB_DEV_KITS: a folder standing in for the Move's Track Presets/Drums
sed -e "s|/data/CoreLibrary/Track Presets/Drums|${WEB_DEV_KITS:-/nonexistent}|" -e 's|snprintf(g_pin, sizeof g_pin, "%04u", v);|(void)v; snprintf(g_pin, sizeof g_pin, "%.4s", getenv("WEB_DEV_PIN"));|' "$HOST/web.c" > "$HOST/build/web_dev_pinned.c"
grep -q WEB_DEV_PIN "$HOST/build/web_dev_pinned.c" || { echo "PIN patch did not apply" >&2; exit 1; }
${CC:-cc} -std=gnu11 -Wall -pthread -include stdlib.h -I"$HOST" \
    "$HERE/web_dev.c" "$HOST/build/web_dev_pinned.c" "$HOST/web_lib.c" -o "$BIN"
WEB_DEV_PIN="$PIN" exec "$BIN" "$LIB" "$(command -v node)" "$HERE/dev-ui.mjs" "$REPO/dist/esm"
