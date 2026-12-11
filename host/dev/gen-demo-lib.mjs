// Generates a realistic DEMO Movy library (no Move needed) into host/build/demo-lib
// (or the dir given as argv[2]): library.json, setlists.json and Sets/<uuid>/
// {seq-state.json, ui-state.json, chains.json, versions.json}. Deterministic (fixed
// seed), no dependencies. Used by web-dev.sh --demo and smoke.sh --demo.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || join(HERE, '..', 'build', 'demo-lib');

/* ---- seeded random ---- */
const mulberry = (a) => () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const idRng = mulberry(0x4D4F5659);
const hex = (n, r) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
const uuid = () => `${hex(8, idRng)}-${hex(4, idRng)}-4${hex(3, idRng)}-${'89ab'[Math.floor(idRng() * 4)]}${hex(3, idRng)}-${hex(12, idRng)}`;

/* ---- music helpers (PPQN 96, 24 ticks per 16th step) ---- */
const TPS = 24;
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const PC = { C: 0, 'C#': 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const KEYNAME = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const fold = (p, lo) => { while (p < lo) p += 12; while (p >= lo + 12) p -= 12; return p; };
const clampv = (v) => Math.max(1, Math.min(127, Math.round(v)));

const K = 36, SN = 38, CLAP = 39, RIM = 37, CH = 42, OH = 46, SHK = 70, CRASH = 49, TOM = 43, CONGA = 63;

function ctx(spec, seed) {
    const r = mulberry(seed);
    const scale = spec.major ? MAJOR : MINOR;
    const deg = (k) => scale[((k % 7) + 7) % 7] + 12 * Math.floor(k / 7);
    return { r, spec, scale, deg, pc: PC[spec.key] };
}
/* chord tones (semitones above the tonic) of degree d; 7th adds a 4th tone */
const chordTones = (c, d, seventh) => (seventh ? [0, 2, 4, 6] : [0, 2, 4]).map((o) => c.deg(d + o));

class Clip {
    constructor(len) { this.len = len; this.notes = []; }
    add(step, pitch, vel, lenSteps, jitter = 0, r = null) {
        const j = jitter && r ? Math.floor((r() - 0.5) * 2 * jitter) : 0;
        const tick = Math.max(0, step * TPS + j);
        this.notes.push({ tick, gate: Math.max(1, Math.round(lenSteps * TPS) - 2), pitch: Math.max(0, Math.min(127, pitch)), vel: clampv(vel), step });
        return this;
    }
}

/* ---- per-track clip builders. v = intensity 0 sparse / 1 normal / 2 full ---- */
const DRUMS = {
    four:   { kick: [0, 4, 8, 12], clap: [4, 12], ghost: [] },
    disco:  { kick: [0, 4, 8, 12], clap: [4, 12], ghost: [7, 15] },
    techno: { kick: [0, 4, 8, 12], clap: [4, 12], ghost: [] },
    breaks: { kick: [0, 3, 10], clap: [4, 12], ghost: [7, 15, 9] },
    ballad: { kick: [0, 10], clap: [8], ghost: [] },
    afro:   { kick: [0, 4, 8, 12], clap: [], ghost: [] },
};
function drums(c, v) {
    const p = DRUMS[c.spec.drums], r = c.r;
    const bars = v === 2 ? 2 : 1, cl = new Clip(16 * bars);
    for (let b = 0; b < bars; b++) {
        const o = b * 16;
        for (const s of p.kick) cl.add(o + s, K, s % 4 ? 96 : 118, 1, 1, r);
        if (v >= 1) for (const s of p.clap) cl.add(o + s, c.spec.drums === 'ballad' ? RIM : c.spec.drums === 'breaks' ? SN : CLAP, 108, 1, 1, r);
        if (c.spec.drums === 'afro' && v >= 1) for (const s of [3, 6, 10, 13]) cl.add(o + s, RIM, 70 + r() * 20, 1, 1, r);
        if (v === 2) for (const s of p.ghost) cl.add(o + s, SN, 40 + r() * 15, 1, 1, r);
    }
    if (v === 2) for (const s of [28, 29, 30, 31]) cl.add(s, c.spec.drums === 'breaks' ? SN : CLAP, 70 + (s - 28) * 12, 1, 1, r); // fill in bar 2
    return cl;
}
function hats(c, v) {
    const r = c.r, cl = new Clip(16), d = c.spec.drums;
    if (d === 'breaks') { for (let s = 0; s < 16; s += 2) cl.add(s, CH, s % 4 ? 70 : 95, 1, 1, r); if (v) cl.add(14, OH, 85, 2, 0); return cl; }
    if (d === 'ballad') { for (let s = 0; s < 16; s += 4) cl.add(s + 2, SHK, 50 + r() * 10, 1, 1, r); return cl; }
    for (const s of [2, 6, 10, 14]) cl.add(s, v === 0 ? CH : OH, v === 0 ? 70 : 92, 2, 1, r);
    if (v >= 1) for (const s of [0, 4, 8, 12]) cl.add(s, CH, 60, 1, 1, r);
    if (v === 2) for (const s of [1, 3, 5, 7, 9, 11, 13, 15]) cl.add(s, CH, 38 + r() * 14, 1, 2, r);
    if (d === 'afro') for (const s of [3, 7, 11, 15]) cl.add(s, CONGA, 60 + r() * 25, 1, 1, r);
    return cl;
}
const BASS = {
    offbeat: [[2, 0, 2], [6, 0, 2], [10, 0, 2], [14, 12, 2]],
    sync:    [[0, 0, 2], [3, 0, 1], [6, 7, 2], [8, 0, 2], [11, 12, 1], [14, 10, 2]],
    disco:   [0, 2, 4, 6, 8, 10, 12, 14].map((s, i) => [s, i % 2 ? 12 : 0, 1]),
    roll:    [[2, 0, 1], [3, 0, 1], [6, 0, 1], [7, 12, 1], [10, 0, 1], [11, 0, 1], [14, 0, 1], [15, 12, 1]],
    breaks:  [[0, 0, 3], [3, 0, 1], [6, 0, 1], [10, 7, 2], [12, 0, 2], [14, 10, 1]],
    ballad:  [[0, 0, 8], [8, 7, 8]],
    deep:    [[0, 0, 3], [6, 0, 2], [10, 0, 2], [13, 7, 2]],
    afro:    [[0, 0, 2], [3, 0, 1], [7, 7, 1], [10, 0, 2], [12, 12, 1]],
};
function bass(c, v) {
    const r = c.r, pat = BASS[c.spec.bass], prog = c.spec.prog;
    const bars = v === 0 ? 1 : 4, cl = new Clip(16 * bars);
    for (let b = 0; b < bars; b++) {
        const root = fold(36 + c.pc + c.deg(prog[b % prog.length]), 33);
        const use = v === 0 ? pat.slice(0, Math.max(2, pat.length >> 1)) : pat;
        for (const [s, i, l] of use) cl.add(b * 16 + s, root + i, 100 + (s % 4 ? -10 : 8) + (v === 2 ? 6 : 0), l, 1, r);
        if (v === 2 && b % 2 === 1) cl.add(b * 16 + 15, root + 12, 90, 1, 0); // pickup into next bar
    }
    return cl;
}
function chords(c, v) {
    const r = c.r, prog = c.spec.prog, rh = c.spec.chordRhythm, cl = new Clip(64);
    for (let b = 0; b < 4; b++) {
        const tones = chordTones(c, prog[b % prog.length], c.spec.sevenths).map((t) => fold(48 + c.pc + t, 52));
        if (rh === 'arp8') {        // ballad piano: broken chord in 8ths
            for (let i = 0; i < 8; i++) cl.add(b * 16 + i * 2, tones[[0, 2, 1, 2, 3 % tones.length, 2, 1, 2][i]] + (i === 0 ? -12 : 0), (i % 4 ? 62 : 80) + r() * 8, i === 0 ? 4 : 2, 2, r);
            continue;
        }
        const steps = v === 0 ? [0] : rh === 'stab' ? [0, 3, 6, 10, 14] : rh === 'offbeat' ? [2, 6, 10, 14] : [0, 8];
        for (const s of steps) for (const t of tones) cl.add(b * 16 + s, t, (v === 2 ? 96 : 82) + (s % 4 ? -8 : 0) + r() * 6, v === 0 ? 14 : rh === 'whole' ? 7 : 1.5, 1, r);
    }
    return cl;
}
function pad(c, v) {
    const r = c.r, prog = c.spec.prog, cl = new Clip(64);
    for (let b = 0; b < 4; b++) {
        const tones = chordTones(c, prog[b % prog.length], true).map((t) => fold(60 + c.pc + t, 55));
        for (const t of tones.slice(0, v === 2 ? 4 : 3)) cl.add(b * 16, t, 58 + v * 8 + r() * 6, 15.5, 0);
    }
    return cl;
}
function lead(c, v) {
    const r = c.r, sc = c.scale, cl = new Clip(32);
    const pent = [0, 1, 2, 4, 5].map((k) => sc[k]);               // pentatonic-ish degrees
    const slots = v === 0 ? [0, 6, 12] : v === 1 ? [0, 3, 6, 8, 11, 14] : [0, 2, 3, 6, 8, 10, 11, 14];
    let prev = 0;
    for (let bar = 0; bar < 2; bar++) for (const s of slots) {
        if (bar === 1 && s > 8 && r() < 0.4) continue;
        prev = Math.max(0, Math.min(4, prev + Math.floor(r() * 3) - 1));
        const root = bar === 1 && s === slots[slots.length - 1] ? 0 : pent[prev];
        cl.add(bar * 16 + s, fold(72 + c.pc + root, 69), 84 + r() * 18, [1, 2, 3][Math.floor(r() * 3)], 2, r);
    }
    return cl;
}
function arp(c, v) {
    const r = c.r, prog = c.spec.prog, cl = new Clip(64), up = [0, 1, 2, 1], stp = v === 2 ? 1 : 2;
    for (let b = 0; b < 4; b++) {
        const tones = chordTones(c, prog[b % prog.length], false).map((t) => fold(60 + c.pc + t, 60));
        for (let i = 0; i < 16 / stp; i++) {
            const k = up[i % 4], p = tones[k % 3] + (i % 8 === 7 ? 12 : 0);
            cl.add(b * 16 + i * stp, p, 70 + (i % 4 === 0 ? 20 : 0) + r() * 10, stp, 1, r);
        }
    }
    return cl;
}
function fx(c, kind) {
    const r = c.r, cl = new Clip(64);
    if (kind === 'riser') for (let i = 0; i < 24; i++) cl.add(40 + i, 60 + c.pc, 30 + i * 4, 1, 0);
    else if (kind === 'impact') { cl.add(0, 36 + c.pc, 124, 8, 0); cl.add(0, CRASH, 110, 12, 0); }
    else { for (let i = 0; i < 16; i++) cl.add(i * 4, 72 + c.pc + (i % 4) * 2, 40 + r() * 30, 3, 1, r); }
    return cl;
}
/* v/x/k/s = extra tracks 9-12 (vox lead, perc, pluck arp, stab chords) so the demo uses more than 8 of the 16 tracks */
const BUILD = { d: drums, h: hats, b: bass, c: chords, p: pad, l: lead, a: arp, v: lead, x: hats, k: arp, s: chords };
const TRACK = { d: 0, h: 1, b: 2, c: 3, p: 4, l: 5, a: 6, f: 7, v: 8, x: 9, k: 10, s: 11 };
const TRACK_NAMES = ['KICK/DRUMS', 'HATS/PERC', 'BASS', 'CHORDS', 'PAD', 'LEAD', 'ARP', 'FX', 'VOX', 'PERC', 'PLUCK', 'STAB'];
/* chains.json module per track: drum rack for 0,1,7,9; synths for the rest */
const MODS = ['8w8', '8w8', 'obxd', 'minijv', 'minijv', 'obxd', 'surge', '8w8', 'minijv', '8w8', 'surge', 'obxd'];

/* ---- scene plans: 8 slots, each {track letter: variant} or null (empty column) ---- */
const PLAN_FULL = [
    { d: 0, h: 0, p: 1 },                                   // 0 intro
    { d: 1, h: 1, b: 1, p: 1, f: 'riser' },                 // 1 build
    { d: 1, h: 1, b: 1, c: 1, a: 1 },                       // 2 groove
    { d: 2, h: 2, b: 2, c: 2, l: 1, a: 1, f: 'impact', v: 1, x: 1 },    // 3 drop
    { c: 0, p: 2, a: 1, l: 2, f: 'sweep' },                 // 4 breakdown
    { d: 2, h: 1, b: 2, c: 1, l: 1, a: 2, k: 1, s: 1 },                 // 5 groove B
    { d: 2, h: 2, b: 2, c: 2, p: 1, l: 2, a: 2, f: 'impact', v: 2, x: 2, k: 1 }, // 6 peak
    { d: 0, h: 1, p: 2 },                                   // 7 outro
];
const PLAN_BALLAD = [
    { c: 0, p: 1 },
    { c: 0, d: 0, b: 1, p: 1 },
    { c: 0, d: 1, b: 1, h: 0, p: 1 },
    { c: 0, d: 1, b: 2, h: 0, l: 1, p: 2 },
    { c: 0, p: 2, l: 2 },
    { c: 0, d: 1, b: 2, l: 1, p: 1 },
    null, null,
];
const without = (plan, idx) => plan.map((s, i) => (idx.includes(i) ? null : s));
const only = (plan, n) => plan.map((s, i) => (i < n ? s : null));

/* ---- the Sets ---- */
const SETS = [
    { name: 'Intro Noche',      bpm: 100, swing: 54, key: 'D',  major: false, drums: 'ballad', bass: 'deep',    prog: [0, 5, 3, 4], chordRhythm: 'whole',   sevenths: true,  plan: only(PLAN_FULL, 5), songs: ['intro'] },
    { name: 'French Touch 124', bpm: 124, swing: 58, key: 'A',  major: false, drums: 'four',   bass: 'sync',    prog: [0, 5, 2, 6], chordRhythm: 'stab',    sevenths: true,  plan: PLAN_FULL, songs: ['full', 'radio', 'dub'] },
    { name: 'French Touch 124 B', bpm: 126, parent: 1, bpmSeed: 1, dropScenes: [7], songs: ['radio', 'full'] },
    { name: 'French Touch 124 B live', bpm: 126, parent: 2, bpmSeed: 2, dropScenes: [0, 4], songs: ['radio'] },
    { name: 'Deep House 122',   bpm: 122, swing: 56, key: 'F',  major: false, drums: 'four',   bass: 'deep',    prog: [0, 3, 5, 4], chordRhythm: 'offbeat', sevenths: true,  plan: PLAN_FULL, songs: ['full', 'radio'] },
    { name: 'Deep House 122 dub', bpm: 122, parent: 4, bpmSeed: 3, dropScenes: [6], songs: ['dub'] },
    { name: 'Disco Edit 118',   bpm: 118, swing: 60, key: 'F',  major: true,  drums: 'disco',  bass: 'disco',   prog: [1, 4, 0, 0], chordRhythm: 'stab',    sevenths: true,  plan: without(PLAN_FULL, [1]), songs: ['full', 'radio'] },
    { name: 'Techno Peak 132',  bpm: 132, swing: 50, key: 'C',  major: false, drums: 'techno', bass: 'roll',    prog: [0, 0, 0, 5], chordRhythm: 'offbeat', sevenths: false, plan: PLAN_FULL, songs: ['full', 'dub', 'radio'] },
    { name: 'Techno Peak 132 b2b', bpm: 134, parent: 7, bpmSeed: 4, dropScenes: [4], songs: ['radio'] },
    { name: 'Breakbeat 140',    bpm: 140, swing: 52, key: 'E',  major: false, drums: 'breaks', bass: 'breaks',  prog: [0, 6, 5, 4], chordRhythm: 'stab',    sevenths: false, plan: without(PLAN_FULL, [7]), songs: ['full', 'radio'] },
    { name: 'Ballad Piano 78',  bpm: 78,  swing: 55, key: 'Eb', major: true,  drums: 'ballad', bass: 'ballad',  prog: [0, 4, 5, 3], chordRhythm: 'arp8',    sevenths: false, plan: PLAN_BALLAD, songs: ['full'] },
    { name: 'Afro House 120',   bpm: 120, swing: 57, key: 'D',  major: false, drums: 'afro',   bass: 'afro',    prog: [0, 6, 5, 6], chordRhythm: 'offbeat', sevenths: false, plan: without(PLAN_FULL, [4]), songs: ['full', 'radio'] },
    { name: 'Funk Warm-up 108', bpm: 108, swing: 62, key: 'E',  major: false, drums: 'disco',  bass: 'sync',    prog: [0, 3, 0, 4], chordRhythm: 'stab',    sevenths: true,  plan: only(PLAN_FULL, 6), songs: ['radio'] },
    { name: 'Outro Sunrise',    bpm: 96,  swing: 52, key: 'C',  major: true,  drums: 'ballad', bass: 'ballad',  prog: [0, 5, 3, 4], chordRhythm: 'whole',   sevenths: true,  plan: [{ c: 0, p: 1 }, { c: 0, p: 2, a: 1 }, { c: 0, d: 0, h: 0, b: 1, p: 2, a: 1, l: 1 }, { c: 0, d: 1, h: 0, b: 2, p: 2, a: 1, l: 2, f: 'sweep' }, { p: 2, l: 2 }, null, null, null], songs: ['full'] },
    { name: 'Nuevo Set',        bpm: 120, empty: true },
];

/* ---- build ---- */
const L = (n) => n;
function buildSet(idx, spec, parents) {
    const base = spec.parent !== undefined ? { ...parents[spec.parent], ...spec } : spec;
    if (spec.parent !== undefined) {
        base.plan = without(parents[spec.parent].plan, spec.dropScenes || []);
        base.name = spec.name;
    }
    const seed = 1000 + idx * 7919 + (spec.bpmSeed || 0) * 131;
    const c = ctx(base, seed);
    const clips = [];                                         // {t, s, clip}
    if (!base.empty) base.plan.forEach((scene, slot) => {
        if (!scene) return;
        for (const k of Object.keys(scene)) {
            const v = scene[k];
            const cl = k === 'f' ? fx(c, v) : BUILD[k](c, v);
            clips.push({ t: TRACK[k], s: slot, clip: cl });
        }
    });
    clips.sort((a, b) => a.t - b.t || a.s - b.s);
    const L2 = [`movy1`, `gen ${40 + idx * 13}`, `bpm ${Math.round(base.bpm * 100)}`, `swing ${base.swing ?? 50}`];
    let nCl = 0;
    for (let t = 0; t < 16; t++) {
        const mine = clips.filter((x) => x.t === t);
        L2.push(`tk ${t} ${mine.length ? mine[0].s : 0} ${t === 7 && idx === 3 ? 1 : 0}`);
        for (const { s, clip } of mine) {
            nCl++;
            const notes = clip.notes.sort((a, b) => a.tick - b.tick).map((n) => `${n.tick}:${n.gate}:${n.pitch}:${n.vel}:${n.step}`).join(';');
            L2.push(`cl ${t} ${s} ${clip.len} 0 ${notes}`);
            L2.push(`cp ${t} ${s} 1 1 0 0`);
        }
    }
    L2.push(`end ${40 + idx * 13} ${nCl * 100} ${Math.floor(c.r() * 4e9)}`);
    return { spec: base, seq: L2.join('\n') + '\n', nCl, present: new Set(clips.map((x) => x.s)), tracks: new Set(clips.map((x) => x.t)) };
}

const SECTION = { intro: 0, build: 1, groove: 2, drop: 3, brk: 4, groove2: 5, peak: 6, outro: 7 };
const SONGS = {
    full:  { name: 'FULL', steps: [['intro', 4], ['build', 4], ['groove', 8], ['drop', 16], ['brk', 8], ['build', 2], ['drop', 16], ['groove2', 8], ['peak', 16], ['outro', 8]], end: 'stop' },
    radio: { name: 'RADIO EDIT', steps: [['groove', 8], ['drop', 16], ['groove2', 8], ['drop', 16], ['peak', 8], ['outro', 4]], end: 'next' },
    dub:   { name: 'DUB', steps: [['intro', 8], ['groove', 16], ['brk', 8], ['groove', 8], ['groove2', 16], ['brk', 4], ['groove2', 8]], end: 'transition' },
    intro: { name: 'INTRO', steps: [['intro', 8], ['build', 4], ['groove', 8], ['intro', 4], ['groove', 16]], end: 'next' },
};
const CC_MACROS = [[1, 74, 90], [1, 71, 30], [0, 1, 0], [2, 91, 40], [2, 93, 25], [1, 73, 20], [-1], [-1]];

function brainFor(sp, present, setIdx) {
    const has = (s) => present.has(s);
    const first = [...present].sort((a, b) => a - b)[0] ?? 0;
    const songs = [];
    sp.songs.forEach((key, si) => {
        const tpl = SONGS[key];
        const order = [], stepBars = [];
        for (const [sec, bars] of tpl.steps) {
            let s = SECTION[sec];
            if (!has(s)) s = sec === 'brk' ? -1 : sec === 'outro' ? [...present].pop() : sec === 'peak' ? [...present].filter((x) => x <= 6).pop() : [...present].sort((a, b) => a - b)[Math.min(1, present.size - 1)];
            if (s === undefined || s < 0) continue;
            order.push(s); stepBars.push(bars);
        }
        if (!order.length) order.push(first), stepBars.push(8);
        const bpm = sp.bpm + (key === 'radio' ? 2 : key === 'dub' ? -2 : 0);
        const cues = [[], [], [], [], [], [], [], []];
        const add = (sc, cue) => { if (has(sc)) cues[sc].push(cue); };
        add(order[0], { t: 'pc', dev: 0, a: (setIdx * 3 + si * 5) % 64, b: 0, c: -1 });
        add(3, { t: 'cc', dev: 1, a: 74, b: 110, c: -1 });
        add(3, { t: 'mute', dev: 7, a: 0, b: 0, c: -1 });
        add(4, { t: 'cc', dev: 1, a: 74, b: 40, c: -1 });
        add(4, { t: 'mute', dev: 0, a: 0, b: 1, c: -1 });
        add(6, { t: 'cc', dev: 2, a: 91, b: 70, c: -1 });
        add(6, { t: 'pc', dev: 3, a: 12 + si, b: 0, c: 1 });
        add(Math.max(...present), { t: 'tempo', dev: 0, a: Math.max(20, bpm - 4), b: 8, c: -1 });
        const trans = tpl.end === 'transition';
        songs.push({
            name: tpl.name, order, bars: 4, stepBars, end: tpl.end, transitionBars: trans ? 8 : 4,
            bridge: trans && has(4) ? 4 : -1, bpm, key: sp.key + (sp.major ? '' : 'm'), cues,
            fill: has(3) ? 3 : -1,
            macros: CC_MACROS.map(([dev, cc, val]) => (cc === undefined ? { dev: 0, cc: -1, val: 0 } : { dev, cc, val })),
        });
    });
    /* v2: scene names (<=8, uppercase) and colour live INSIDE `brain`; some Sets leave scenes unnamed on purpose */
    const NAMES = ['INTRO', 'BUILD', 'GROOVE', 'DROP', 'BREAK', 'GROOVE B', 'PEAK', 'OUTRO'];
    const out = { v: 1, intro: first, songs };
    if (setIdx % 5 !== 4) out.sceneNames = NAMES.map((n, k) => (has(k) && (setIdx % 3 !== 2 || k !== 1) ? n : ''));
    if (setIdx % 4 !== 3) out.color = (setIdx * 5 + 3) % 16;
    return out;
}

/* ---- write everything ---- */
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'Sets'), { recursive: true });
/* chains.json = schwung bulk format (<count>\n then <len>\n<bytes> items), 6 fields per record:
 * slot, chain component, module, state json, mix, lfo (src/track/chains-file.ts) */
