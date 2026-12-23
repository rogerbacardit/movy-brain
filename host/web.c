#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>
#include <unistd.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/types.h>

#include "log.h"
#include "web.h"
#include "web_lib.h"

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0          /* macOS: SO_NOSIGPIPE is set per socket instead */
#endif

#define PREFS_PATH "/data/UserData/schwung/modules/tools/movy/prefs.json"
#define LIB_ROOT "/data/UserData/UserLibrary/Movy"
#define KITS_CORE "/data/CoreLibrary/Track Presets/Drums"
#define KITS_USER "/data/UserData/UserLibrary/Track Presets"
#define BODY_CAP 262144
#define OUT_CAP (BODY_CAP + 512)
#define READ_TIMEOUT_MS 5000
#define WRITE_TIMEOUT_MS 10000
#define SSE_KEEPALIVE_MS 15000
#define POLL_MS 50

static uint64_t now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)ts.tv_nsec / 1000000u;
}

/* ---------------------------------------------------------------- mailbox */

static pthread_mutex_t g_mb = PTHREAD_MUTEX_INITIALIZER;
static char g_ops[WEB_OP_SLOTS][WEB_OP_MAX];
static int g_op_head, g_op_n;
static char g_snap[WEB_SNAP_MAX];
static size_t g_snap_len;
static uint32_t g_snap_rev;
static int g_snap_has;
static volatile uint32_t g_rev_pub;       /* what SSE watches */

void web_mailbox_reset(void) {
    pthread_mutex_lock(&g_mb);
    g_op_head = g_op_n = 0;
    g_snap_len = 0; g_snap_rev = 0; g_snap_has = 0;
    pthread_mutex_unlock(&g_mb);
    __atomic_store_n(&g_rev_pub, 0, __ATOMIC_RELAXED);
}

int web_mailbox_push(const char *op, size_t len) {
    if (!op || len == 0 || len >= WEB_OP_MAX) return -1;
    int rc = -1;
    pthread_mutex_lock(&g_mb);
    if (g_op_n < WEB_OP_SLOTS) {
        char *slot = g_ops[(g_op_head + g_op_n) % WEB_OP_SLOTS];
        memcpy(slot, op, len);
        slot[len] = '\0';
        g_op_n++;
        rc = 0;
    }
    pthread_mutex_unlock(&g_mb);
    return rc;
}

int web_mailbox_pop(char *op, size_t cap) {
    if (!op || cap == 0) return 0;
    op[0] = '\0';
    int n = 0;
    pthread_mutex_lock(&g_mb);
    if (g_op_n > 0) {
        const char *slot = g_ops[g_op_head];
        size_t l = strlen(slot);
        if (l < cap) { memcpy(op, slot, l + 1); n = (int)l; }
        /* an op that cannot fit the caller's buffer is dropped, not stuck */
        g_op_head = (g_op_head + 1) % WEB_OP_SLOTS;
        g_op_n--;
    }
    pthread_mutex_unlock(&g_mb);
    return n;
}

int web_publish_snapshot(const char *json, uint32_t rev) {
    if (!json) return -1;
    size_t l = strlen(json);
    if (l >= WEB_SNAP_MAX) return -1;
    pthread_mutex_lock(&g_mb);
    memcpy(g_snap, json, l + 1);
    g_snap_len = l; g_snap_rev = rev; g_snap_has = 1;
    pthread_mutex_unlock(&g_mb);
    __atomic_store_n(&g_rev_pub, rev, __ATOMIC_RELEASE);
    return 0;
}

int web_snapshot_get(char *out, size_t cap, uint32_t *rev) {
    int n = -1;
    pthread_mutex_lock(&g_mb);
    if (g_snap_has && g_snap_len < cap) {
        memcpy(out, g_snap, g_snap_len + 1);
        n = (int)g_snap_len;
        if (rev) *rev = g_snap_rev;
    }
    pthread_mutex_unlock(&g_mb);
    return n;
}

