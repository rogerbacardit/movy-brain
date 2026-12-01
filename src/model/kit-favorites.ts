/* Pure logic for kit favorites and random-pick, with no side effects.
 * Every function takes its data as arguments and returns new values. */

/* ── Types ─────────────────────────────────────────────────────────────── */

/** Module ID (key) → list of kit keys (values). */
export type FavStore = Record<string, string[]>;

/* ── Path ──────────────────────────────────────────────────────────────── */

export const FAV_PATH = '/data/UserData/movy-favorites.json';

/* ── Parse / Serialize ────────────────────────────────────────────────── */

/** Tolerant parser: null, empty, broken JSON or non-object → `{}`. */
export function parseFavorites(raw: string | null): FavStore {
    if (raw == null || raw === '') return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {};
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return {};
    }
    const out: FavStore = {};
    for (const [k, v] of Object.entries(parsed)) {
        if (!Array.isArray(v)) continue;
        const filtered = v.filter((item) => typeof item === 'string');
        if (filtered.length > 0) {
            out[k] = filtered;
        }
    }
    return out;
}

/** Pretty-print with 2-space indent. */
export function serializeFavorites(store: FavStore): string {
    return JSON.stringify(store, null, 2);
}

/* ── Queries ──────────────────────────────────────────────────────────── */

export function isFavorite(store: FavStore, moduleId: string, key: string): boolean {
    return (store[moduleId] || []).includes(key);
}

/* ── Mutations (immutable) ────────────────────────────────────────────── */

/** Return a new store with `key` toggled. If the module's list becomes empty,
 * the module key is removed entirely. */
export function toggleFavorite(store: FavStore, moduleId: string, key: string): FavStore {
    const list = store[moduleId] || [];
    const idx = list.indexOf(key);
    const next = idx >= 0 ? list.filter((_, i) => i !== idx) : [...list, key];
    const out = { ...store };
    if (next.length === 0) {
        delete out[moduleId];
    } else {
        out[moduleId] = next;
    }
    return out;
}

/** Return a copy of the module's favorite list, or `[]`. */
export function listFavorites(store: FavStore, moduleId: string): string[] {
    const list = store[moduleId];
    return list ? [...list] : [];
}

/* ── Stepping ─────────────────────────────────────────────────────────── */

/** Walk forward (1) or backward (-1) through a list with wrap-around.
 * Empty list → `null`. Current not in list → first element (dir=1) or last (dir=-1). */
export function stepFavorite(
    list: string[],
    currentKey: string | null,
    dir: 1 | -1,
): string | null {
    if (list.length === 0) return null;
    const idx = list.indexOf(currentKey ?? '');
    if (idx < 0) return dir === 1 ? list[0] : list[list.length - 1];
    const next = (idx + dir + list.length) % list.length;
    return list[next];
}

/* ── Random ───────────────────────────────────────────────────────────── */

/** Pick an index in `[0, count)`. Never equals `current` when `count > 1`.
 * `rnd` defaults to `Math.random` but is injectable for tests. */
export function pickRandomIndex(
    count: number,
    current: number,
    rnd: () => number = Math.random,
): number {
    if (count <= 0) return -1;
    if (count === 1) return 0;
    let candidate = Math.floor(rnd() * (count - 1));
    if (candidate >= current) candidate += 1;
    return candidate;
}

/* ── IO adapters ──────────────────────────────────────────────────────── */

/** Read then parse. Silently returns `{}` on any error from `read`. */
export function loadFavorites(read: (path: string) => string | null): FavStore {
    try {
        return parseFavorites(read(FAV_PATH));
    } catch {
        return {};
    }
}

/** Serialize then write. Returns `true` on success. */
export function saveFavorites(
    store: FavStore,
    write: (path: string, data: string) => unknown,
): boolean {
    try {
        const result = write(FAV_PATH, serializeFavorites(store));
        return result !== false;
    } catch {
        return false;
    }
}
