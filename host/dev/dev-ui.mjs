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
const KITS = { Electronic: ['606 Kit', '808 Kit', 'Lay Down Kit', 'LD Kit'], Hybrid: ['BADSISTA Kit 1', 'LDre Mellow Kit', 'Taxi Kit'], Acoustic: ['Tamuz Kit'] };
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
        const r = KIT_OPS.includes(op.op) ? null : applyOp(state, op);
        if (!r) err = kitOp(kitsCtx, op);
        else if (!r.ok) err = r.error ?? 'rejected';
        else { persist(state, r.state); state = r.state; }
    } catch (e) { err = op ? 'op failed: ' + e.message : 'bad json'; }
    const e = { op: op && typeof op.op === 'string' ? op.op : '?', ok: err === null };
    if (op && (typeof op.id === 'string' || typeof op.id === 'number')) e.id = op.id;
    if (err !== null) e.error = err;
    lastOps = [...lastOps, e].slice(-8); opSeq++;
}
const snap = () => { const s = snapshot(state); s.lastOps = lastOps; s.opSeq = opSeq; kitsTick(kitsCtx); const k = kitsSnap(); if (k) s.kits = k; return JSON.stringify(s); };

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
    if (line.startsWith('OP ')) handle(line.slice(3));
    process.stdout.write(snap() + '\n');          // exactly one reply per request
});
rl.on('close', () => process.exit(0));
