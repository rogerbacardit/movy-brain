// Stand-in for the Move's UI side of the web manager (src/brain/web-service.ts):
// consumes ops from web_dev (one line per request on stdin), applies them with the
// real applyOp, persists into the COPY of the library, answers one line per request
// with the snapshot JSON. Usage: node dev-ui.mjs <libCopy> <dist/esm>
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const [lib, esm] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(join(esm, p)).href);
const { brainParse, brainSerialize, emptyBrain } = await imp('brain/model.js');
const { slParse, slSerialize } = await imp('brain/setlists.js');
const { applyOp, snapshot, webStateNew } = await imp('brain/web-api.js');
const { KIT_OPS, KIT_CORE, kitOp, kitsSnap, kitsTick } = await imp('brain/web-kits.js');

/* The /kits page: a fake DR32 on T1 (env WEB_DEV_T1=<module id> for another module). */
/* env WEB_DEV_KITLIST=<json file {category:[names]}> replaces the short list (e.g. the Move's own 81 kits). */
const KITS = process.env.WEB_DEV_KITLIST ? JSON.parse(readFileSync(process.env.WEB_DEV_KITLIST, 'utf8')) : { Electronic: ['606 Kit', '808 Kit', 'Lay Down Kit', 'LD Kit'], Hybrid: ['BADSISTA Kit 1', 'LDre Mellow Kit', 'Taxi Kit'], Acoustic: ['Tamuz Kit'] };
let favList = ['0|1|808 Kit'];
const dr = { cat: 0, idx: 0, kit: '', at: 0 };
const kitCat = () => Object.keys(KITS)[dr.cat], kitPath = () => KIT_CORE + '/' + kitCat() + '/' + KITS[kitCat()][dr.idx] + '.json';
const kitsCtx = {
    favs: () => favList, favToggle: (k) => { favList = favList.includes(k) ? favList.filter((x) => x !== k) : [...favList, k]; return true; },
    moduleId: () => process.env.WEB_DEV_T1 ?? 'dr32', loaded: () => {}, head: () => 'drumRack',
    isDir: (p) => !p.endsWith('.json'),
    readdir: (p) => (p === KIT_CORE ? Object.keys(KITS) : (KITS[p.slice(KIT_CORE.length + 1)] ?? []).map((n) => n + '.json')),
    get: (k) => {
        if (dr.at && Date.now() > dr.at) { dr.kit = kitPath(); dr.at = 0; }
        return { kit: dr.kit, kit_cat: String(dr.cat), kit_count: String(KITS[kitCat()].length), kit_name: KITS[kitCat()][dr.idx],
            kit_cat_items: JSON.stringify(Object.keys(KITS).map((label, index) => ({ index, label }))) }[k] ?? null;
    },
    set: (k, v) => { if (k === 'kit_cat') { dr.cat = +v; dr.idx = 0; } else dr.idx = +v; dr.at = Date.now() + 400; },
};

/* The panel: 32 fake pads, focus moved by padPick (pads 17-32 empty, pad 5 a synth engine). */
const { PAD_OPS, padOp, padSnap, padTick } = await imp('brain/web-pad.js');
const HITS = ['Kick Lore 2', 'Snare Dry', 'Clap Wide', 'Rim', 'FM Tom', 'Hihat Closed', 'Shaker 04', 'Tom Low', 'Tom Mid', 'Tom Hi', 'Hihat Open', 'Crash', 'Ride', 'Cowbell', 'Vox Chop', 'Sub 808'];
const wave = Array.from({ length: 128 }, (_, i) => { const a = Math.round(98 * Math.exp(-i / 34) * (0.55 + 0.45 * Math.abs(Math.sin(i * 1.7)))); return `${-a},${a}`; }).join();
const pads = Array.from({ length: 32 }, (_, i) => ({ sample: HITS[i] ? '/data/' + HITS[i] + '.wav' : '', frames: HITS[i] ? '9000' : '0', start: '0', end: '1', transpose: '0', detune: '0', choke: '0', volume: '0',
    atk_knob: '0.0000', hold_knob: '0.3569', dcy_knob: '0.5000', env_mode: 'Trigger', cutoff: '22000', resonance: '0', peak_db: '0', filter_type: 'Lowpass', filter_on: '0', waveform: HITS[i] ? wave : '' }));
Object.assign(pads[0], { start: '0.08', end: '0.72', transpose: '3', detune: '-12', choke: '2', volume: '-3.5', atk_knob: '0.3', cutoff: '2400', resonance: '0.45', filter_on: '1' });
let padNow = 1;
const padGet = (k) => {
    if ((process.env.WEB_DEV_T1 ?? 'dr32') !== 'dr32') return null;
    const head = { kit: dr.kit || 'dr32:init', ui_current_pad: String(padNow), ui_engine: padNow === 5 ? '3' : '0', link: 'One' }, m = /^pad(\d*)_(.+)$/.exec(k);
    return head[k] ?? (m ? pads[(m[1] || padNow) - 1][m[2]] || null : null);
};
const padCtx = {
    getMany: (ks) => ks.map(padGet), set: (k, v) => { padNow = +v; },
    edit: (k, v) => { const m = /^pad(\d+)_(.+)$/.exec(k); pads[m[1] - 1][m[2]] = v; },
};