const bulk = (items) => items.length + '\n' + items.map((x) => Buffer.byteLength(x) + '\n' + x).join('');
const chainsFor = (tracks, idx) => bulk([...tracks].sort((a, b) => a - b).flatMap((t) =>
    [String(t), 'synth', MODS[t] ?? 'minijv', JSON.stringify(MODS[t] === 'obxd' ? { preset: (idx * 3 + t * 5) % 12, bank_index: 0, bank_name: (idx + t) % 4 ? 'Factory' : 'User' } : MODS[t] === '8w8' ? { v: 4, pots: [] } : { mode: 0, preset: (idx * 3 + t * 5) % 12, octave_transpose: 0 }), '1.0000,0.0000,0,0.0000,0.00000', '']));
const ids = SETS.map(() => uuid());
const built = [];
const libSets = [];
let created = 1790000000000;
SETS.forEach((sp, i) => {
    const b = buildSet(i, sp, built.map((x) => x.spec));
    built.push(b);
    created += 86400000 * (3 + (i % 4)) + i * 1234567;
    const entry = { id: ids[i], name: b.spec.name, created, clips: b.nCl };
    if (sp.parent !== undefined) entry.parent = ids[sp.parent];
    libSets.push(entry);
    const dir = join(OUT, 'Sets', ids[i]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'seq-state.json'), b.seq);
    writeFileSync(join(dir, 'chains.json'), chainsFor(b.tracks, i));
    writeFileSync(join(dir, 'versions.json'), JSON.stringify({ next: 2, v: [{ n: 1, gen: 40 + i * 13, ms: created + 600000, why: 'auto', clips: b.nCl, ui: !sp.empty, ch: true }] }));
    if (!sp.empty) {
        const brain = brainFor(b.spec, b.present, i);
        writeFileSync(join(dir, 'ui-state.json'), JSON.stringify({
            root: 48 + PC[b.spec.key], rootPc: PC[b.spec.key], scale: b.spec.major ? 0 : 1, mode: 0, layout: 0,
            oct: [3, 4, 2, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
            mutes: { solo: Array(16).fill(0), base: null }, defaultQuant: 0, brain,
        }));
    }
});
const lib = { v: 1, current: ids[1], imported: ids.slice(), migrated: 1793000000000, sets: libSets };
writeFileSync(join(OUT, 'library.json'), JSON.stringify(lib));