/* -------------------------------------------------------- PIN and limiter */

int web_pin_equal(const char *pin, const char *given) {
    if (!pin || !given) return 0;
    unsigned diff = 0;
    int alive = 1;
    for (int i = 0; i < 4; i++) {
        unsigned g = alive ? (unsigned char)given[i] : 0u;
        if (g == 0) alive = 0;
        diff |= (unsigned char)pin[i] ^ g;
    }
    if (alive) diff |= (unsigned char)given[4] ? 1u : 0u;   /* a fifth char is a mismatch */
    return diff == 0;
}

#define RL_SLOTS 32
static struct { uint32_t ip; int fails; uint64_t blocked_until, last; int used; } g_rl[RL_SLOTS];

static int rl_find(uint32_t ip, int create, uint64_t now) {
    int oldest = 0;
    for (int i = 0; i < RL_SLOTS; i++) {
        if (g_rl[i].used && g_rl[i].ip == ip) return i;
        if (!g_rl[i].used) oldest = i;
        else if (g_rl[oldest].used && g_rl[i].last < g_rl[oldest].last) oldest = i;
    }
    if (!create) return -1;
    g_rl[oldest].used = 1; g_rl[oldest].ip = ip; g_rl[oldest].fails = 0;
    g_rl[oldest].blocked_until = 0; g_rl[oldest].last = now;
    return oldest;
}

int web_rl_blocked(uint32_t ip, uint64_t now) {
    int i = rl_find(ip, 0, now);
    return i >= 0 && g_rl[i].blocked_until > now;
}

void web_rl_fail(uint32_t ip, uint64_t now) {
    int i = rl_find(ip, 1, now);
    g_rl[i].last = now;
    if (g_rl[i].blocked_until && g_rl[i].blocked_until <= now) { g_rl[i].blocked_until = 0; g_rl[i].fails = 0; }
    if (++g_rl[i].fails >= WEB_FAIL_LIMIT) { g_rl[i].blocked_until = now + WEB_BLOCK_MS; g_rl[i].fails = 0; }
}

void web_rl_ok(uint32_t ip) {
    int i = rl_find(ip, 0, 0);
    if (i >= 0) g_rl[i].fails = 0;
}

void web_rl_reset(void) { memset(g_rl, 0, sizeof g_rl); }

/* ---------------------------------------------------------------- parser */

static int ci_eq(const char *a, size_t al, const char *b) {
    return al == strlen(b) && strncasecmp(a, b, al) == 0;
}

