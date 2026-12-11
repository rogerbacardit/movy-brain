#define _GNU_SOURCE
#include <stdio.h>
#include <string.h>

#include "globals.h"
#include "log.h"
#include "ui_js.h"
#include "ui_web.h"
#include "web.h"

/* web_pop_op() -> the next posted op as a JSON string, or null. */
static JSValue js_web_pop_op(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    static char buf[WEB_OP_MAX];
    return web_mailbox_pop(buf, sizeof buf) > 0 ? JS_NewString(ctx, buf) : JS_NULL;
}

/* web_publish(json, rev) -> true, or false when the snapshot is too big. */
static JSValue js_web_publish(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    if (argc < 2) return JS_FALSE;
    uint32_t rev = 0;
    JS_ToUint32(ctx, &rev, argv[1]);
    const char *s = JS_ToCString(ctx, argv[0]);
    if (!s) { JS_FreeValue(ctx, JS_GetException(ctx)); return JS_FALSE; }
    int rc = web_publish_snapshot(s, rev);
    JS_FreeCString(ctx, s);
    return rc == 0 ? JS_TRUE : JS_FALSE;
}

/* web_info() -> "<port>|<pin>" while the web manager runs, else null (the Move screen shows it). */
static JSValue js_web_info(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    if (!web_running()) return JS_NULL;
    char buf[32];
    snprintf(buf, sizeof buf, "%d|%s", web_port(), web_pin());
    return JS_NewString(ctx, buf);
}

void globals_register_web(JSContext *ctx, JSValue g) {
    MH_FN(g, "web_pop_op", js_web_pop_op, 0);
    MH_FN(g, "web_publish", js_web_publish, 2);
    MH_FN(g, "web_info", js_web_info, 0);
}

void ui_web_service(JSContext *ctx) {
    static unsigned n;
    if (!web_running()) return;                 /* the common case: nothing to do */
    if (++n % WEB_TICK_EVERY) return;
    JSValue f = ui_js_global_fn(ctx, "onWebTick");
    if (JS_IsFunction(ctx, f) && ui_js_call(ctx, f, NULL, 0, "onWebTick"))
        mh_log("web: onWebTick threw (see above)");   /* ui_js_call logs it; the session goes on */
    JS_FreeValue(ctx, f);
}
