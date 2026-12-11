/* web.c: request parser, PIN, limiter, mailbox, and a loopback integration run. */
#include <arpa/inet.h>
#include <netinet/in.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
#include "web.h"

static int fails;
#define CHECK(c) do { if (!(c)) { printf("FAIL %s:%d %s\n", __FILE__, __LINE__, #c); fails++; } } while (0)

void mh_log(const char *fmt, ...) { (void)fmt; }

static void put(const char *root, const char *rel, const char *txt) {
    char p[1024];
    snprintf(p, sizeof p, "%s/%s", root, rel);
    for (char *s = p + strlen(root) + 1; *s; s++)
        if (*s == '/') { *s = 0; mkdir(p, 0755); *s = '/'; }
    FILE *f = fopen(p, "wb");
    fputs(txt, f);
    fclose(f);
}

static int parse(const char *s, web_req_t *r) { return web_parse_request(s, strlen(s), r); }

static void test_parser(void) {
    web_req_t r;
    CHECK(parse("GET /api/state?x=1 HTTP/1.1\r\nHost: a\r\nx-pin:  1234 \r\n\r\n", &r) == 1);
    CHECK(!strcmp(r.method, "GET") && !strcmp(r.path, "/api/state") && r.has_pin && !strcmp(r.pin, "1234"));
    CHECK(r.header_len == strlen("GET /api/state?x=1 HTTP/1.1\r\nHost: a\r\nx-pin:  1234 \r\n\r\n"));
    CHECK(parse("GET / HTTP/1.1\r\nHost: a\r\n", &r) == 0);               /* incomplete */
    CHECK(parse("", &r) == 0);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: 12\r\n\r\n", &r) == 1 && r.content_length == 12);
    CHECK(parse("POST /api/op HTTP/1.1\r\n\r\n", &r) == -411);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: 65537\r\n\r\n", &r) == -413);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: 65536\r\n\r\n", &r) == 1);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: -1\r\n\r\n", &r) == -400);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n", &r) == -400);
    CHECK(parse("POST /api/op HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n", &r) == -400);
    CHECK(parse("POST /api/op HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n", &r) == -501);
    CHECK(parse("GET relative HTTP/1.1\r\n\r\n", &r) == -400);
    CHECK(parse("get / HTTP/1.1\r\n\r\n", &r) == -400);
    CHECK(parse("GET / HTTP/2.0\r\n\r\n", &r) == -400);
    CHECK(parse("GET /\r\n\r\n", &r) == -400);
    CHECK(parse("GET / HTTP/1.1\r\nnocolon\r\n\r\n", &r) == -400);
    CHECK(web_parse_request("GET / HTTP/1.1\r\nA: b\0c\r\n\r\n", 28, &r) == -400);
    char big[WEB_MAX_HEADER + 64];
    memset(big, 'a', sizeof big);
    memcpy(big, "GET /", 5);
    CHECK(web_parse_request(big, 100, &r) == 0);
    CHECK(web_parse_request(big, sizeof big, &r) == -431);                /* no blank line in 8 KB */
    char longpath[400];
    snprintf(longpath, sizeof longpath, "GET /%0300d HTTP/1.1\r\n\r\n", 7);
    CHECK(parse(longpath, &r) == -414);
    CHECK(parse("GET / HTTP/1.1\r\nX-Pin: 123456789012345678\r\n\r\n", &r) == 1 && !web_pin_equal("1234", r.pin));
    /* header section ending exactly past the limit is refused */
    char *h = malloc(WEB_MAX_HEADER + 200);
    int n = snprintf(h, WEB_MAX_HEADER + 200, "GET / HTTP/1.1\r\nX: ");
    memset(h + n, 'v', WEB_MAX_HEADER);
    memcpy(h + n + WEB_MAX_HEADER, "\r\n\r\n", 4);
    CHECK(web_parse_request(h, (size_t)n + WEB_MAX_HEADER + 4, &r) == -431);
    free(h);
}

static void test_pin(void) {
    CHECK(web_pin_equal("0420", "0420"));
    CHECK(!web_pin_equal("0420", "0421"));
    CHECK(!web_pin_equal("0420", "042"));
    CHECK(!web_pin_equal("0420", "04200"));
    CHECK(!web_pin_equal("0420", ""));
    CHECK(!web_pin_equal("0420", NULL));
    CHECK(!web_pin_equal("0420", "0420 "));
}