int web_parse_request(const char *buf, size_t len, web_req_t *r) {
    memset(r, 0, sizeof *r);
    size_t scan = len < WEB_MAX_HEADER ? len : WEB_MAX_HEADER;
    size_t end = 0;
    for (size_t i = 0; i + 3 < scan; i++)
        if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n') { end = i + 4; break; }
    if (!end) return len >= WEB_MAX_HEADER ? -431 : 0;
    r->header_len = end;

    /* request line */
    const char *p = buf, *le = memchr(p, '\r', end);
    const char *sp1 = memchr(p, ' ', (size_t)(le - p));
    if (!sp1 || sp1 == p) return -400;
    size_t ml = (size_t)(sp1 - p);
    if (ml >= sizeof r->method) return -400;
    for (size_t i = 0; i < ml; i++) if (p[i] < 'A' || p[i] > 'Z') return -400;
    memcpy(r->method, p, ml);
    const char *t = sp1 + 1;
    const char *sp2 = memchr(t, ' ', (size_t)(le - t));
    if (!sp2 || sp2 == t) return -400;
    size_t tl = (size_t)(sp2 - t);
    if (*t != '/') return -400;
    for (size_t i = 0; i < tl; i++) if ((unsigned char)t[i] < 0x21 || t[i] == 0x7f) return -400;
    size_t pl = 0;
    while (pl < tl && t[pl] != '?' && t[pl] != '#') pl++;
    if (pl >= sizeof r->path) return -414;
    memcpy(r->path, t, pl);
    if (le - (sp2 + 1) != 8 || strncmp(sp2 + 1, "HTTP/1.", 7) != 0 || (sp2[8] != '0' && sp2[8] != '1')) return -400;

    /* headers */
    int have_cl = 0;
    p = le + 2;
    while (p < buf + end - 2) {
        const char *e = memchr(p, '\r', (size_t)(buf + end - p));
        if (!e || e[1] != '\n') return -400;
        for (const char *q = p; q < e; q++) if (*q == '\0' || *q == '\n') return -400;
        const char *colon = memchr(p, ':', (size_t)(e - p));
        if (!colon || colon == p) return -400;
        size_t nl = (size_t)(colon - p);
        const char *v = colon + 1;
        while (v < e && (*v == ' ' || *v == '\t')) v++;
        const char *ve = e;
        while (ve > v && (ve[-1] == ' ' || ve[-1] == '\t')) ve--;
        size_t vl = (size_t)(ve - v);
        if (ci_eq(p, nl, "content-length")) {
            if (vl == 0 || vl > 9) return -400;
            size_t n = 0;
            for (size_t i = 0; i < vl; i++) {
                if (v[i] < '0' || v[i] > '9') return -400;
                n = n * 10 + (size_t)(v[i] - '0');
            }
            if (have_cl && n != r->content_length) return -400;
            have_cl = 1;
            r->content_length = n;
        } else if (ci_eq(p, nl, "transfer-encoding")) {
            return -501;
        } else if (ci_eq(p, nl, "x-pin")) {
            if (vl >= sizeof r->pin) { r->has_pin = 1; r->pin[0] = '\0'; memset(r->pin, 'x', 5); r->pin[5] = '\0'; }
            else { memcpy(r->pin, v, vl); r->pin[vl] = '\0'; r->has_pin = 1; }
        }
        p = e + 2;
    }
    if (r->content_length > WEB_MAX_BODY) return -413;
    if (!strcmp(r->method, "POST") && !have_cl) return -411;
    return 1;
}

/* ---------------------------------------------------------------- server */

/* The real page: host/web/index.html embedded by scripts/gen-web-index.sh. */
#if defined(__has_include)
#if __has_include("build/web_index.h")
#include "build/web_index.h"
#define HAVE_WEB_INDEX 1
#endif
#endif

/* The DR32 kits page, embedded the same way from host/web/kits.html. */
#if defined(__has_include)
#if __has_include("build/web_kits.h")
#include "build/web_kits.h"
#define HAVE_WEB_KITS 1
#endif
#endif

#ifndef HAVE_WEB_INDEX
static const char PAGE[] =
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>Movy Brain</title>"
    "<style>body{font:14px system-ui;background:#111;color:#ddd;margin:2em}"
    "pre{background:#000;padding:1em;overflow:auto}input{font:inherit}</style></head><body>"
    "<h1>Movy Brain</h1><p>PIN (shown on the Move): <input id=p size=4 maxlength=4> "
    "<button onclick=\"go()\">Connect</button></p><pre id=o>-</pre>"
    "<script>async function go(){var h={'X-Pin':document.getElementById('p').value};"
    "var r=await fetch('/api/state',{headers:h});"
    "document.getElementById('o').textContent=r.status+' '+await r.text();}</script></body></html>";
#endif

typedef struct {
    int fd;
    uint32_t ip;
    uint64_t born, last_io;
    char in[WEB_MAX_HEADER + WEB_MAX_BODY + 8];
    size_t inlen;
    char out[OUT_CAP];
    size_t outlen, outpos;
    int sse, close_after;
    uint32_t sse_rev;
    uint64_t sse_ka;
} client_t;

