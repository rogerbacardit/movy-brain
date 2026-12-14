/* Brain's panic: HOLD one pad for 5 seconds and everything goes quiet.
 *
 * Pad i=7 (bottom-right, column 7 reserved with HOLD / SKIP / FILL). Releasing
 * before PANIC_MS cancels. While held, the pad blinks faster and faster and the
 * Live screen counts down. Pure: the timing rules and the messages; live.ts
 * sends them and owns the clock (Date.now from the UI tick). */

export const PANIC_PAD = 7;
export const PANIC_MS = 5000;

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

/** True when the pad has been down since at least `PANIC_MS` ago (`downAt` 0 = up). */
export function panicDue(downAt: number, now: number): boolean {
    return downAt > 0 && now - downAt >= PANIC_MS;
}

/** The countdown number the screen shows: 0 = nothing yet (first second), then 4, 3, 2, 1. */
export function panicCount(downAt: number, now: number): number {
    if (downAt <= 0) return 0;
    const k = Math.floor((now - downAt) / 1000);
    return k < 1 ? 0 : k >= 5 ? 0 : 5 - k;
}

/** Blink state of the pad while held: a chirp from 2 Hz up to 10 Hz over PANIC_MS. True = lit. */
export function panicBlink(downAt: number, now: number): boolean {
    const t = Math.max(0, Math.min(PANIC_MS, now - downAt)) / 1000, T = PANIC_MS / 1000;
    const phase = 2 * t + (10 - 2) * t * t / (2 * T);   // cycles so far
    return Math.floor(phase * 2) % 2 === 0;
}
