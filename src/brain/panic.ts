/* Brain's panic: hold two pads together for 500 ms and everything goes quiet.
 *
 * Pads 15 and 16 (the right end of the second row) held together; nothing else
 * is mapped on them, so a stray press does nothing. Pure: the held-time rule
 * and the messages; live.ts sends them. */

export const PANIC_PADS: readonly [number, number] = [14, 15];
export const PANIC_MS = 500;

/** USB-MIDI packets (cable 0): All Notes Off (CC 123) and All Sound Off (CC 120)
 *  on every channel, then the realtime Stop. (Realtime messages carry no
 *  channel: the one Stop reaches every device on the bus.) */
export function panicMsgs(): number[][] {
    const out: number[][] = [];
    for (let ch = 0; ch < 16; ch++) {
        out.push([0x0B, 0xB0 | ch, 123, 0]);
        out.push([0x0B, 0xB0 | ch, 120, 0]);
    }
    out.push([0x0F, 0xFC, 0, 0]);
    return out;
}

/** True when both panic pads have been down since at least `PANIC_MS` ago.
 *  `down` = press time (ms) per pad index, absent = up. */
export function panicDue(down: Map<number, number>, now: number): boolean {
    const a = down.get(PANIC_PADS[0]), b = down.get(PANIC_PADS[1]);
    return a !== undefined && b !== undefined && now - Math.max(a, b) >= PANIC_MS;
}