static client_t g_cl[WEB_MAX_CLIENTS];
static char g_body[BODY_CAP];
static char g_pin[8];
static char g_pref_pin[8];   /* "webPin" from prefs.json: 4-6 digits, else the PIN is random */
static char g_root[512];
static int g_lfd = -1, g_port, g_run, g_started;
static pthread_t g_thr;

static void gen_pin(void) {
    unsigned v = 0;
    FILE *f = fopen("/dev/urandom", "rb");
    for (;;) {
        unsigned x = 0;
        if (!f || fread(&x, sizeof x, 1, f) != 1) { x = (unsigned)now_ms() * 2654435761u ^ (unsigned)getpid(); }
        if (x < 4294960000u) { v = x % 10000u; break; }   /* no modulo bias */
    }
    if (f) fclose(f);
    snprintf(g_pin, sizeof g_pin, "%04u", v);
}

const char *web_pin(void) { return g_started ? g_pin : ""; }
int web_running(void) { return g_started; }
int web_port(void) { return g_started ? g_port : 0; }

static void cl_close(client_t *c) {
    if (c->fd >= 0) close(c->fd);
    c->fd = -1; c->inlen = c->outlen = c->outpos = 0; c->sse = 0; c->close_after = 0;
}

static void respond(client_t *c, int status, const char *ctype, const char *body, size_t bl) {
    static const struct { int s; const char *t; } T[] = {
        {200, "OK"}, {202, "Accepted"}, {400, "Bad Request"}, {401, "Unauthorized"}, {404, "Not Found"},
        {405, "Method Not Allowed"}, {411, "Length Required"}, {413, "Payload Too Large"},
        {414, "URI Too Long"}, {429, "Too Many Requests"}, {431, "Request Header Fields Too Large"},
        {500, "Internal Server Error"}, {501, "Not Implemented"}, {503, "Service Unavailable"} };
    const char *txt = "Error";
    for (size_t i = 0; i < sizeof T / sizeof *T; i++) if (T[i].s == status) txt = T[i].t;
    if (bl > BODY_CAP) { status = 500; txt = "Internal Server Error"; body = "{\"error\":\"too large\"}"; bl = strlen(body); ctype = "application/json"; }
    int h = snprintf(c->out, OUT_CAP,
        "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\n"
        "X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", status, txt, ctype, bl);
    memcpy(c->out + h, body, bl);
    c->outlen = (size_t)h + bl; c->outpos = 0; c->close_after = 1;
}

static void respond_err(client_t *c, int status, const char *msg) {
    char b[96];
    snprintf(b, sizeof b, "{\"error\":\"%s\"}", msg);
    respond(c, status, "application/json", b, strlen(b));
}

static int id_ok(const char *s) {
    size_t n = strlen(s);
    if (n == 0 || n > 64) return 0;
    for (size_t i = 0; i < n; i++) {
        char ch = s[i];
        if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return 0;
    }
    return 1;
}

static void sse_start(client_t *c) {
    static const char H[] = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\n"
                            "X-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n\r\n";
    memcpy(c->out, H, sizeof H - 1);
    c->outlen = sizeof H - 1; c->outpos = 0;
    c->sse = 1; c->close_after = 0;
    c->sse_rev = __atomic_load_n(&g_rev_pub, __ATOMIC_ACQUIRE);
    c->sse_ka = now_ms();
    c->outlen += (size_t)snprintf(c->out + c->outlen, OUT_CAP - c->outlen, "event: rev\ndata: %u\n\n", c->sse_rev);
}

