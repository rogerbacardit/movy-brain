/* Brain web manager's HTTP + SSE server (plans/2026-11-29-brain-web-manager.md).
 * One thread of its own, never the audio core and never the UI tick. Opt-in:
 * prefs.json {"webManager": true}; off, no port is opened. Routes:
 *   GET /                 static page (no PIN)
 *   GET /api/library      web_lib_list          } all /api routes need the
 *   GET /api/set/<id>     web_lib_set           } X-Pin header (401 otherwise,
 *   GET /api/state        snapshot the UI published   429 after repeated misses)
 *   GET /api/events       SSE: "event: rev" when the snapshot changes
 *   POST /api/op          JSON op body -> mailbox
 * Files are only read. No JS is evaluated anywhere. */
#ifndef MH_WEB_H
#define MH_WEB_H

#include <stddef.h>
#include <stdint.h>

#define WEB_PORT 7750
#define WEB_MAX_HEADER 8192
#define WEB_MAX_BODY 65536
#define WEB_MAX_CLIENTS 8
#define WEB_OP_MAX 4096        /* an op, with its NUL */
#define WEB_OP_SLOTS 16
#define WEB_SNAP_MAX 245760    /* a snapshot, with its NUL (240 KB: many Sets with livesets and overrides) */
#define WEB_FAIL_LIMIT 5
#define WEB_BLOCK_MS 60000

/* Reads prefs.json and starts the thread only when webManager is true. */
void web_start(void);
void web_stop(void);
/* Test/explicit form: bind `addr:port` (port 0 = any), serve `lib_root`.
 * Returns the bound port, or -1. */
int web_start_at(const char *addr, int port, const char *lib_root);
/* The PIN for this run ("" while the server is not running). Fixed at start. */
const char *web_pin(void);
int web_running(void);
/* Port the server listens on (0 while it is not running). */
int web_port(void);

/* Mailbox. UI side: pop one pending op (NUL-terminated, returns its length, 0
 * when none) and publish a snapshot (<= WEB_SNAP_MAX-1 chars; returns 0, or -1
 * if too large). Both are short and never block on the network. */
int web_mailbox_pop(char *op, size_t cap);
int web_publish_snapshot(const char *json, uint32_t rev);
/* Web side (exposed for tests). */
int web_mailbox_push(const char *op, size_t len);     /* 0 ok, -1 full/invalid */
int web_snapshot_get(char *out, size_t cap, uint32_t *rev);  /* length, -1 none/too small */
void web_mailbox_reset(void);

/* Request head parser. buf need not be NUL-terminated. Returns 0 = need more
 * data, 1 = head complete (r filled), or a negative HTTP status to answer with
 * (-400 -411 -413 -414 -431 -501). */
typedef struct {
    char method[8];
    char path[256];            /* request target, query stripped */
    size_t header_len;         /* bytes up to and including the blank line */
    size_t content_length;
    int has_pin;
    char pin[16];
} web_req_t;
int web_parse_request(const char *buf, size_t len, web_req_t *r);

/* PIN check in constant time over the 4 digits (any length of `given`). */
int web_pin_equal(const char *pin, const char *given);

/* Per-IP failure limiter. `ip` is the IPv4 address in host order. */
int web_rl_blocked(uint32_t ip, uint64_t now_ms);
void web_rl_fail(uint32_t ip, uint64_t now_ms);
void web_rl_ok(uint32_t ip);
void web_rl_reset(void);

#endif
