/* Web kits page (host/web/kits.html): list the drum kits DR32 can load and load one
 * into track 1. Runs on the UI's web tick, a few files per tick. Pure: files and the
 * track's params are a ctx (web-bind.ts builds the real one).
 *
 * A kit is chosen the way the module's own browser does it (kit_cat + kit_index),
 * because DR32 then reads the kit on its worker thread; writing the `kit` path makes it
 * read the card on the audio thread. An index is only a position, so the name the
 * module answers for it is checked before anything loads, and the path after. */

export const KIT_OPS = ['kitList', 'kitLoad', 'kitFav'];
export const KIT_CORE = '/data/CoreLibrary/Track Presets/Drums';
export const KIT_USER = '/data/UserData/UserLibrary/Track Presets';
const LOOSE = 'Move Kits', MINE = 'My Kits';    // DR32's own names (dr32_kits.c)
const FILES_PER_TICK = 8;
const POLL_EVERY = 20;            // web ticks (~1 s) between two looks at track 1
const ACTIVE = 20 * 60 * 5;       // no kitList for 5 min: the page is gone, stop looking
const GIVE_UP = 20 * 8;           // 8 s for the module to answer / load
const MAX_DEPTH = 8;

export interface KitsCtx {
    get(key: string): string | null;            // params of track 1's synth
    set(key: string, value: string): void;
    moduleId(): string;
    readdir(path: string): string[];            // [] when it cannot be read
    isDir(path: string): boolean;
    head(path: string): string;                 // the first KB of a file
    favs(): string[];                           // DR32's favourites, "bank|index|name" (midi/ext-kits.ts)
    favToggle(key: string): boolean;            // false = could not be saved
    loaded(name: string): void;                 // a kit landed: refresh the screen
}

interface Kit { name: string; path: string }
interface Todo { path: string; cat: string; depth: number }
interface Load { n: number; key: string; st: 'loading' | 'ok' | 'error'; error?: string }

let lists: { [cat: string]: Kit[] } = {}, next: { [cat: string]: Kit[] } = {};
let todo: Todo[] = [], scanning = false, ready = false;
let active = 0, tick = 0;
let t1 = { mod: '', kit: '' };
let banks: string[] = [], favKeys: string[] = [];     // DR32's category order; the starred "Category/Name"s
let load: Load | null = null, want: { cat: string; kit: Kit; sent: boolean; left: number } | null = null;

export function kitsReset(): void {
    lists = {}; next = {}; todo = []; scanning = ready = false; active = tick = 0;
    t1 = { mod: '', kit: '' }; load = null; want = null; banks = []; favKeys = [];
}

