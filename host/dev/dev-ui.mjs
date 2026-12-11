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
        const r = applyOp(state, op);
        if (!r.ok) err = r.error ?? 'rejected';
        else { persist(state, r.state); state = r.state; }
    } catch (e) { err = op ? 'op failed: ' + e.message : 'bad json'; }
    const e = { op: op && typeof op.op === 'string' ? op.op : '?', ok: err === null };
    if (op && (typeof op.id === 'string' || typeof op.id === 'number')) e.id = op.id;
    if (err !== null) e.error = err;
    lastOps = [...lastOps, e].slice(-8); opSeq++;
}
const snap = () => { const s = snapshot(state); s.lastOps = lastOps; s.opSeq = opSeq; return JSON.stringify(s); };

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
    if (line.startsWith('OP ')) handle(line.slice(3));
    process.stdout.write(snap() + '\n');          // exactly one reply per request
});
rl.on('close', () => process.exit(0));
