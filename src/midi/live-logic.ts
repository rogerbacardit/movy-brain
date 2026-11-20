/* Blackstar Live Logic footswitch (CUSTOM mode) on the USB-A hub, as measured:
 *   switch 1-4: Note On ch1 note 1..4 (press) / Note Off (release)
 *   switch 5-6: Program Change ch1 value 1..2 (press only)
 *   after each event a Blackstar SysEx, delivered in 3-byte chunks that none of
 *   the tests below can match (the first byte of a chunk is 0xF0, 0x74, 0x4D,
 *   0x00 — never 0x80/0x90/0xC0 — so they fall through untouched).
 * PATCH mode (PC on ch6) is deliberately not recognised.
 *
 * Pure: it only names the event. Delivery is keyboard/module-input.ts. */

export interface PedalEvent {
    /** Switch 1..6. */
    n: number;
    down: boolean;
}

/** The switch event a raw cable-2 message is, or null for anything else. */
export function liveLogicEvent(data: number[]): PedalEvent | null {
    if (!data || data.length < 2) return null;
    const status = data[0];
    const d1 = data[1] & 0x7F;
    if (status === 0x90 || status === 0x80) {
        if (d1 < 1 || d1 > 4 || data.length < 3) return null;
        return { n: d1, down: status === 0x90 && (data[2] & 0x7F) > 0 };
    }
    if (status === 0xC0 && d1 >= 1 && d1 <= 2) return { n: 4 + d1, down: true };
    return null;
}

/** The value written to a module's pedal_param: "<n>:d" or "<n>:u". */
export function pedalValue(ev: PedalEvent): string {
    return ev.n + (ev.down ? ':d' : ':u');
}