const byName = (n) => ids[SETS.findIndex((s) => s.name === n)];
const sl = (id, name, names) => ({ id, name, songs: names.map((n) => ({ uuid: byName(n), name: n.slice(0, 48) })) });
const setlists = {
    v: 1, active: 'sl1', lists: [
        sl('sl1', 'Sala Apolo', ['Intro Noche', 'French Touch 124', 'Deep House 122', 'Afro House 120', 'Disco Edit 118', 'Breakbeat 140', 'Techno Peak 132', 'Techno Peak 132 b2b', 'Ballad Piano 78', 'Outro Sunrise']),
        sl('sl2', 'Boda Sabado', ['Intro Noche', 'Disco Edit 118', 'Funk Warm-up 108', 'French Touch 124 B', 'Ballad Piano 78', 'Afro House 120', 'Deep House 122 dub', 'Outro Sunrise']),
        sl('sl3', 'Warm-up', ['Intro Noche', 'Funk Warm-up 108', 'Deep House 122', 'Afro House 120', 'Disco Edit 118']),
        sl('sl4', 'Festival', ['Deep House 122', 'French Touch 124', 'French Touch 124 B live', 'Breakbeat 140', 'Techno Peak 132', 'Techno Peak 132 b2b', 'Afro House 120', 'Techno Peak 132', 'Outro Sunrise']),
    ],
};
/* v2: per-liveset overrides (`over`, on the Set's FIRST Brain song) and the top-level ARCHIVED liveset */
const entry = (l, name) => l.songs.find((x) => x.name === name);
Object.assign(entry(setlists.lists[0], 'French Touch 124'), { over: { bpm: 126, key: 'Am', end: 'next' } });
Object.assign(entry(setlists.lists[0], 'Deep House 122'), { over: { steps: { order: [2, 3, 5, 3, 7], stepBars: [8, 16, 8, 16, 4] } } });
Object.assign(entry(setlists.lists[1], 'Disco Edit 118'), { over: { bpm: 120 } });
setlists.archived = { songs: [
    { uuid: byName('Breakbeat 140'), name: 'Breakbeat 140', from: 'Warm-up' },
    { uuid: byName('Funk Warm-up 108'), name: 'Funk Warm-up 108', from: 'Festival', over: { bpm: 110 } },
] };
writeFileSync(join(OUT, 'setlists.json'), JSON.stringify(setlists));
const total = built.reduce((n, b) => n + b.nCl, 0);
console.log(`demo-lib: ${SETS.length} Sets, ${total} clips, ${setlists.lists.length} setlists -> ${OUT}`);