const isPreset = (n: string): boolean => /\.(ablpreset|json)$/i.test(n);
const stem = (n: string): string => n.slice(n.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
const low = (k: Kit): string => k.name.toLowerCase();

function children(ctx: KitsCtx, dir: string, cat: string, depth: number): void {
    for (const n of ctx.readdir(dir)) if (n[0] !== '.') todo.push({ path: dir + '/' + n, cat, depth });
}

function scanStart(ctx: KitsCtx): void {
    next = {}; todo = []; scanning = true;
    children(ctx, KIT_CORE, '', 0);
    children(ctx, KIT_USER, MINE, 0);
}

function scanTick(ctx: KitsCtx): void {
    for (let i = 0; i < FILES_PER_TICK && todo.length; i++) {
        const t = todo.shift()!;
        if (ctx.isDir(t.path)) {        // a folder directly under the core root names the category
            if (t.depth < MAX_DEPTH) children(ctx, t.path, t.cat || t.path.slice(t.path.lastIndexOf('/') + 1), t.depth + 1);
            continue;
        }
        if (!isPreset(t.path)) continue;
        const h = ctx.head(t.path);     // the same test as the module's: a drum rack says so in its first KB
        if (!h.includes('drumZoneSettings') && !h.includes('drumRack')) continue;
        const cat = t.cat || LOOSE;
        (next[cat] = next[cat] ?? []).push({ name: stem(t.path), path: t.path });
    }
    if (todo.length) return;
    for (const c of Object.keys(next)) next[c].sort((a, b) => (low(a) < low(b) ? -1 : low(a) > low(b) ? 1 : 0));
    lists = next; scanning = false; ready = true;
}

/** "Category/Name" of a kit path, '' when it is not one of the listed kits. */
function keyOfPath(path: string): string {
    for (const c of Object.keys(lists)) for (const k of lists[c]) if (k.path === path) return c + '/' + k.name;
    return '';
}

/** DR32's categories in its own order ([] until its scan is done: before that it lists only Init). */
function readBanks(ctx: KitsCtx): string[] {
    try {
        const v = JSON.parse(ctx.get('kit_cat_items') ?? ''), out: string[] = [];
        if (Array.isArray(v) && v.length > 1) for (const c of v) out[c.index] = c.label;
        return out;
    } catch { return []; }
}

/** The favourites that are this kit. The bank tells apart two kits of one name, once it is known. */
const favsOf = (ctx: KitsCtx, cat: string, name: string): string[] => ctx.favs().filter((f) => {
    const [bank, , ...rest] = f.split('|');
    return rest.join('|') === name && (!banks.length || banks[parseInt(bank, 10)] === cat);
});

/** Star or unstar a kit in the list the Move's own favourite gestures use. */
function setFav(ctx: KitsCtx, cat: string, kit: Kit, on: boolean): string | null {
    const now = favsOf(ctx, cat, kit.name);
    if (on === now.length > 0) return null;
    if (on && !banks.includes(cat)) return t1.mod === 'dr32' ? 'DR32 does not list it yet: reload the module' : 'T1 has no DR32';
    const keys = on ? [banks.indexOf(cat) + '|' + lists[cat].indexOf(kit) + '|' + kit.name] : now;
    const ok = keys.map((k) => ctx.favToggle(k)).every(Boolean);
    look(ctx);
    return ok ? null : 'could not save the favourites';
}

const look = (ctx: KitsCtx): void => {
    const mod = ctx.moduleId();
    if (mod === 'dr32' && !banks.length) banks = readBanks(ctx);
    favKeys = [];
    for (const f of ctx.favs()) {                       // once a second: over the favourites, not over every kit
        const [bank, , ...rest] = f.split('|'), name = rest.join('|');
        for (const c of banks.length ? [banks[parseInt(bank, 10)]] : Object.keys(lists)) {
            if (lists[c]?.some((k) => k.name === name) && !favKeys.includes(c + '/' + name)) favKeys.push(c + '/' + name);
        }
    }
    t1 = { mod, kit: mod === 'dr32' ? keyOfPath(ctx.get('kit') ?? '') : '' };
};

/** Run one op; an error text or null. A load goes on in kitsTick: its result is `kits.load`. */
export function kitOp(ctx: KitsCtx, op: any): string | null {
    active = ACTIVE;
    if (op.op === 'kitList') {
        if (!scanning) scanStart(ctx);
        banks = [];         // a reloaded module may order its categories anew
        look(ctx);
        return null;
    }
    const kit = Object.prototype.hasOwnProperty.call(lists, op.cat) ? lists[op.cat].find((k) => k.name === op.name) : undefined;
    if (!kit) return 'no such kit';
    look(ctx);
    if (op.op === 'kitFav') return typeof op.on === 'boolean' ? setFav(ctx, op.cat, kit, op.on) : 'bad op';
    if (t1.mod !== 'dr32') return 'T1 has no DR32';
    want = { cat: op.cat, kit, sent: false, left: GIVE_UP };
    load = { n: (load?.n ?? 0) + 1, key: op.cat + '/' + kit.name, st: 'loading' };
    return null;
}

function finish(ctx: KitsCtx, error?: string): void {
    if (load) load = { ...load, st: error ? 'error' : 'ok', ...(error ? { error } : {}) };
    if (!error && want) ctx.loaded(want.kit.name);
    want = null;
    look(ctx);
}

/** Put the module's cursor on the kit; false when it does not list it. */
function choose(ctx: KitsCtx, cat: number, kit: Kit, guess: number): boolean {
    const was = ctx.get('kit_cat');
    ctx.set('kit_cat', String(cat));
    const n = parseInt(ctx.get('kit_count') ?? '', 10) || 0;
    const at = (i: number): boolean => { ctx.set('kit_index', String(i)); return ctx.get('kit_name') === kit.name; };
    if (guess < n && at(guess)) return true;
    /* The module scans its folders once, so its list can be older than ours. Moving the
     * cursor loads nothing until it rests, so this only loads the one it stops on. */
    for (let i = 0; i < n; i++) if (i !== guess && at(i)) return true;
    if (was !== null) ctx.set('kit_cat', was);      // back to the loaded kit's category: cancels the pending load
    return false;
}

function loadTick(ctx: KitsCtx): void {
    if (!want) return;
    if (ctx.moduleId() !== 'dr32') { finish(ctx, 'T1 has no DR32'); return; }
    if (--want.left <= 0) { finish(ctx, 'DR32 did not load it'); return; }
    if (want.sent) {
        if (want.left % 3 === 0 && ctx.get('kit') === want.kit.path) finish(ctx);
        return;
    }
    const { cat, kit } = want, c = readBanks(ctx).indexOf(cat);
    if (c < 0) return;                              // still scanning, or not answering yet
    if (!choose(ctx, c, kit, lists[cat]?.findIndex((k) => k.path === kit.path) ?? 0)) { finish(ctx, 'DR32 does not list it yet: reload the module'); return; }
    want.sent = true;
}

/** Once per web tick; costs nothing until a page has asked for the kits. */
export function kitsTick(ctx: KitsCtx): void {
    if (active <= 0) return;
    active--;
    if (scanning) scanTick(ctx);
    loadTick(ctx);
    if (++tick % POLL_EVERY === 0 && !want) look(ctx);
}

/** The snapshot's `kits`, or undefined while no page uses it. */
export function kitsSnap(): object | undefined {
    if (active <= 0) return undefined;
    const list: { [cat: string]: string[] } = {};
    for (const c of Object.keys(lists)) list[c] = lists[c].map((k) => k.name);
    return { ready, list, t1, favs: favKeys, ...(load ? { load } : {}) };
}