static void dispatch(client_t *c, const web_req_t *r, const char *body, uint64_t now) {
    int get = !strcmp(r->method, "GET"), post = !strcmp(r->method, "POST");
    if (get && !strcmp(r->path, "/")) {
#ifdef HAVE_WEB_INDEX
        respond(c, 200, "text/html; charset=utf-8", (const char *)WEB_INDEX_HTML, WEB_INDEX_HTML_LEN);
#else
        respond(c, 200, "text/html; charset=utf-8", PAGE, sizeof PAGE - 1);
#endif
        return;
    }
#ifdef HAVE_WEB_KITS
    if (get && !strcmp(r->path, "/kits")) {
        respond(c, 200, "text/html; charset=utf-8", (const char *)WEB_KITS_HTML, WEB_KITS_HTML_LEN);
        return;
    }
#endif
    if (strncmp(r->path, "/api/", 5) != 0) { respond_err(c, 404, "not found"); return; }

    if (web_rl_blocked(c->ip, now)) { respond_err(c, 429, "too many attempts"); return; }
    if (!r->has_pin || !web_pin_equal(g_pin, r->pin)) {
        web_rl_fail(c->ip, now);
        respond_err(c, 401, "bad pin");
        return;
    }
    web_rl_ok(c->ip);

    if (get && !strcmp(r->path, "/api/library")) {
        int n = web_lib_list(g_root, g_body, BODY_CAP);
        if (n < 0) respond_err(c, 500, "library"); else respond(c, 200, "application/json", g_body, (size_t)n);
    } else if (get && !strncmp(r->path, "/api/set/", 9)) {
        const char *id = r->path + 9;
        if (!id_ok(id)) { respond_err(c, 400, "bad id"); return; }
        int n = web_lib_set(g_root, id, g_body, BODY_CAP);
        if (n < 0) respond_err(c, 500, "set"); else respond(c, 200, "application/json", g_body, (size_t)n);
    } else if (get && !strcmp(r->path, "/api/kit-samples")) {
        int n = web_lib_kit_samples(KITS_CORE, KITS_USER, g_body, BODY_CAP);
        if (n < 0) respond_err(c, 500, "kits"); else respond(c, 200, "application/json", g_body, (size_t)n);
    } else if (get && !strcmp(r->path, "/api/state")) {
        int n = web_snapshot_get(g_body, BODY_CAP, NULL);
        if (n < 0) respond_err(c, 503, "no snapshot"); else respond(c, 200, "application/json", g_body, (size_t)n);
    } else if (get && !strcmp(r->path, "/api/events")) {
        sse_start(c);
    } else if (post && !strcmp(r->path, "/api/op")) {
        size_t n = r->content_length;
        size_t i = 0;
        while (i < n && (body[i] == ' ' || body[i] == '\t' || body[i] == '\r' || body[i] == '\n')) i++;
        if (n == 0 || n >= WEB_OP_MAX || i == n || body[i] != '{' || memchr(body, '\0', n)) { respond_err(c, 400, "bad op"); return; }
        if (web_mailbox_push(body, n) != 0) respond_err(c, 503, "busy");
        else respond(c, 202, "application/json", "{\"ok\":true}", 11);
    } else if (!get && !post) {
        respond_err(c, 405, "method");
    } else {
        respond_err(c, 404, "not found");
    }
}

/* Runs the parser over what has arrived; answers when a request is whole. */
static void try_request(client_t *c, uint64_t now) {
    if (c->outlen || c->sse) return;
    web_req_t r;
    int rc = web_parse_request(c->in, c->inlen, &r);
    if (rc == 0) return;
    if (rc < 0) { respond_err(c, -rc, "bad request"); return; }
    if (c->inlen < r.header_len + r.content_length) return;     /* body still coming */
    dispatch(c, &r, c->in + r.header_len, now);
}

static void flush(client_t *c, uint64_t now) {
    while (c->outpos < c->outlen) {
        ssize_t n = send(c->fd, c->out + c->outpos, c->outlen - c->outpos, MSG_NOSIGNAL);
        if (n > 0) { c->outpos += (size_t)n; c->last_io = now; continue; }
        if (n < 0 && errno == EINTR) continue;
        if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return;
        cl_close(c);
        return;
    }
    c->outlen = c->outpos = 0;
    if (c->close_after) cl_close(c);
}