/* RithmGen on T1's MIDI FX, answering as its C code does (env WEB_DEV_GEN=none: no track has it). */
const { GEN_OPS, genOp, genSnap, genTick } = await imp('brain/web-gen.js');
const STYLES = 'french_touch industrial pop_rock_alt minimal full_bigbeat jazz_fusion bossa_nova experimental reggaeton dembow dancehall one_drop dub_steppers nyabinghi cumbia son_clave bachata afrobeats amapiano organic_house lofi trip_hop downtempo ambient_pulse ambient_drift ambient_tribal phasing dub_techno microhouse uk_garage half_time motorik'.split(' ');
const SHORT = STYLES.map((s) => ({ reggaeton: 'RGTN', french_touch: 'FRNC' }[s] ?? s.replace(/_/g, '').slice(0, 4).toUpperCase()));
const rg = { style: 8, density: 62, variation: 30, triplet: 0, layers: 9, swap: 0, repeat: 1, rate: 1, gate: 1, pos: 2, decay: 20, play: 1, follow: 0, seed: 7 };
const rgSet = (k, v) => { if (k === 'regen') rg.seed++; else rg[k] = +v; if (k === 'style') Object.assign(rg, { density: 40 + v % 5 * 8, variation: 25, triplet: 0, layers: 6 + v % 8 }); };
const INKS = ['7F', '7D', '2E', '07', '26', '09', '10'];
const rgGet = (t, k) => {
    if (process.env.WEB_DEV_GEN === 'none' || t !== 0 || !k.startsWith('midi_fx1')) return null;
    return { _module: 'rithmgen', ':state': JSON.stringify(rg), ':status_text': rg.play ? `4:${SHORT[rg.style]} 92BPM L${rg.layers} #${rg.seed}` : `5:${SHORT[rg.style]} GEN OFF`,
        ':step_leds': !rg.play || rg.follow ? '' : Array.from({ length: 16 }, (_, i) => ((i * 7 + rg.style * 3 + rg.seed) % 100 < rg.density || i % 4 === 0 ? INKS[(i * 3 + rg.style + rg.seed) % 7] : i % 4 ? '77' : '73')).join(''),
        ':chain_params': JSON.stringify([{ key: 'style', options: STYLES, short_options: SHORT }]) }[k.slice(8)] ?? null;
};
const genCtx = { getMany: (t, ks) => ks.map((k) => rgGet(t, k)), edit: (t, k, v) => rgSet(k.slice(9), +v), editWhole: (t, ck, k, v) => rgSet(k, +v) };

const atomic = (path, text) => { const t = path + '.tmp'; writeFileSync(t, text); renameSync(t, path); };
const uiPath = (id) => join(lib, 'Sets', id, 'ui-state.json');
const slPath = join(lib, 'setlists.json');
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

const ids = readdirSync(join(lib, 'Sets'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const brains = {};
for (const id of ids) { const o = readJson(uiPath(id)); brains[id] = o && o.brain ? brainParse(o.brain) : emptyBrain(); }
let state = webStateNew(brains, slParse(existsSync(slPath) ? readFileSync(slPath, 'utf8') : null), 1);

const json = (b) => JSON.stringify(brainSerialize(b));
function persist(before, after) {
    for (const id of Object.keys(after.brains)) {
        if (id in before.brains && json(after.brains[id]) === json(before.brains[id])) continue;
        const o = readJson(uiPath(id)) ?? {};
        o.brain = brainSerialize(after.brains[id]);
        mkdirSync(join(lib, 'Sets', id), { recursive: true });
        atomic(uiPath(id), JSON.stringify(o));
    }
    if (JSON.stringify(after.setlists) !== JSON.stringify(before.setlists)) atomic(slPath, slSerialize(after.setlists));
}

let lastOps = [], opSeq = 0;
function handle(line) {
    let op = null, err = null;
    try {
        op = JSON.parse(line);
        const r = KIT_OPS.includes(op.op) || PAD_OPS.includes(op.op) || GEN_OPS.includes(op.op) ? null : applyOp(state, op);
        if (!r) err = GEN_OPS.includes(op.op) ? genOp(genCtx, op) : PAD_OPS.includes(op.op) ? padOp(padCtx, op) : kitOp(kitsCtx, op);
        else if (!r.ok) err = r.error ?? 'rejected';
        else { persist(state, r.state); state = r.state; }
    } catch (e) { err = op ? 'op failed: ' + e.message : 'bad json'; }
    const e = { op: op && typeof op.op === 'string' ? op.op : '?', ok: err === null };
    if (op && (typeof op.id === 'string' || typeof op.id === 'number')) e.id = op.id;
    if (err !== null) e.error = err;
    lastOps = [...lastOps, e].slice(-8); opSeq++;
}
const snap = () => { const s = snapshot(state); s.lastOps = lastOps; s.opSeq = opSeq; kitsTick(kitsCtx); const k = kitsSnap(); if (k) s.kits = k; padTick(padCtx); const p = padSnap(); if (p !== undefined) s.pad = p; genTick(genCtx); const g = genSnap(); if (g !== undefined) s.gen = g; return JSON.stringify(s); };

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
    if (line.startsWith('OP ')) handle(line.slice(3));
    process.stdout.write(snap() + '\n');          // exactly one reply per request
});
rl.on('close', () => process.exit(0));
