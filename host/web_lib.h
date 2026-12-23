#ifndef WEB_LIB_H
#define WEB_LIB_H
#include <stddef.h>

/* Read-only view of Movy's Set library as JSON. Never loads anything into the
 * engine. Both return the JSON length (>= 0) or -1 on error / if it does not
 * fit in `cap` (out is then an empty string). A missing or corrupt file gives
 * an empty-but-valid document, not an error. */

/* {"current":id,"sets":[{"id","name","created","clips","parent"}]}
 * from <root>/library.json. */
int web_lib_list(const char *root, char *out, size_t cap);

/* {"id","bpm","tracks":[{"i","active","mute"}],"clips":[{"track","slot","len",
 * "loop","notes":[{"tick","gate","pitch","vel","step"}]}]}
 * from <root>/Sets/<id>/seq-state.json. Returns -1 for an invalid id. */
int web_lib_set(const char *root, const char *id, char *out, size_t cap);

/* {"<category>/<kit>":["Kick 1",...]}: the sample names inside every drum kit, for the
 * kits page's search. `core` holds one folder per category; everything under `user`
 * (any depth) is "My Kits" - the same keys as src/brain/web-kits.ts. */
int web_lib_kit_samples(const char *core, const char *user, char *out, size_t cap);

#endif
