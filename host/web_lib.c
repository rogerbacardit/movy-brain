#include "web_lib.h"

#include <ctype.h>
#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>

#define WL_MAX_FILE (8u * 1024u * 1024u)
#define WL_MAX_ID 36 /* legacy sets keep their 36-char UUID; new ones are short base36 */

/* ---- bounded output buffer ---- */
typedef struct { char *p; size_t cap, n; int bad; } wb_t;

static void wb_raw(wb_t *b, const char *s, size_t len) {
    if (b->bad) return;
    if (b->n + len + 1 > b->cap) { b->bad = 1; return; }
    memcpy(b->p + b->n, s, len);
    b->n += len;
    b->p[b->n] = '\0';
}
static void wb_s(wb_t *b, const char *s) { wb_raw(b, s, strlen(s)); }
static void wb_i(wb_t *b, long long v) { char t[32]; int n = snprintf(t, sizeof t, "%lld", v); wb_raw(b, t, (size_t)n); }
static void wb_str(wb_t *b, const char *s, size_t len) {
    wb_s(b, "\"");
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)s[i];
        if (c == '"') wb_s(b, "\\\"");
        else if (c == '\\') wb_s(b, "\\\\");
        else if (c == '\n') wb_s(b, "\\n");
        else if (c == '\r') wb_s(b, "\\r");
        else if (c == '\t') wb_s(b, "\\t");
        else if (c < 0x20) { char t[8]; snprintf(t, sizeof t, "\\u%04x", c); wb_s(b, t); }
        else wb_raw(b, s + i, 1);
    }
    wb_s(b, "\"");
}
static int wb_done(wb_t *b) {
    if (b->bad) { if (b->cap) b->p[0] = '\0'; return -1; }
    return (int)b->n;
}

/* ---- file + id helpers ---- */
static char *slurp(const char *path, size_t *len) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    char *buf = NULL;
    size_t n = 0, cap = 4096;
    for (;;) {
        char *nb = realloc(buf, cap + 1);
        if (!nb) { free(buf); fclose(f); return NULL; }
        buf = nb;
        size_t r = fread(buf + n, 1, cap - n, f);
        n += r;
        if (n > WL_MAX_FILE) { free(buf); fclose(f); return NULL; }
        if (r == 0) break;
        if (n == cap) cap *= 2;
    }
    fclose(f);
    buf[n] = '\0';
    *len = n;
    return buf;
}

static int id_ok(const char *id) {
    if (!id) return 0;
    size_t n = strlen(id);
    if (n == 0 || n > WL_MAX_ID) return 0;
    for (size_t i = 0; i < n; i++) {
        char c = id[i];
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')) return 0;
    }
    return id[0] != '-';
}

/* ---- minimal JSON scanning (no tree) ---- */
static const char *skip_ws(const char *p, const char *e) { while (p < e && isspace((unsigned char)*p)) p++; return p; }

static const char *skip_str(const char *p, const char *e) { /* p at opening quote */
    p++;
    while (p < e && *p != '"') { if (*p == '\\' && p + 1 < e) p++; p++; }
    return p < e ? p + 1 : e;
}
static const char *skip_val(const char *p, const char *e) {
    p = skip_ws(p, e);
    if (p >= e) return e;
    if (*p == '"') return skip_str(p, e);
    if (*p == '{' || *p == '[') {
        int d = 0;
        while (p < e) {
            if (*p == '"') { p = skip_str(p, e); continue; }
            if (*p == '{' || *p == '[') d++;
            else if (*p == '}' || *p == ']') { if (--d == 0) return p + 1; }
            p++;
        }
        return e;
    }
    while (p < e && *p != ',' && *p != '}' && *p != ']' && !isspace((unsigned char)*p)) p++;
    return p;
}
/* Value start of `key` among the members of the object starting at `o`. */
static const char *obj_get(const char *o, const char *e, const char *key) {
    size_t kl = strlen(key);
    const char *p = skip_ws(o, e);
    if (p >= e || *p != '{') return NULL;
    p++;
    while (p < e) {
        p = skip_ws(p, e);
        if (p >= e || *p == '}') return NULL;
        if (*p == ',') { p++; continue; }
        if (*p != '"') return NULL;
        const char *ks = p + 1, *ke = skip_str(p, e);
        p = skip_ws(ke, e);
        if (p >= e || *p != ':') return NULL;
        p = skip_ws(p + 1, e);
        if (ke - ks - 1 == (ptrdiff_t)kl && memcmp(ks, key, kl) == 0) return p;
        p = skip_val(p, e);
    }
    return NULL;
}
/* Emit the string/number at v as JSON, or `dflt` if absent/other. */
static void emit_scalar(wb_t *b, const char *v, const char *e, int want_num, const char *dflt) {
    if (v && v < e && *v == '"' && !want_num) {
        const char *q = skip_str(v, e);
        char tmp[256]; size_t n = 0;
        for (const char *s = v + 1; s < q - 1 && n < sizeof tmp - 1; s++) {
            if (*s == '\\' && s + 1 < q - 1) {
                s++;
                tmp[n++] = *s == 'n' ? '\n' : *s == 't' ? '\t' : *s == 'r' ? '\r' : *s;
            } else tmp[n++] = *s;
        }
        wb_str(b, tmp, n);
    } else if (v && v < e && want_num && (*v == '-' || isdigit((unsigned char)*v))) {
        const char *q = v + 1;
        while (q < e && (isdigit((unsigned char)*q) || *q == '.' || *q == 'e' || *q == 'E' || *q == '+' || *q == '-')) q++;
        wb_raw(b, v, (size_t)(q - v));
    } else wb_s(b, dflt);
}