static void accept_all(uint64_t now) {
    for (;;) {
        struct sockaddr_in a;
        socklen_t al = sizeof a;
        int fd = accept(g_lfd, (struct sockaddr *)&a, &al);
        if (fd < 0) return;                       /* EAGAIN or a transient error: next round */
        fcntl(fd, F_SETFL, fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
        fcntl(fd, F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
        int one = 1;
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
        client_t *c = NULL;
        for (int i = 0; i < WEB_MAX_CLIENTS; i++) if (g_cl[i].fd < 0) { c = &g_cl[i]; break; }
        if (!c) { close(fd); continue; }          /* at the limit: refuse */
        c->fd = fd; c->ip = ntohl(a.sin_addr.s_addr); c->born = c->last_io = now;
        c->inlen = c->outlen = c->outpos = 0; c->sse = c->close_after = 0;
    }
}

static void *loop(void *arg) {
    (void)arg;
    struct pollfd pf[WEB_MAX_CLIENTS + 1];
    int who[WEB_MAX_CLIENTS + 1];
    while (g_run) {
        int n = 0;
        pf[n].fd = g_lfd; pf[n].events = POLLIN; who[n++] = -1;
        for (int i = 0; i < WEB_MAX_CLIENTS; i++) {
            if (g_cl[i].fd < 0) continue;
            pf[n].fd = g_cl[i].fd;
            pf[n].events = (short)(POLLIN | (g_cl[i].outpos < g_cl[i].outlen ? POLLOUT : 0));
            who[n++] = i;
        }
        int pr = poll(pf, (nfds_t)n, POLL_MS);
        uint64_t now = now_ms();
        if (pr > 0) {
            for (int k = 0; k < n; k++) {
                if (!pf[k].revents) continue;
                if (who[k] < 0) { accept_all(now); continue; }
                client_t *c = &g_cl[who[k]];
                if (pf[k].revents & POLLOUT) flush(c, now);
                if (c->fd >= 0 && (pf[k].revents & POLLIN)) {
                    char tmp[2048];
                    ssize_t r = recv(c->fd, tmp, sizeof tmp, 0);
                    if (r == 0 || (r < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)) cl_close(c);
                    else if (r > 0) {
                        c->last_io = now;
                        if (!c->sse && !c->outlen) {
                            size_t room = sizeof c->in - c->inlen;
                            size_t take = (size_t)r < room ? (size_t)r : room;
                            memcpy(c->in + c->inlen, tmp, take);
                            c->inlen += take;
                            try_request(c, now);
                            if (c->fd >= 0) flush(c, now);
                        }                          /* SSE clients: input is ignored */
                    }
                }
                if (c->fd >= 0 && (pf[k].revents & (POLLERR | POLLNVAL))) cl_close(c);
                else if (c->fd >= 0 && (pf[k].revents & POLLHUP) && !(pf[k].revents & POLLIN)) cl_close(c);
            }
        }
        uint32_t rev = __atomic_load_n(&g_rev_pub, __ATOMIC_ACQUIRE);
        for (int i = 0; i < WEB_MAX_CLIENTS; i++) {
            client_t *c = &g_cl[i];
            if (c->fd < 0) continue;
            if (c->sse) {
                if (c->outlen == c->outpos) {            /* nothing pending: safe to append */
                    c->outlen = c->outpos = 0;
                    if (rev != c->sse_rev) {
                        c->sse_rev = rev;
                        c->outlen = (size_t)snprintf(c->out, OUT_CAP, "event: rev\ndata: %u\n\n", rev);
                        c->sse_ka = now;
                    } else if (now - c->sse_ka >= SSE_KEEPALIVE_MS) {
                        c->outlen = (size_t)snprintf(c->out, OUT_CAP, ": ka\n\n");
                        c->sse_ka = now;
                    }
                    if (c->outlen) flush(c, now);
                }
                if (c->fd >= 0 && c->outpos < c->outlen && now - c->last_io > WRITE_TIMEOUT_MS) cl_close(c);
            } else if (c->outpos < c->outlen) {
                if (now - c->last_io > WRITE_TIMEOUT_MS) cl_close(c);
            } else if (now - c->last_io > READ_TIMEOUT_MS || now - c->born > 2 * READ_TIMEOUT_MS) {
                cl_close(c);                               /* slow or idle before a full request */
            }
        }
    }
    return NULL;
}

int web_start_at(const char *addr, int port, const char *lib_root) {
    if (g_started) return g_port;
    for (int i = 0; i < WEB_MAX_CLIENTS; i++) g_cl[i].fd = -1;
    snprintf(g_root, sizeof g_root, "%s", lib_root && *lib_root ? lib_root : LIB_ROOT);
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) { mh_log("web: socket failed (%s)", strerror(errno)); return -1; }
    fcntl(fd, F_SETFD, FD_CLOEXEC);
    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a;
    memset(&a, 0, sizeof a);
    a.sin_family = AF_INET;
    a.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, addr, &a.sin_addr) != 1 || bind(fd, (struct sockaddr *)&a, sizeof a) || listen(fd, 4)) {
        mh_log("web: cannot listen on %s:%d (%s)", addr, port, strerror(errno));
        close(fd);
        return -1;
    }
    socklen_t al = sizeof a;
    getsockname(fd, (struct sockaddr *)&a, &al);
    g_port = ntohs(a.sin_port);
    g_lfd = fd;
    if (g_pref_pin[0]) { snprintf(g_pin, sizeof g_pin, "%s", g_pref_pin); mh_log("web: PIN from prefs.json (webPin)"); }
    else { gen_pin(); mh_log("web: PIN %s (random; set \"webPin\" in prefs.json to fix it)", g_pin); }
    web_rl_reset();
    g_run = 1;
    if (pthread_create(&g_thr, NULL, loop, NULL) != 0) {
        g_run = 0; close(fd); g_lfd = -1;
        mh_log("web: thread failed");
        return -1;
    }
    g_started = 1;
    mh_log("web: listening on %s:%d", addr, g_port);
    return g_port;
}

