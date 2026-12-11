/* The UI side of the Brain web manager (plans/2026-11-29-brain-web-manager.md).
 * The HTTP thread (web.c) only fills a mailbox; the UI thread drains it so the
 * UI stays the single writer of ui-state.json / setlists.json. */
#ifndef MH_UI_WEB_H
#define MH_UI_WEB_H

#include "quickjs.h"

/* Every WEB_TICK_EVERY-th UI tick (~50 ms) while the server runs, calls the
 * JS global onWebTick. Server off = one flag test per tick, no JS. */
#define WEB_TICK_EVERY 25
void ui_web_service(JSContext *ctx);

#endif