static void test_limiter(void) {
    web_rl_reset();
    uint32_t ip = 0x7f000001u, other = 0x0a000002u;
    uint64_t t = 1000;
    for (int i = 0; i < WEB_FAIL_LIMIT - 1; i++) { CHECK(!web_rl_blocked(ip, t)); web_rl_fail(ip, t); }
    CHECK(!web_rl_blocked(ip, t));
    web_rl_fail(ip, t);
    CHECK(web_rl_blocked(ip, t));
    CHECK(web_rl_blocked(ip, t + WEB_BLOCK_MS - 1));
    CHECK(!web_rl_blocked(ip, t + WEB_BLOCK_MS));
    CHECK(!web_rl_blocked(other, t));
    /* a success clears the count */
    web_rl_reset();
    for (int i = 0; i < WEB_FAIL_LIMIT - 1; i++) web_rl_fail(ip, t);
    web_rl_ok(ip);
    for (int i = 0; i < WEB_FAIL_LIMIT - 1; i++) web_rl_fail(ip, t);
    CHECK(!web_rl_blocked(ip, t));
    /* table pressure never crashes */
    for (uint32_t i = 0; i < 500; i++) web_rl_fail(i + 1, t + i);
    web_rl_reset();
}

static void test_mailbox(void) {
    web_mailbox_reset();
    char o[WEB_OP_MAX];
    CHECK(web_mailbox_pop(o, sizeof o) == 0 && o[0] == '\0');
    for (int i = 0; i < WEB_OP_SLOTS; i++) { char b[32]; snprintf(b, sizeof b, "{\"n\":%d}", i); CHECK(web_mailbox_push(b, strlen(b)) == 0); }
    CHECK(web_mailbox_push("{}", 2) == -1);                               /* full */
    for (int i = 0; i < WEB_OP_SLOTS; i++) {
        char b[32]; snprintf(b, sizeof b, "{\"n\":%d}", i);
        CHECK(web_mailbox_pop(o, sizeof o) == (int)strlen(b) && !strcmp(o, b));  /* FIFO */
    }
    CHECK(web_mailbox_pop(o, sizeof o) == 0);
    char *big = malloc(WEB_OP_MAX + 1);
    memset(big, 'x', WEB_OP_MAX);
    CHECK(web_mailbox_push(big, WEB_OP_MAX) == -1);
    CHECK(web_mailbox_push(big, WEB_OP_MAX - 1) == 0);
    char small[8];
    memset(small, 'Z', sizeof small);
    CHECK(web_mailbox_pop(small, sizeof small) == 0);                     /* too small: dropped, no overrun */
    CHECK(web_mailbox_pop(o, sizeof o) == 0);
    CHECK(web_mailbox_push("", 0) == -1);
    /* snapshot */
    CHECK(web_snapshot_get(o, sizeof o, NULL) == -1);
    uint32_t rev = 0;
    CHECK(web_publish_snapshot("{\"a\":1}", 7) == 0);
    CHECK(web_snapshot_get(o, sizeof o, &rev) == 7 && rev == 7 && !strcmp(o, "{\"a\":1}"));
    CHECK(web_snapshot_get(o, 7, &rev) == -1);                            /* cap too small */
    memset(big, 'y', WEB_SNAP_MAX);
    big[WEB_SNAP_MAX] = '\0';
    CHECK(web_publish_snapshot(big, 8) == -1);
    big[WEB_SNAP_MAX - 1] = '\0';
    CHECK(web_publish_snapshot(big, 8) == 0);
    free(big);
    web_mailbox_reset();
}

/* ---- loopback integration ---- */

static int conn(int port) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct timeval tv = { 3, 0 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons((uint16_t)port) };
    inet_pton(AF_INET, "127.0.0.1", &a.sin_addr);
    if (connect(fd, (struct sockaddr *)&a, sizeof a)) { close(fd); return -1; }
    return fd;
}