void web_stop(void) {
    if (!g_started) return;
    g_run = 0;
    pthread_join(g_thr, NULL);
    for (int i = 0; i < WEB_MAX_CLIENTS; i++) cl_close(&g_cl[i]);
    close(g_lfd);
    g_lfd = -1;
    g_started = 0;
    g_pin[0] = '\0';
}

/* prefs.json is a flat JSON object; "webManager": true is the only key read. */
static int prefs_enabled(void) {
    const char *path = getenv("MOVY_PREFS");
    FILE *f = fopen(path && *path ? path : PREFS_PATH, "r");
    if (!f) return 0;
    static char buf[16384];
    size_t n = fread(buf, 1, sizeof buf - 1, f);
    fclose(f);
    buf[n] = '\0';
    g_pref_pin[0] = '\0';
    const char *pk = strstr(buf, "\"webPin\"");
    if (pk) {   /* accepts "1234" or 1234 */
        const char *pc = strchr(pk, ':');
        if (pc) {
            for (pc++; *pc == ' ' || *pc == '\t' || *pc == '"'; pc++) {}
            size_t n2 = 0;
            while (pc[n2] >= '0' && pc[n2] <= '9' && n2 < 7) n2++;
            if (n2 >= 4 && n2 <= 6) { memcpy(g_pref_pin, pc, n2); g_pref_pin[n2] = '\0'; }
        }
    }
    const char *k = strstr(buf, "\"webManager\"");
    const char *c = k ? strchr(k, ':') : NULL;
    if (!c) return 0;
    for (c++; *c == ' ' || *c == '\t' || *c == '\n' || *c == '\r'; c++) {}
    return strncmp(c, "true", 4) == 0;
}

void web_start(void) {
    if (!prefs_enabled()) return;
    if (web_start_at("0.0.0.0", WEB_PORT, LIB_ROOT) < 0) mh_log("web: manager off (could not start)");
}