int web_lib_list(const char *root, char *out, size_t cap) {
    wb_t b = { out, cap, 0, 0 };
    if (cap) out[0] = '\0';
    if (!root || !out || !cap) return -1;
    char path[1024];
    if (snprintf(path, sizeof path, "%s/library.json", root) >= (int)sizeof path) return -1;
    size_t len = 0;
    char *txt = slurp(path, &len);
    const char *e = txt ? txt + len : NULL;

    wb_s(&b, "{\"current\":");
    const char *cur = txt ? obj_get(txt, e, "current") : NULL;
    emit_scalar(&b, cur, e, 0, "\"\"");
    wb_s(&b, ",\"sets\":[");
    const char *arr = txt ? obj_get(txt, e, "sets") : NULL;
    if (arr && arr < e && *arr == '[') {
        const char *p = arr + 1;
        int first = 1;
        while (p < e) {
            p = skip_ws(p, e);
            if (p >= e || *p == ']') break;
            if (*p == ',') { p++; continue; }
            const char *end = skip_val(p, e);
            if (*p == '{') {
                const char *id = obj_get(p, end, "id");
                if (id && *id == '"') {
                    if (!first) wb_s(&b, ",");
                    first = 0;
                    wb_s(&b, "{\"id\":");      emit_scalar(&b, id, end, 0, "\"\"");
                    wb_s(&b, ",\"name\":");    emit_scalar(&b, obj_get(p, end, "name"), end, 0, "\"\"");
                    wb_s(&b, ",\"created\":"); emit_scalar(&b, obj_get(p, end, "created"), end, 1, "0");
                    wb_s(&b, ",\"clips\":");   emit_scalar(&b, obj_get(p, end, "clips"), end, 1, "0");
                    wb_s(&b, ",\"parent\":");  emit_scalar(&b, obj_get(p, end, "parent"), end, 0, "\"\"");
                    wb_s(&b, "}");
                }
            }
            p = end > p ? end : p + 1;
        }
    }
    wb_s(&b, "]}");
    free(txt);
    return wb_done(&b);
}

/* ---- seq-state.json (line text) ---- */
static int parse_notes(wb_t *b, const char *s) {
    int first = 1;
    while (*s) {
        long v[5]; int k = 0;
        const char *p = s;
        while (k < 5) {
            char *q;
            v[k] = strtol(p, &q, 10);
            if (q == p) break;
            k++; p = q;
            if (k < 5) { if (*p != ':') break; p++; }
        }
        if (k == 5) {
            if (!first) wb_s(b, ",");
            first = 0;
            wb_s(b, "{\"tick\":"); wb_i(b, v[0]);
            wb_s(b, ",\"gate\":");  wb_i(b, v[1]);
            wb_s(b, ",\"pitch\":"); wb_i(b, v[2]);
            wb_s(b, ",\"vel\":");   wb_i(b, v[3]);
            wb_s(b, ",\"step\":");  wb_i(b, v[4]);
            wb_s(b, "}");
        }
        while (*p && *p != ';') p++;
        if (*p == ';') p++;
        s = p;
    }
    return 0;
}


