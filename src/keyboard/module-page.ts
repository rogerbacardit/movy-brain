/* A module's knob page (keyboard/module-feedback.ts `knob_page_param`): the
 * eight knobs drawn as a Schwung parameter page, for a module whose knobs are
 * captured and so never reach Schwung's own page. Pure parsing, no globals.
 *
 *   "<left>|<right>|<focus>|<e1>|...|<e8>"        "" = no page (show the display)
 *   entry: "LABEL;d;<0..1>;<text>"   a dial: position on its range + value text
 *          "LABEL;b;<text>"          a boxed word (a named option)
 *   focus: 0..8, the knob last turned; its value text replaces the label.
 *
 * Header text must not hold '|' or ';'. Parsed only when the raw string changes. */

export const PAGE_CELLS = 8;

export interface PageEntry {
    label: string;
    dial: boolean;
    pos: number;       // 0..1 (dial only)
    text: string;      // dial: value text, box: the word
}

export interface PageState {
    raw: string;
    left: string;
    right: string;
    focus: number;     // 0 = none, else 1..8
    cells: PageEntry[];
}

export function parsePage(raw: string | null | undefined, prev?: PageState | null): PageState | null {
    if (!raw) return null;
    if (prev && prev.raw === raw) return prev;
    const f = raw.split('|');
    if (f.length < 3 + PAGE_CELLS) return null;
    const cells: PageEntry[] = [];
    for (let i = 0; i < PAGE_CELLS; i++) {
        const p = f[3 + i].split(';');
        if (p.length < 3) return null;
        if (p[1] === 'd') {
            const pos = parseFloat(p[2]);
            cells.push({ label: p[0], dial: true, pos: pos >= 0 ? Math.min(1, pos) : 0, text: p[3] ?? '' });
        } else cells.push({ label: p[0], dial: false, pos: 0, text: p[2] });
    }
    const focus = parseInt(f[2], 10);
    return { raw, left: f[0], right: f[1], focus: focus >= 1 && focus <= PAGE_CELLS ? focus : 0, cells };
}
