/* Brain's devices — what Movy talks to on the outside, as plain data.
 *
 * Global (a machine setting, like prefs.json): devices.json sits next to
 * prefs.json, outside any Set, because the synths on the desk do not change
 * with the song. Hand-edited for now (no on-device editor):
 *
 *   { "v": 1, "devices": [
 *       { "name": "PRO-800", "channel": 4, "clock_out": true,
 *         "lead_ms": 0, "accepts_pc": true } ] }
 *
 * `lead_ms`: how early (ms) a cue is sent so the device has changed by the bar
 * line — its own latency. `clock_out`: the device wants MIDI Clock + Start/Stop.
 * Channels may be shared by several devices; `sharedChannels` only reports it.
 *
 * Pure: parse and serialise only. The read happens in live.ts. */

export const DEVICES_PATH = '/data/UserData/schwung/modules/tools/movy/devices.json';
export const MAX_LEAD_MS = 500;

export interface Device {
    name: string;
    channel: number;      // 1-16
    clockOut: boolean;
    leadMs: number;       // 0-MAX_LEAD_MS
    acceptsPc: boolean;
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : dflt;

/** Tolerant reader: anything unusable = no devices. */
export function devicesParse(raw: string | null | undefined): Device[] {
    if (!raw) return [];
    let o: any;
    try { o = JSON.parse(raw); } catch { return []; }
    if (!o || typeof o !== 'object' || !Array.isArray(o.devices)) return [];
    const out: Device[] = [];
    for (const d of o.devices) {
        if (out.length >= 16 || !d || typeof d !== 'object') continue;
        out.push({
            name: typeof d.name === 'string' && d.name ? d.name.slice(0, 12) : 'DEV ' + (out.length + 1),
            channel: clampInt(d.channel, 1, 16, 1),
            clockOut: d.clock_out === true,
            leadMs: clampInt(d.lead_ms, 0, MAX_LEAD_MS, 0),
            acceptsPc: d.accepts_pc !== false,
        });
    }
    return out;
}

export function devicesSerialize(list: Device[]): string {
    return JSON.stringify({ v: 1, devices: list.map((d) => ({
        name: d.name, channel: d.channel, clock_out: d.clockOut, lead_ms: d.leadMs, accepts_pc: d.acceptsPc })) });
}

/** MIDI Clock goes out when any device wants it. With no devices.json at all
 *  Brain keeps its first behaviour: clock on. (The USB-A port is one bus, so
 *  this gates the whole stream, not one device.) */
export function clockWanted(list: Device[]): boolean {
    return list.length === 0 || list.some((d) => d.clockOut);
}

/** Channels used by more than one device — an optional warning, never a block. */
export function sharedChannels(list: Device[]): number[] {
    const n = new Map<number, number>();
    for (const d of list) n.set(d.channel, (n.get(d.channel) ?? 0) + 1);
    return [...n].filter(([, c]) => c > 1).map(([ch]) => ch).sort((a, b) => a - b);
}

/** Device slot `i`, or — when the slot is not in devices.json — a bare
 *  channel-(i+1) device, so a cue still reaches something. */
export function deviceAt(list: Device[], i: number): Device {
    return list[i] ?? { name: 'CH ' + (i + 1), channel: Math.min(16, i + 1), clockOut: false, leadMs: 0, acceptsPc: true };
}