/* ---- chains.json (engine "bulk" document) ----
 * <count>\n then <count> items, each <byte-length>\n<bytes>; records of 6 items:
 * slot, component ("synth","fx1","midi_fx1"..), module id, state blob (module JSON,
 * may be empty/non-JSON), mix, lfo. Slots >= 16 are send buses (skipped).
 * The state blob has "preset" (index) and, for some modules, "bank_name"
 * ("Factory"/"User"). The preset NAME is not stored: it would come from the
 * module's own preset list (module dir), which the host does not read. */
#define WL_MAX_ITEMS 4096
typedef struct { const char *p; size_t n; } wl_item_t;

static int bulk_items(const char *txt, size_t len, wl_item_t *it, int *count) {
    const char *e = txt + len, *p = txt;
    long c = 0;
    int digits = 0;
    while (p < e && *p >= '0' && *p <= '9' && digits < 9) { c = c * 10 + (*p - '0'); p++; digits++; }
    if (!digits || p >= e || *p != '\n' || c > WL_MAX_ITEMS || (size_t)c > len) return -1;
    p++;
    for (long k = 0; k < c; k++) {
        long l = 0; digits = 0;
        while (p < e && *p >= '0' && *p <= '9' && digits < 9) { l = l * 10 + (*p - '0'); p++; digits++; }
        if (!digits || p >= e || *p != '\n') return -1;
        p++;
        if ((size_t)l > (size_t)(e - p)) return -1;
        it[k].p = p; it[k].n = (size_t)l;
        p += l;
    }
    *count = (int)c;
    return 0;
}

static int item_eq(const wl_item_t *x, const char *s) { return x->n == strlen(s) && memcmp(x->p, s, x->n) == 0; }

static int mod_id_ok(const wl_item_t *x) {
    if (x->n == 0 || x->n > 48) return 0;
    for (size_t i = 0; i < x->n; i++) {
        char c = x->p[i];
        if (!(isalnum((unsigned char)c) || c == '_' || c == '-' || c == '.')) return 0;
    }
    return 1;
}

static void emit_chains(wb_t *b, const char *root, const char *id) {
    char path[1024];
    wb_s(b, ",\"chains\":[");
    if (snprintf(path, sizeof path, "%s/Sets/%s/chains.json", root, id) < (int)sizeof path) {
        size_t len = 0;
        char *txt = slurp(path, &len);
        wl_item_t *it = txt ? malloc(sizeof *it * WL_MAX_ITEMS) : NULL;
        int cnt = 0;
        if (it && bulk_items(txt, len, it, &cnt) == 0 && cnt % 6 == 0) {
            int first = 1;
            for (int t = 0; t < 16; t++) {
                int have = 0, nfx = 0;
                const wl_item_t *syn = NULL;
                for (int r = 0; r < cnt; r += 6) {
                    long slot = 0; int ok = it[r].n > 0 && it[r].n < 6;
                    for (size_t i = 0; ok && i < it[r].n; i++) {
                        if (it[r].p[i] < '0' || it[r].p[i] > '9') ok = 0; else slot = slot * 10 + (it[r].p[i] - '0');
                    }
                    if (!ok || slot != t || !mod_id_ok(&it[r + 2])) continue;
                    if (item_eq(&it[r + 1], "synth")) { if (!syn) { syn = &it[r]; have = 1; } }
                    else nfx++;
                }
                if (!have && !nfx) continue;
                if (!first) wb_s(b, ",");
                first = 0;
                wb_s(b, "{\"track\":"); wb_i(b, t);
                wb_s(b, ",\"module\":");
                if (syn) wb_str(b, syn[2].p, syn[2].n); else wb_s(b, "null");
                long preset = -1; int origin = 0; /* 0 unknown 1 factory 2 user */
                if (syn) {
                    const char *sb = syn[3].p, *se = sb + syn[3].n;
                    const char *pv = obj_get(sb, se, "preset");
                    if (pv && pv < se && (isdigit((unsigned char)*pv))) {
                        preset = 0;
                        for (int d = 0; pv < se && isdigit((unsigned char)*pv) && d < 9; pv++, d++) preset = preset * 10 + (*pv - '0');
                    }
                    const char *bn = obj_get(sb, se, "bank_name");
                    if (bn && bn < se && *bn == '"') {
                        if (!strncasecmp(bn + 1, "factory", 7)) origin = 1;
                        else if (!strncasecmp(bn + 1, "user", 4)) origin = 2;
                    }
                }
                wb_s(b, ",\"preset\":");
                if (preset >= 0) wb_i(b, preset); else wb_s(b, "null");
                wb_s(b, ",\"presetName\":null,\"origin\":");
                wb_s(b, origin == 1 ? "\"factory\"" : origin == 2 ? "\"user\"" : "\"unknown\"");
                wb_s(b, ",\"fx\":[");
                int ff = 1;
                for (int r = 0; r < cnt; r += 6) {
                    long slot = 0; int ok = it[r].n > 0 && it[r].n < 6;
                    for (size_t i = 0; ok && i < it[r].n; i++) {
                        if (it[r].p[i] < '0' || it[r].p[i] > '9') ok = 0; else slot = slot * 10 + (it[r].p[i] - '0');
                    }
                    if (!ok || slot != t || item_eq(&it[r + 1], "synth") || !mod_id_ok(&it[r + 2])) continue;
                    if (!ff) wb_s(b, ",");
                    ff = 0;
                    wb_str(b, it[r + 2].p, it[r + 2].n);
                }
                wb_s(b, "]}");
            }
        }
        free(it);
        free(txt);
    }
    wb_s(b, "]");
}

