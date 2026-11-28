/* Measures the Set-switch audio gap, with and without a preload
 * (briefs/07-CAMBIO-DE-SET.md): play running, A -> B -> A through the Sets
 * page, reading movy-host's own `slow frame` lines and the session's
 * `set ready after` for each switch. Opt-in: it needs two big library Sets on
 * the box and is a measurement, not a check. Results land in the scenario
 * notes and /tmp/set-switch-gap.json. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { scenario } from '../runner.js';
import { Device } from '../device.js';
import { Probe } from '../probe.js';
import * as fixture from '../fixture.js';
import { setsNav } from '../sets-nav.js';
import { SSH_OPTS } from '../ssh.js';
import { cc, CC_PLAY } from '../midi.js';

const run = promisify(execFile);
const LOG = '/data/UserData/schwung/movy-host.log';
const PREFER = ['ac82abbb-3cce-4eaa-9504-2a284dfd2892', '0b986950-53ae-43ec-b6d7-61c81daa39fb'];
const ROUNDS = 3;

scenario('set-switch-gap', async (t) => {
    fixture.setHost(t.host);
    const dev = new Device(t.tx);
    const probe = new Probe(t.tx);
    const { lib, openSet, openPage, cursorTo, rowOf, ready, libUntil } = setsNav(t.tx, dev, probe);
    const ssh = async (cmd: string) =>
        (await run('ssh', [...SSH_OPTS, `ableton@${t.host}`, cmd], { maxBuffer: 16 << 20 })).stdout;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    await fixture.ensure(t.tx, () => dev.open(probe), () => dev.close(probe));
    await dev.deployUi();
    await dev.open(probe);
    const rows = (await lib()).rows.map((r) => r.id);
    const ids = PREFER.every((p) => rows.includes(p)) ? PREFER : rows.slice(0, 2);
    if (ids.length < 2) throw new Error('needs two library Sets');
    await openSet(ids[0]);
    await t.tx.uiMidi(cc(CC_PLAY, 127));
    await sleep(1500);

    const out: Record<string, unknown[]> = { cold: [], preload: [] };
    for (const mode of ['cold', 'preload'] as const) {
        for (let i = 0; i < ROUNDS * 2; i++) {
            const to = ids[(i + 1) % 2];
            const from = await ssh(`wc -l < ${LOG}`);
            await openPage();
            await cursorTo(await rowOf(to));
            if (mode === 'preload') await sleep(9000);
            else await t.tx.engineSetQueued('set', 'unpreload');
            await dev.tap.jog();
            await libUntil(`Set ${to} open`, (l) => l.cur === to);
            await ready();
            await sleep(1500);
            const log = await ssh(`tail -n +${Number(from.trim()) + 1} ${LOG} | grep -E "slow frame|load blocked|set ready after|built off"`);
            const lines = log.split('\n').filter(Boolean);
            const slow = [...log.matchAll(/slow frame \d+: (\d+) us/g)].map((m) => Number(m[1]) / 1000);
            const rdy = Number(/set ready after (\d+)ms/.exec(log)?.[1] ?? NaN);
            out[mode].push({ to, readyMs: rdy, slowSumMs: Math.round(slow.reduce((a, b) => a + b, 0)),
                             slowMaxMs: Math.round(Math.max(0, ...slow)), slowFrames: slow.length,
                             loadBlocked: lines.filter((l) => l.includes('load blocked')).length });
        }
    }
    writeFileSync('/tmp/set-switch-gap.json', JSON.stringify({ ids, ...out }, null, 2));
    t.note('gap', out);
    t.check('measured', 'both modes were measured', out.cold.length > 0 && out.preload.length > 0,
        { expected: 'samples', actual: JSON.stringify(out) });
}, { optIn: 'a measurement (briefs/07): needs two big library Sets on the box' });
