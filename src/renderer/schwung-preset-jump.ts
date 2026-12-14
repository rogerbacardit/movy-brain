/* schwung-preset-jump.ts — read and write a position on a preset door in ONE
 * step, for the random / favourite kit gestures of an external controller
 * (midi/ext-kits.ts). Stepping would write once per entry, and each write
 * loads a kit; a jump writes the index (and the bank) once.
 */

import type { PageParamSource } from './schwung-page-source.js';

export interface PresetPeek {
    bank: number | null;
    banks: number[];
    index: number;
    count: number;
    name: string | null;
}

export interface PresetJump {
    /** Where the list stands, from any page (land on the door, read, come
     *  back). Null when the module has no preset door. `banks` is empty with
     *  no bank selector. */
    peek(): PresetPeek | null;
    /** Write a position — and a bank first, when given. False when there is
     *  no door. */
    jump(index: number, bank?: number | null): boolean;
}

function bankIndices(raw: string | null): number[] {
    try {
        const v = raw ? JSON.parse(raw) : null;
        return Array.isArray(v) ? v.map((it: any, i: number) =>
            (it && typeof it.index === 'number' ? it.index : i)) : [];
    } catch { return []; }
}

export function createPresetJump(ctl: any, lib: any, port: PageParamSource,
                                 qualify: (k: string) => string,
                                 bankPage: (p: any) => any,
                                 seedDoor: (p: any) => void): PresetJump {
    /* Land on the door, seed it, run `fn`, go back — what stepAnywhere does. */
    const onDoor = <T>(fn: (p: any) => T): T | null => {
        const pages: any[] = ctl.pages || [];
        const door = pages.findIndex((p) => p && p.kind === lib.PAGE_PRESET
            && !(Array.isArray(p.keys) && p.keys[0]));
        if (door < 0) return null;
        const back = ctl.pageIndex;
        if (back !== door) ctl.goToPage(door, { remember: false });
        try { seedDoor(pages[door]); return fn(pages[door]); }
        finally { if (back !== door) ctl.goToPage(back, { remember: false }); }
    };

    return {
        peek(): PresetPeek | null {
            return onDoor((p) => {
                const q = bankPage(p);
                const banks = q ? bankIndices(port.getParam(qualify(q.itemsParam))) : [];
                const cur = q ? parseInt(port.getParam(qualify(q.selectParam)) ?? '', 10) : NaN;
                const st = ctl.state.preset[p.name];
                return { bank: isFinite(cur) ? cur : null, banks,
                    index: st.index, count: st.count,
                    name: p.nameParam ? port.getParam(qualify(p.nameParam)) : null };
            });
        },
        jump(index: number, bank?: number | null): boolean {
            return !!onDoor((p) => {
                const s = ctl.state;
                ctl.revalue();    /* a pending knob write belongs to the sound being left */
                if (bank != null) {
                    const q = bankPage(p);
                    if (q) port.setParam(qualify(q.selectParam), String(bank));
                }
                port.setParam(qualify(p.listParam), String(index));
                const st = s.preset[p.name];
                if (st) { st.index = index; st.name = null; }
                s.settleUntil[p.listParam] = s.tickCount + (lib.SETTLE_TICKS || 9);
                ctl.selectionChanged();
                return true;
            });
        },
    };
}