int web_lib_set(const char *root, const char *id, char *out, size_t cap) {
    wb_t b = { out, cap, 0, 0 };
    if (cap) out[0] = '\0';
    if (!root || !out || !cap || !id_ok(id)) return -1;
    char path[1024];
    if (snprintf(path, sizeof path, "%s/Sets/%s/seq-state.json", root, id) >= (int)sizeof path) return -1;
    size_t len = 0;
    char *txt = slurp(path, &len);

    long bpm = 0;
    int ntk = 0;
    struct { int i, active, mute; } tk[64];
    wb_t clips_b; /* clips are built in a side buffer: tracks must come first */
    size_t csz = cap;
    char *cbuf = malloc(csz ? csz : 1);
    if (!cbuf) { free(txt); return -1; }
    clips_b = (wb_t){ cbuf, csz, 0, 0 };
    cbuf[0] = '\0';
    int nclips = 0;

    if (txt && strncmp(txt, "movy1", 5) == 0) {
        char *save = NULL;
        for (char *ln = strtok_r(txt, "\n", &save); ln; ln = strtok_r(NULL, "\n", &save)) {
            if (!strncmp(ln, "bpm ", 4)) {
                bpm = strtol(ln + 4, NULL, 10);
            } else if (!strncmp(ln, "tk ", 3)) {
                long a, c, m; int n = 0;
                if (sscanf(ln + 3, "%ld %ld %ld%n", &a, &c, &m, &n) == 3 && a >= 0 && a < 64 && ntk < 64) {
                    tk[ntk].i = (int)a; tk[ntk].active = (int)c; tk[ntk].mute = m != 0; ntk++;
                }
            } else if (!strncmp(ln, "cl ", 3)) {
                long t, s, l, ls; int n = 0;
                if (sscanf(ln + 3, "%ld %ld %ld %ld%n", &t, &s, &l, &ls, &n) == 4) {
                    if (nclips++) wb_s(&clips_b, ",");
                    wb_s(&clips_b, "{\"track\":"); wb_i(&clips_b, t);
                    wb_s(&clips_b, ",\"slot\":");  wb_i(&clips_b, s);
                    wb_s(&clips_b, ",\"len\":");   wb_i(&clips_b, l);
                    wb_s(&clips_b, ",\"loop\":");  wb_i(&clips_b, ls);
                    wb_s(&clips_b, ",\"notes\":[");
                    parse_notes(&clips_b, ln + 3 + n);
                    wb_s(&clips_b, "]}");
                }
            }
        }
    }
    free(txt);

    wb_s(&b, "{\"id\":");   wb_str(&b, id, strlen(id));
    wb_s(&b, ",\"bpm\":");  wb_i(&b, bpm);
    wb_s(&b, ",\"tracks\":[");
    for (int i = 0; i < ntk; i++) {
        if (i) wb_s(&b, ",");
        wb_s(&b, "{\"i\":");      wb_i(&b, tk[i].i);
        wb_s(&b, ",\"active\":"); wb_i(&b, tk[i].active);
        wb_s(&b, ",\"mute\":");   wb_i(&b, tk[i].mute);
        wb_s(&b, "}");
    }
    wb_s(&b, "],\"clips\":[");
    if (clips_b.bad) b.bad = 1; else wb_raw(&b, cbuf, clips_b.n);
    wb_s(&b, "]");
    emit_chains(&b, root, id);
    wb_s(&b, "}");
    free(cbuf);
    return wb_done(&b);
}

