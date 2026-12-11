/* Dev server for the web manager on the Mac: the real web.c/web_lib.c plus a node
 * child (dev-ui.mjs) playing the UI. Usage: web_dev <libCopy> <node> <dev-ui.mjs> <dist/esm>
 * PIN from env WEB_DEV_PIN (compiled in by web-dev.sh). */
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
#include "../web.h"

void mh_log(const char *fmt, ...) { va_list ap; va_start(ap, fmt); vfprintf(stderr, fmt, ap); va_end(ap); fputc('\n', stderr); }

static volatile sig_atomic_t stop;
static void on_sig(int s) { (void)s; stop = 1; }

static FILE *to, *from;
static pid_t kid;

static int spawn(const char *node, const char *script, const char *lib, const char *esm) {
    int a[2], b[2];
    if (pipe(a) || pipe(b)) return -1;
    kid = fork();
    if (kid < 0) return -1;
    if (kid == 0) {
        dup2(a[0], 0); dup2(b[1], 1);
        close(a[0]); close(a[1]); close(b[0]); close(b[1]);
        execlp(node, node, script, lib, esm, (char *)NULL);
        _exit(127);
    }
    close(a[0]); close(b[1]);
    to = fdopen(a[1], "w"); from = fdopen(b[0], "r");
    return to && from ? 0 : -1;
}

static char line[WEB_SNAP_MAX + 16], last[WEB_SNAP_MAX + 16];
static uint32_t rev;

/* One request line -> one snapshot line; publish when it changed. */
static int exchange(const char *req) {
    if (fprintf(to, "%s\n", req) < 0 || fflush(to)) return -1;
    if (!fgets(line, sizeof line, from)) return -1;
    line[strcspn(line, "\n")] = 0;
    if (strcmp(line, last)) {
        if (web_publish_snapshot(line, ++rev) != 0) fprintf(stderr, "web-dev: snapshot too large\n");
        strcpy(last, line);
    }
    return 0;
}

int main(int argc, char **argv) {
    if (argc < 5) { fprintf(stderr, "usage: web_dev lib node dev-ui.mjs esm\n"); return 2; }
    signal(SIGPIPE, SIG_IGN); signal(SIGINT, on_sig); signal(SIGTERM, on_sig);
    if (spawn(argv[2], argv[3], argv[1], argv[4])) { perror("spawn"); return 1; }
    const char *pe = getenv("WEB_DEV_PORT");            /* default 7750; another port lets a second dev server coexist */
    int want = pe && atoi(pe) > 0 ? atoi(pe) : WEB_PORT;
    int port = web_start_at("127.0.0.1", want, argv[1]);
    if (port < 0) { fprintf(stderr, "web-dev: cannot bind 127.0.0.1:%d\n", want); kill(kid, SIGTERM); return 1; }
    printf("web-dev: http://127.0.0.1:%d/  PIN %s  library %s\n", port, web_pin(), argv[1]);
    fflush(stdout);
    if (exchange("TICK")) { fprintf(stderr, "web-dev: node child died\n"); web_stop(); return 1; }
    static char op[WEB_OP_MAX + 8];
    while (!stop) {
        int n = web_mailbox_pop(op + 3, sizeof op - 3);
        int rc;
        if (n > 0) { memcpy(op, "OP ", 3); rc = exchange(op); } else { usleep(50000); rc = exchange("TICK"); }
        if (rc) { fprintf(stderr, "web-dev: node child died\n"); break; }
    }
    web_stop();
    fclose(to);
    kill(kid, SIGTERM); waitpid(kid, NULL, 0);
    return 0;
}