/* One request, read to EOF. Returns the status; body points into out. */
static int req(int port, const char *raw, char *out, size_t cap, char **body) {
    int fd = conn(port);
    if (fd < 0) return -1;
    send(fd, raw, strlen(raw), 0);
    size_t n = 0;
    ssize_t r;
    while (n + 1 < cap && (r = recv(fd, out + n, cap - 1 - n, 0)) > 0) n += (size_t)r;
    out[n] = '\0';
    close(fd);
    int st = n > 12 ? atoi(out + 9) : -1;
    char *b = strstr(out, "\r\n\r\n");
    if (body) *body = b ? b + 4 : out + n;
    return st;
}

static int get(int port, const char *path, const char *pin, char *out, size_t cap, char **body) {
    char r[512];
    if (pin) snprintf(r, sizeof r, "GET %s HTTP/1.1\r\nHost: x\r\nX-Pin: %s\r\n\r\n", path, pin);
    else snprintf(r, sizeof r, "GET %s HTTP/1.1\r\nHost: x\r\n\r\n", path);
    return req(port, r, out, cap, body);
}

static void test_integration(const char *root) {
    put(root, "library.json", "{\"v\":1,\"current\":\"abc1\",\"sets\":[{\"id\":\"abc1\",\"name\":\"S\",\"created\":5,\"clips\":1}]}");
    put(root, "Sets/abc1/seq-state.json", "movy1\nbpm 12000\ntk 0 1 0\ncl 0 1 16 4 0:24:36:29:0\n");
    web_mailbox_reset();
    int port = web_start_at("127.0.0.1", 0, root);
    CHECK(port > 0);
    if (port <= 0) return;
    char pin[8];
    snprintf(pin, sizeof pin, "%s", web_pin());
    CHECK(strlen(pin) == 4 && strspn(pin, "0123456789") == 4);
    char wrong[8];
    snprintf(wrong, sizeof wrong, "%04d", (atoi(pin) + 1) % 10000);

    static char out[300000];
    char *b;
    CHECK(get(port, "/", NULL, out, sizeof out, &b) == 200 && strstr(b, "Movy Brain") && strstr(b, "/api/events") && strstr(b, "X-Pin"));
    CHECK(get(port, "/api/library", NULL, out, sizeof out, &b) == 401);
    CHECK(get(port, "/api/library", pin, out, sizeof out, &b) == 200 && strstr(b, "\"current\":\"abc1\""));
    CHECK(get(port, "/api/set/abc1", pin, out, sizeof out, &b) == 200 && strstr(b, "\"bpm\":12000"));
    CHECK(get(port, "/api/set/..%2f", pin, out, sizeof out, &b) == 400);
    CHECK(get(port, "/api/state", pin, out, sizeof out, &b) == 503);       /* nothing published yet */
    CHECK(get(port, "/nope", pin, out, sizeof out, &b) == 404);
    CHECK(get(port, "/api/nope", pin, out, sizeof out, &b) == 404);
    CHECK(req(port, "DELETE /api/op HTTP/1.1\r\nX-Pin: 0000\r\n\r\n", out, sizeof out, &b) == 401);
    CHECK(web_publish_snapshot("{\"songs\":[]}", 1) == 0);
    CHECK(get(port, "/api/state", pin, out, sizeof out, &b) == 200 && !strcmp(b, "{\"songs\":[]}"));

    /* POST /api/op */
    char r[1024], body[] = "{\"op\":\"songName\",\"v\":\"A\"}";
    snprintf(r, sizeof r, "POST /api/op HTTP/1.1\r\nX-Pin: %s\r\nContent-Length: %zu\r\n\r\n%s", pin, strlen(body), body);
    CHECK(req(port, r, out, sizeof out, &b) == 202);
    char op[WEB_OP_MAX];
    CHECK(web_mailbox_pop(op, sizeof op) == (int)strlen(body) && !strcmp(op, body));
    snprintf(r, sizeof r, "POST /api/op HTTP/1.1\r\nX-Pin: %s\r\nContent-Length: 5\r\n\r\nhello", pin);
    CHECK(req(port, r, out, sizeof out, &b) == 400);
    snprintf(r, sizeof r, "POST /api/op HTTP/1.1\r\nX-Pin: %s\r\nContent-Length: 70000\r\n\r\n", pin);
    CHECK(req(port, r, out, sizeof out, &b) == 413);
    snprintf(r, sizeof r, "POST /api/op HTTP/1.1\r\nX-Pin: %s\r\nContent-Length: 5000\r\n\r\n", pin);
    {   /* body of 5000 bytes: over the 4 KB op limit */
        static char big[6000];
        snprintf(big, sizeof big, "%s", r);
        size_t l = strlen(big);
        big[l] = '{'; memset(big + l + 1, 'a', 4999); big[l + 5000] = '\0';
        CHECK(req(port, big, out, sizeof out, &b) == 400);
    }
    CHECK(req(port, "POST /api/op HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}", out, sizeof out, &b) == 401);
    CHECK(req(port, "BREW / HTTP/1.1\r\nHost: x\r\n\r\n", out, sizeof out, &b) == 404);
    CHECK(req(port, "garbage\r\n\r\n", out, sizeof out, &b) == 400);

    /* SSE: initial rev, then the published one */
    int fd = conn(port);
    snprintf(r, sizeof r, "GET /api/events HTTP/1.1\r\nX-Pin: %s\r\n\r\n", pin);
    send(fd, r, strlen(r), 0);
    char ev[1024] = "";
    size_t n = 0;
    while (n < sizeof ev - 1 && !strstr(ev, "data: 1\n\n")) {
        ssize_t k = recv(fd, ev + n, sizeof ev - 1 - n, 0);
        if (k <= 0) break;
        n += (size_t)k; ev[n] = '\0';
    }
    ev[n] = '\0';
    CHECK(strstr(ev, "text/event-stream") && strstr(ev, "event: rev\ndata: 1\n\n"));
    web_publish_snapshot("{\"songs\":[1]}", 2);
    n = 0; ev[0] = '\0';
    while (n < sizeof ev - 1 && !strstr(ev, "data: 2\n\n")) {
        ssize_t k = recv(fd, ev + n, sizeof ev - 1 - n, 0);
        if (k <= 0) break;
        n += (size_t)k; ev[n] = '\0';
    }
    CHECK(strstr(ev, "event: rev\ndata: 2\n\n"));
    close(fd);

    /* client limit: WEB_MAX_CLIENTS idle sockets hold every slot, one more is refused */
    int idle[WEB_MAX_CLIENTS];
    for (int i = 0; i < WEB_MAX_CLIENTS; i++) idle[i] = conn(port);
    usleep(200000);
    int extra = conn(port);
    char c1;
    CHECK(extra >= 0 && recv(extra, &c1, 1, 0) == 0);                       /* closed on us */
    close(extra);
    for (int i = 0; i < WEB_MAX_CLIENTS; i++) close(idle[i]);
    usleep(200000);
    CHECK(get(port, "/", NULL, out, sizeof out, &b) == 200);               /* slots came back */

    /* slow request: a half head is cut by the timeout */
    fd = conn(port);
    send(fd, "GET / HTT", 9, 0);
    struct timeval tv = { 9, 0 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    time_t t0 = time(NULL);
    CHECK(recv(fd, &c1, 1, 0) == 0 && time(NULL) - t0 <= 8);
    close(fd);

    /* limiter over HTTP, last because it blocks 127.0.0.1 */
    web_rl_reset();
    for (int i = 0; i < WEB_FAIL_LIMIT; i++) CHECK(get(port, "/api/library", wrong, out, sizeof out, &b) == 401);
    CHECK(get(port, "/api/library", wrong, out, sizeof out, &b) == 429);
    CHECK(get(port, "/api/library", pin, out, sizeof out, &b) == 429);     /* even the right PIN, while blocked */
    CHECK(get(port, "/", NULL, out, sizeof out, &b) == 200);               /* the page stays open */

    web_stop();
    CHECK(web_pin()[0] == '\0');
    CHECK(conn(port) < 0);
}

int main(int argc, char **argv) {
    const char *root = argc > 1 ? argv[1] : "web_fixture";
    mkdir(root, 0755);
    test_parser();
    test_pin();
    test_limiter();
    test_mailbox();
    test_integration(root);
    if (fails) { printf("test_web: %d FAILED\n", fails); return 1; }
    printf("test_web: ok\n");
    return 0;
}