/* ---- drum kits: sample names ---- */
static int hexv(char c) { return isdigit((unsigned char)c) ? c - '0' : isxdigit((unsigned char)c) ? (tolower((unsigned char)c) - 'a' + 10) : -1; }

/* One kit file -> `"cat/name":["sample",...]`. Files that are not drum racks are skipped
 * by the module's own test (a marker in the first KB). */
static void kit_file(wb_t *b, const char *path, const char *file, const char *cat, int *first) {
    const char *dot = strrchr(file, '.');
    if (!dot || (strcasecmp(dot, ".json") && strcasecmp(dot, ".ablpreset"))) return;
    size_t len = 0;
    char *buf = slurp(path, &len), key[600];
    if (!buf) return;
    char keep = len > 1024 ? buf[1024] : '\0';
    if (len > 1024) buf[1024] = '\0';
    int drum = strstr(buf, "drumZoneSettings") || strstr(buf, "drumRack");
    if (len > 1024) buf[1024] = keep;
    if (!drum) { free(buf); return; }
    int kl = snprintf(key, sizeof key, "%s/%.*s", cat, (int)(dot - file), file);
    if (kl < 0 || (size_t)kl >= sizeof key) { free(buf); return; }
    if (!*first) wb_s(b, ",");
    *first = 0;
    wb_str(b, key, (size_t)kl);
    wb_s(b, ":[");
    int n = 0;
    for (const char *p = buf; (p = strstr(p, "\"sampleUri\"")); ) {
        p += 11;
        while (*p == ' ' || *p == ':') p++;
        if (*p != '"') continue;                        /* null: an empty pad */
        const char *s = ++p, *e = strchr(s, '"');
        if (!e) break;
        p = e;
        for (const char *q = s; q < e; q++) if (*q == '/') s = q + 1;
        for (const char *q = e; q > s; ) if (*--q == '.') { e = q; break; }
        char name[256];
        size_t o = 0;
        for (; s < e && o < sizeof name; s++) {
            if (*s == '%' && e - s > 2 && hexv(s[1]) >= 0 && hexv(s[2]) >= 0) { name[o++] = (char)(hexv(s[1]) * 16 + hexv(s[2])); s += 2; }
            else name[o++] = *s;
        }
        if (!o) continue;
        if (n++) wb_s(b, ",");
        wb_str(b, name, o);
    }
    wb_s(b, "]");
    free(buf);
}

/* cat NULL = the core root: its folders name the categories. */
static void kit_dir(wb_t *b, const char *dir, const char *cat, int depth, int *first) {
    DIR *d = depth <= 8 ? opendir(dir) : NULL;
    if (!d) return;
    for (struct dirent *e; !b->bad && (e = readdir(d)); ) {
        char path[1024];
        struct stat st;
        if (e->d_name[0] == '.' || (size_t)snprintf(path, sizeof path, "%s/%s", dir, e->d_name) >= sizeof path || stat(path, &st)) continue;
        if (S_ISDIR(st.st_mode)) kit_dir(b, path, cat ? cat : e->d_name, depth + 1, first);
        else if (S_ISREG(st.st_mode)) kit_file(b, path, e->d_name, cat ? cat : "Move Kits", first);
    }
    closedir(d);
}

int web_lib_kit_samples(const char *core, const char *user, char *out, size_t cap) {
    wb_t b = { out, cap, 0, 0 };
    int first = 1;
    wb_s(&b, "{");
    kit_dir(&b, core, NULL, 0, &first);
    kit_dir(&b, user, "My Kits", 0, &first);
    wb_s(&b, "}");
    return wb_done(&b);
}
