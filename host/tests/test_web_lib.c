#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include "web_lib.h"

static int fails;
#define CHECK(c) do { if (!(c)) { printf("FAIL %s:%d %s\n", __FILE__, __LINE__, #c); fails++; } } while (0)

static void put(const char *root, const char *rel, const char *txt) {
    char p[1024];
    snprintf(p, sizeof p, "%s/%s", root, rel);
    for (char *s = p + strlen(root) + 1; *s; s++)
        if (*s == '/') { *s = 0; mkdir(p, 0755); *s = '/'; }
    FILE *f = fopen(p, "wb");
    fputs(txt, f);
    fclose(f);
}

int main(int argc, char **argv) {
    const char *root = argc > 1 ? argv[1] : "web_lib_fixture";
    mkdir(root, 0755);
    put(root, "library.json",
        "{\"v\":1,\"current\":\"abc1\",\"sets\":[{\"id\":\"abc1\",\"name\":\"Se\\\"t 1\",\"created\":1794090510207,\"clips\":4,\"legacy\":\"x\"},"
        "{\"id\":\"mmwj9\",\"name\":\"B\",\"created\":5,\"clips\":0,\"parent\":\"abc1\"}]}");
    put(root, "Sets/abc1/seq-state.json",
        "movy1\ngen 85\nbpm 12000\nswing 50\ntk 0 1 0\ntk 1 0 1\n"
        "cl 0 1 16 4 0:24:36:29:0;96:24:37:60:4\ncp 0 1 1 1 0 100\ncl 1 0 8 0 \n");
    put(root, "Sets/bad1/seq-state.json", "\x01garbage\n{{{ cl 0 0\n");
    put(root, "Sets/bad2/seq-state.json", "movy1\nbpm zz\ntk x\ncl 0 0 16 0 1:2:3\ncl 2 2 4 0 9:8:7:6:5;junk\n");

    /* bulk chains.json: track0 obxd preset 4 Factory + fx; track2 8w8 (no preset); slot 19 = bus (skipped);
     * item lengths are BYTES */
    put(root, "Sets/abc1/chains.json", "24\n1\n05\nsynth4\nobxd51\n{\"preset\":4,\"bank_name\":\"Factory\",\"x\":{\"preset\":9}}0\n0\n1\n08\nmidi_fx19\nbranchage0\n0\n0\n1\n25\nsynth3\n8w87\n{\"v\":4}0\n0\n2\n198\nimported1\n10\n0\n0\n");
    put(root, "Sets/bad3/chains.json", "30\n1\n0\n5\nsynth\n99\nobxd\n");   /* truncated */
    put(root, "Sets/bad4/chains.json", "99999999999\nxx");
    put(root, "Sets/bad5/chains.json", "6\n1\n0\n5\nsynth\n6\n../x/y\n1\n{\n0\n\n0\n\n");

    char o[4096];
    int n = web_lib_list(root, o, sizeof o);
    CHECK(n == (int)strlen(o));
    CHECK(strstr(o, "\"current\":\"abc1\""));
    CHECK(strstr(o, "\"name\":\"Se\\\"t 1\""));
    CHECK(strstr(o, "\"created\":1794090510207,\"clips\":4,\"parent\":\"\""));
    CHECK(strstr(o, "\"id\":\"mmwj9\"") && strstr(o, "\"parent\":\"abc1\""));
    CHECK(!strstr(o, "legacy"));

    n = web_lib_set(root, "abc1", o, sizeof o);
    CHECK(n > 0);
    CHECK(strstr(o, "\"bpm\":12000"));
    CHECK(strstr(o, "{\"i\":1,\"active\":0,\"mute\":1}"));
    CHECK(strstr(o, "{\"track\":0,\"slot\":1,\"len\":16,\"loop\":4,\"notes\":[{\"tick\":0,\"gate\":24,\"pitch\":36,\"vel\":29,\"step\":0},{\"tick\":96,"));
    CHECK(strstr(o, "{\"track\":1,\"slot\":0,\"len\":8,\"loop\":0,\"notes\":[]}"));

    n = web_lib_set(root, "abc1", o, sizeof o);
    CHECK(strstr(o, "\"chains\":[{\"track\":0,\"module\":\"obxd\",\"preset\":4,\"presetName\":null,\"origin\":\"factory\",\"fx\":[\"branchage\"]}"));
    CHECK(strstr(o, "{\"track\":2,\"module\":\"8w8\",\"preset\":null,\"presetName\":null,\"origin\":\"unknown\",\"fx\":[]}"));
    CHECK(!strstr(o, "imported") && !strstr(o, "\"track\":19"));
    n = web_lib_set(root, "bad1", o, sizeof o);
    CHECK(strstr(o, "\"chains\":[]"));
    n = web_lib_set(root, "bad3", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"chains\":[]"));
    n = web_lib_set(root, "bad4", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"chains\":[]"));
    n = web_lib_set(root, "bad5", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"chains\":[]"));

    const char *evil[] = { "../abc1", "abc1/../x", "..", "", "ABC", "a.b", "-x", "abc1\n",
                           "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "/etc" };
    for (size_t i = 0; i < sizeof evil / sizeof *evil; i++) CHECK(web_lib_set(root, evil[i], o, sizeof o) == -1);
    CHECK(web_lib_set(root, NULL, o, sizeof o) == -1);

    /* truncation: every cap below the full length fails cleanly, never overruns */
    n = web_lib_set(root, "abc1", o, sizeof o);
    for (int cap = 1; cap <= n; cap++) {
        char *t = malloc((size_t)cap + 8);
        memset(t, 'Z', (size_t)cap + 8);
        CHECK(web_lib_set(root, "abc1", t, (size_t)cap) == -1);
        CHECK(t[0] == '\0');
        CHECK(t[cap] == 'Z' && t[cap + 7] == 'Z');
        free(t);
    }
    CHECK(web_lib_set(root, "abc1", o, (size_t)n + 1) == n);
    n = web_lib_list(root, o, sizeof o);
    for (int cap = 1; cap <= n; cap++) CHECK(web_lib_list(root, o, (size_t)cap) == -1);

    /* corrupt / missing */
    n = web_lib_set(root, "bad1", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"tracks\":[]") && strstr(o, "\"clips\":[]"));
    n = web_lib_set(root, "bad2", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"bpm\":0") && strstr(o, "\"tracks\":[]"));
    CHECK(strstr(o, "{\"track\":2,\"slot\":2,\"len\":4,\"loop\":0,\"notes\":[{\"tick\":9,\"gate\":8,\"pitch\":7,\"vel\":6,\"step\":5}]}"));
    n = web_lib_set(root, "nope", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"clips\":[]"));
    put(root, "library.json", "{\"sets\":[{\"id\":\"a\",\"na");
    n = web_lib_list(root, o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"sets\":["));
    n = web_lib_list("web_lib_no_such_dir", o, sizeof o);
    CHECK(n > 0 && strstr(o, "\"sets\":[]"));

    /* drum kits: names decoded, other presets and empty pads left out */
    put(root, "kits/Hybrid/LDre Mellow Kit.json", "{\"kind\":\"drumRack\",\"a\":{\"sampleUri\": \"ableton:/p/Kick%20LDre%202.wav\"},\"b\":{\"sampleUri\": null},\"c\":{\"sampleUri\":\"x/A%23 1.5.aif\"}}");
    put(root, "mine/sub/Own.ablpreset", "{\"drumRack\":1,\"sampleUri\":\"Snare.wav\"}");
    put(root, "mine/Bass.ablpreset", "{\"kind\":\"x\",\"sampleUri\":\"Bass.wav\"}");
    char kc[600], ku[600];
    snprintf(kc, sizeof kc, "%s/kits", root); snprintf(ku, sizeof ku, "%s/mine", root);
    n = web_lib_kit_samples(kc, ku, o, sizeof o);
    CHECK(n > 0 && !strcmp(o, "{\"Hybrid/LDre Mellow Kit\":[\"Kick LDre 2\",\"A# 1.5\"],\"My Kits/Own\":[\"Snare\"]}"));
    for (int cap = 1; cap <= n; cap++) CHECK(web_lib_kit_samples(kc, ku, o, (size_t)cap) == -1);
    CHECK(web_lib_kit_samples("no_such", "no_such", o, sizeof o) == 2);

    printf(fails ? "web_lib: %d FAILED\n" : "web_lib: all ok\n", fails);
    return fails != 0;
}
