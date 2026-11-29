#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "log.h"
#include "param_queue.h"
#include "shadow_constants.h"
#include "webparam.h"

#define WP_POLL_NS 5000000L
#define WP_GET_TIMEOUT_MS 500
#define WP_SET_TIMEOUT_MS 500

static shadow_param_t *g_sp;
static pthread_t g_thr;
static volatile int g_run, g_started;

/* Same claim handshake as the shim: 0xFF while we work, so a client's
 * compare-and-swap on request_type cannot race our answer. */
static void serve(shadow_param_t *sp, uint8_t type) {
    uint32_t id = sp->request_id;
    char key[SHADOW_PARAM_KEY_LEN];
    memcpy(key, (const char *)sp->key, sizeof key);
    key[sizeof key - 1] = '\0';
    sp->error = 0;
    sp->result_len = 0;
    if (type == 1) {
        char *val = (char *)sp->value;
        val[SHADOW_PARAM_VALUE_LEN - 1] = '\0';
        if (!pq_set(key, val, WP_SET_TIMEOUT_MS)) { sp->error = 15; sp->result_len = -1; }
    } else if (type == 2) {
        static char buf[SHADOW_PARAM_VALUE_LEN];
        int n = pq_get(key, buf, sizeof buf, WP_GET_TIMEOUT_MS);
        if (n < 0) { sp->error = 14; sp->result_len = -1; }
        else {
            if (n > SHADOW_PARAM_VALUE_LEN - 1) n = SHADOW_PARAM_VALUE_LEN - 1;
            memcpy((char *)sp->value, buf, (size_t)n);
            ((char *)sp->value)[n] = '\0';
            sp->result_len = n;
        }
    } else {                      /* bulk and anything else: not served here */
        sp->error = 22; sp->result_len = -1;
    }
    sp->response_id = id;
    __sync_synchronize();
    sp->response_ready = 1;
    __sync_synchronize();
    sp->request_type = 0;
}

static void *loop(void *arg) {
    (void)arg;
    while (g_run) {
        uint8_t t = g_sp->request_type;
        if (t == 1 || t == 2 || t == 3 || t == 4) {
            if (__sync_bool_compare_and_swap(&g_sp->request_type, t, 0xFF)) serve(g_sp, t);
        }
        struct timespec ts = { 0, WP_POLL_NS };
        nanosleep(&ts, NULL);
    }
    return NULL;
}

void webparam_start(void) {
    if (g_started) return;
    int fd = shm_open(SHM_SHADOW_PARAM, O_RDWR | O_CREAT, 0666);
    if (fd < 0) { mh_log("webparam: shm_open failed (%s); web UI params off", strerror(errno)); return; }
    fchmod(fd, 0666);   /* schwung-manager runs as another uid */
    if (ftruncate(fd, SHADOW_PARAM_BUFFER_SIZE) != 0) { close(fd); mh_log("webparam: ftruncate failed"); return; }
    void *p = mmap(NULL, SHADOW_PARAM_BUFFER_SIZE, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    close(fd);
    if (p == MAP_FAILED) { mh_log("webparam: mmap failed"); return; }
    g_sp = p;
    /* A request left by a dead server is not ours to answer. */
    g_sp->request_type = 0;
    g_sp->response_ready = 0;
    g_run = 1;
    if (pthread_create(&g_thr, NULL, loop, NULL) != 0) { g_run = 0; munmap(p, SHADOW_PARAM_BUFFER_SIZE); g_sp = NULL; return; }
    g_started = 1;
}

void webparam_stop(void) {
    if (!g_started) return;
    g_run = 0;
    pthread_join(g_thr, NULL);
    g_started = 0;
    munmap(g_sp, SHADOW_PARAM_BUFFER_SIZE);
    g_sp = NULL;
}
