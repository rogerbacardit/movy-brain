/* What a sound_generator can say back to movy: pad colours and a line of text.
 *
 * A module opts in by naming the params in its ui_hierarchy root (the same
 * place `focus_press_param` lives):
 *
 *   "pad_leds_param":    "pad_leds"      read-only string, 64 hex digits
 *   "status_text_param": "status_text"   read-only string, "<seq>:<text>"
 *   "display_param":     "display"       read-only string, "<seq>|<pos>|<peaks>|<header>"
 *   "delete_pad_param":  "delete_pad"    write-only: Delete + pad -> the rack pad index
 *   "step_buttons_param": "step"         write-only: step button press -> 0..15
 *   "step_leds_param":    "step_leds"    read-only string, 32 hex digits (16 bytes)
 *   "step_up_param":      "step_up"      write-only: step button RELEASE -> 0..15 (momentary gestures)
 *   "footer_param":       "footer"       read-only string: a persistent line drawn on the bottom bar of the module views
 *   "header_param":       "header"       read-only string: replaces the page label at the right end of the module views' header
 *   "plus_minus_param":   "octave_step"  write-only: the Move's + / - buttons -> "1" / "-1" (no step held)
 *   "screen_param":       "screen"       read-only string, "" or "<seq>|<2048 hex>": the module's own 128x64 1-bit picture
 *   "loop_knob_param":    "loop_knob"    write-only: Loop held + knob -> "N:delta[:1]"
 *   "knob_capture_param": "knob_capture" read-only "0"/"1": 1 = the module owns the knobs
 *   "knob_delta_param":   "knob_delta"   write-only: a captured knob turn -> "N:delta[:1]"
 *   "knob_page_param":    "knob_page"    read-only string, "" or "<left>|<right>|<focus>|<8 entries>" (keyboard/module-page.ts)
 *   "undo_param":         "undo_cmd"     write-only: Undo / Shift+Undo -> "undo" / "redo"
 *   "pedal_param":        "pedal"        write-only: Blackstar Live Logic switch -> "<1..6>:d|u"
 *   "track_mute_param":    "track_mute"    write-only: the track's mute (solo included) -> "1"/"0"
 *   "transport_param":    "transport"    write-only: Move's transport -> "play"/"stop"
 *
 * pad_leds: one byte (two hex digits) per RACK pad, pad 1 first — the same
 * numbering as the module's declared voices, so the module never needs to know
 * how movy lays a rack onto the 8x4 grid. Bits 0-6 are a Move LED palette
 * index; bit 7 (0x80) makes the pad blink between that colour and off.
 *
 * status_text: a sequence number and the text. movy shows the text as a toast
 * when the sequence number differs from the last one it saw. The first value
 * seen for a track is only remembered, never shown, so loading a Set or
 * switching to a track does not replay an old message.
 *
 * display: a waveform overview for the main screen. seq bumps when the peaks
 * change (movy parses them only then); pos is the playhead 0..127; peaks are
 * 128 values of two hex digits (0..255), empty when there is nothing to draw;
 * header is free text; an optional 5th field "|<ticks>" may follow it, so the
 * header must not hold '|'. The field is "<ticks>[/<phrase>]": ticks =
 * 2-hex-digit bytes, bin 0..127 with bit 7 set for a minor (beat) tick, clear
 * for a bar tick; phrase = 2-hex-digit bin indices (0..127) of the 4-bar ticks
 * (bars 1, 5, 9... counted from the clip start), which are NOT repeated in
 * <ticks>; no '/' part when there are none. Empty / absent = none.
 * seq bumps when the ticks change, like the peaks.
 * movy draws it in place of the knob page while no knob or the jog is being
 * used (see renderer/module-display.ts and DISPLAY_IDLE_MS).
 *
 * delete_pad: while Delete is held, a pad press on this track is NOT movy's
 * "erase this voice's steps"; movy writes the 0-based rack pad index (0..31,
 * same numbering as pad_leds) to this param and swallows the press.
 *
 * step_buttons_param: on a track whose module declares it, a press on one of
 * the 16 step buttons (no Shift, Mute not held, not Session view) is NOT a
 * sequencer step: movy writes the 0-based button index 0..15 and swallows the
 * press and its release. step_leds_param paints the 16 step LEDs the same way
 * pad_leds paints the pads (one palette byte each, bit 7 = blink). A module that
 * declares step_buttons_param also owns the Loop button on its track: Loop is a
 * pure modifier there (no Loop mode, no bar selector), see seq/loop-mode.ts.
 *
 * step_up_param: the release of a step press that went to step_buttons_param is written
 * here (the same 0..15 index), so a module can hold something for as long as the button
 * is down. Not declared = the release is swallowed silently, as before.
 *
 * screen_param (keyboard/module-screen.ts): polled with the display, only for the active
 * track and only when declared. "<seq>|<hex>" where hex is the whole 128x64 framebuffer,
 * 1 bit per pixel, row-major, 16 bytes a row, MSB = leftmost pixel (2048 hex digits);
 * "" = the module has nothing to draw. While it reads non-empty it OWNS the screen:
 * priority bitmap > knob page > waveform, no header, no idle timeout. movy parses it only
 * when seq changes and repaints only then (run-length rectangles, renderer/module-screen.ts),
 * so the module should bump seq per new frame and keep it steady otherwise (<= ~25 fps).
 * A malformed value (wrong length / digits) counts as "".
 *
 * loop_knob_param: while Move's Loop button is held on such a track, a turn of
 * knob N (1..8) is NOT the knob's parameter: movy writes "N:delta" (delta is the
 * signed relative turn; ":1" is appended while Shift is held, "fine") and
 * swallows the turn. The display view stays up instead of the knob page.
 *
 * knob_capture_param: while the module answers "1" for the ACTIVE track, every knob
 * turn (Move's knobs and the Twister's) is NOT the knob's hierarchy parameter: movy
 * writes "N:delta" to knob_delta_param (same form as loop_knob_param: N = knob 1..8,
 * signed relative turn, ":1" appended while Shift is held) and swallows the turn,
 * touch included; the display view stays up. The module decides what each knob
 * means (a "mode" button on its pads). Read on the same poll as the other keys, so
 * it takes effect within ~40 ms.
 *
 * knob_page_param: polled with the display (only when declared). While it reads
 * non-empty on the active track, the display view shows those 8 knobs as a
 * Schwung-style parameter page (renderer/module-page.ts) instead of the
 * waveform; empty = the waveform (MIX, or while the module zooms it). The module
 * decides when; movy parses only when the string changes.
 *
 * undo_param: on a track whose module declares it, Move's Undo button writes "undo"
 * (Shift+Undo: "redo") to the module instead of running movy's own undo; other
 * tracks keep movy's undo. The button's LED is lit while such a track is active.
 *
 * track_mute_param: movy's track mute (M + track button, and the silence a solo
 * puts on the other tracks) only gates SEQUENCED notes in the engine; it never
 * touches a module's audio. A module that declares this key is told instead:
 * "1" when its track is muted, "0" when not, written when the state changes and
 * once when the module appears on the track (a loaded Set starts consistent).
 * The module silences its own output (keyboard/module-host-sync.ts).
 *
 * transport_param: movy's transport reaches modules as MIDI 0xFA/0xFC only. A
 * module that declares this key is also written "play" / "stop" on every
 * start/stop of Move's transport (not at boot), for modules whose own state
 * should follow it.
 *
 * display pos field: "<pos>", "<pos>,<mark>" or "<pos>,<mark>,<end>"; mark and end
 * 0..127 are a start / end marker column, absent (or negative) for none. An older
 * movy reads only the pos.
 *
 * Cost: up to four get_param reads, only for the ACTIVE track, only every
 * POLL_EVERY ticks (~25 Hz at the device's ~196 ticks/s). A module that
 * declares nothing costs nothing.
 *
 * Pure: no platform globals, so the logic suite drives it directly. */

import { parsePage, type PageState } from './module-page.js';
import { parseScreen, type ScreenState } from './module-screen.js';

export const PAD_LED_COUNT = 32;
export const POLL_EVERY    = 8;
export const DISPLAY_BINS  = 128;
/* Blink half-period in ticks: ~0.5 s at ~196 ticks/s. */
export const BLINK_TICKS   = 98;

export interface FeedbackKeys {
    ledsKey: string | null;
    textKey: string | null;
    displayKey: string | null;
    deleteKey: string | null;
    stepKey: string | null;
    stepLedsKey: string | null;
    stepUpKey: string | null;
    bankKey: string | null;
    plusMinusKey: string | null;   // plus_minus_param: the +/- buttons go to the module (its own octave)
    footerKey: string | null;      // footer_param: a line of text for the footer toast
    headerKey: string | null;      // header_param: a label for the page header
    shiftPadKey: string | null;
    screenKey: string | null;
    loopKnobKey: string | null;
    captureKey: string | null;
    knobDeltaKey: string | null;
    undoKey: string | null;
    pedalKey: string | null;
    muteKey: string | null;
    transportKey: string | null;
    pageKey: string | null;
}

/** What the module said about the selected clip, as last read. */
export interface DisplayState {
    seq: number;
    pos: number;                 // 0..127
    mark: number;                // 0..127 start marker column, -1 = none
    end: number;                 // 0..127 end marker column, -1 = none
    peaks: Uint8Array | null;    // 128 entries, or null when empty
    ticks: Uint8Array | null;    // tick bytes (bin | 0x80 = beat tick), or null when none
    phrase: Uint8Array | null;   // bin indices of the 4-bar (phrase) ticks, or null when none
    header: string;
}

/** Idle time after the last knob/jog touch before the display view returns. */
export const DISPLAY_IDLE_MS = 1500;

function keyOf(v: unknown): string | null { return typeof v === 'string' && v ? v : null; }

/** The declared keys out of a ui_hierarchy root, or null when it declares none. */
export function feedbackKeysOf(hierarchy: any): FeedbackKeys | null {
    if (!hierarchy || typeof hierarchy !== 'object') return null;
    const k: FeedbackKeys = {
        ledsKey: keyOf(hierarchy.pad_leds_param),
        textKey: keyOf(hierarchy.status_text_param),
        displayKey: keyOf(hierarchy.display_param),
        deleteKey: keyOf(hierarchy.delete_pad_param),
        stepKey: keyOf(hierarchy.step_buttons_param),
        stepLedsKey: keyOf(hierarchy.step_leds_param),
        stepUpKey: keyOf(hierarchy.step_up_param),
        bankKey: keyOf(hierarchy.step_bank_param),
        plusMinusKey: keyOf(hierarchy.plus_minus_param),
        footerKey: keyOf(hierarchy.footer_param),
        headerKey: keyOf(hierarchy.header_param),
        shiftPadKey: keyOf(hierarchy.shift_pad_param),
        screenKey: keyOf(hierarchy.screen_param),
        loopKnobKey: keyOf(hierarchy.loop_knob_param),
        captureKey: keyOf(hierarchy.knob_capture_param),
        knobDeltaKey: keyOf(hierarchy.knob_delta_param),
        undoKey: keyOf(hierarchy.undo_param),
        pedalKey: keyOf(hierarchy.pedal_param),
        muteKey: keyOf(hierarchy.track_mute_param),
        transportKey: keyOf(hierarchy.transport_param),
        pageKey: keyOf(hierarchy.knob_page_param),
    };
    return k.ledsKey || k.textKey || k.displayKey || k.deleteKey
        || k.stepKey || k.stepLedsKey || k.loopKnobKey
        || k.captureKey || k.knobDeltaKey || k.undoKey || k.pedalKey || k.pageKey
        || k.muteKey || k.transportKey || k.stepUpKey || k.bankKey || k.plusMinusKey || k.footerKey || k.headerKey || k.shiftPadKey || k.screenKey ? k : null;
}

/** "<seq>|<pos>|<peaks>|<header>" -> state. `prev` lets an unchanged seq keep
 *  its already-parsed peaks (the hex is not parsed again). Null on garbage. */
export function parseDisplay(raw: string | null | undefined, prev?: DisplayState | null): DisplayState | null {
    if (!raw) return null;
    const i1 = raw.indexOf('|');
    const i2 = i1 < 0 ? -1 : raw.indexOf('|', i1 + 1);
    const i3 = i2 < 0 ? -1 : raw.indexOf('|', i2 + 1);
    if (i3 < 0) return null;
    const seq = parseInt(raw.slice(0, i1), 10);
    const posField = raw.slice(i1 + 1, i2);
    const pos = parseInt(posField, 10);
    if (!(seq >= 0) || !(pos >= 0)) return null;
    const ci = posField.indexOf(',');
    const ci2 = ci < 0 ? -1 : posField.indexOf(',', ci + 1);
    const markRaw = ci < 0 ? -1 : parseInt(posField.slice(ci + 1), 10);
    const mark = markRaw >= 0 ? Math.min(DISPLAY_BINS - 1, markRaw) : -1;
    const endRaw = ci2 < 0 ? -1 : parseInt(posField.slice(ci2 + 1), 10);
    const end = endRaw >= 0 ? Math.min(DISPLAY_BINS - 1, endRaw) : -1;
    const i4 = raw.indexOf('|', i3 + 1);
    const header = i4 < 0 ? raw.slice(i3 + 1) : raw.slice(i3 + 1, i4);
    let peaks: Uint8Array | null;
    let ticks: Uint8Array | null = null;
    let phrase: Uint8Array | null = null;
    if (prev && prev.seq === seq) { peaks = prev.peaks; ticks = prev.ticks; phrase = prev.phrase; }
    else {
        if (i4 >= 0) {
            const field = raw.slice(i4 + 1);
            const si = field.indexOf('/');
            const th = si < 0 ? field : field.slice(0, si);
            const n = Math.min(DISPLAY_BINS, th.length >> 1);
            const t = new Uint8Array(n);
            let c = 0;
            for (let i = 0; i < n; i++) {
                const v = parseInt(th.substr(i * 2, 2), 16);
                if (v >= 0) t[c++] = v;
            }
            if (c > 0) ticks = t.subarray(0, c);
            if (si >= 0) {
                const ph = field.slice(si + 1);
                const pn = Math.min(DISPLAY_BINS, ph.length >> 1);
                const pa = new Uint8Array(pn);
                let pc = 0;
                for (let i = 0; i < pn; i++) {
                    const v = parseInt(ph.substr(i * 2, 2), 16);
                    if (v >= 0) pa[pc++] = v;
                }
                if (pc > 0) phrase = pa.subarray(0, pc);
            }
        }
        const hex = raw.slice(i2 + 1, i3);
        peaks = null;
        if (hex.length >= DISPLAY_BINS * 2) {
            const a = new Uint8Array(DISPLAY_BINS);
            let ok = true;
            for (let i = 0; i < DISPLAY_BINS; i++) {
                const v = parseInt(hex.substr(i * 2, 2), 16);
                if (!(v >= 0)) { ok = false; break; }
                a[i] = v;
            }
            if (ok) peaks = a;
        }
    }
    return { seq, pos: Math.min(DISPLAY_BINS - 1, pos), mark, end, peaks, ticks, phrase, header };
}

/** 64 hex digits -> 32 bytes. Null for anything else (a half-written or
 *  unrelated string must never paint the grid). */
export function parsePadLeds(raw: string | null | undefined): Uint8Array | null {
    if (!raw || raw.length < PAD_LED_COUNT * 2) return null;
    const out = new Uint8Array(PAD_LED_COUNT);
    for (let i = 0; i < PAD_LED_COUNT; i++) {
        const v = parseInt(raw.substr(i * 2, 2), 16);
        if (!(v >= 0)) return null;
        out[i] = v;
    }
    return out;
}

export const STEP_LED_COUNT = 16;

/** 32 hex digits -> 16 bytes. Null for anything else. */
export function parseStepLeds(raw: string | null | undefined): Uint8Array | null {
    if (!raw || raw.length < STEP_LED_COUNT * 2) return null;
    const out = new Uint8Array(STEP_LED_COUNT);
    for (let i = 0; i < STEP_LED_COUNT; i++) {
        const v = parseInt(raw.substr(i * 2, 2), 16);
        if (!(v >= 0)) return null;
        out[i] = v;
    }
    return out;
}

/** The palette colour a pad shows this tick (blink resolved). */
export function padLedColor(entry: number, tickNo: number): number {
    const color = entry & 0x7F;
    if (!(entry & 0x80)) return color;
    return Math.floor(tickNo / BLINK_TICKS) % 2 === 0 ? color : 0;
}

/** "<seq>:<text>" -> parts. Null when it does not parse. */
export function parseStatus(raw: string | null | undefined): { seq: number; text: string } | null {
    if (!raw) return null;
    const i = raw.indexOf(':');
    if (i < 1) return null;
    const seq = parseInt(raw.slice(0, i), 10);
    if (!(seq >= 0)) return null;
    return { seq, text: raw.slice(i + 1) };
}

interface TrackFeedback {
    leds: Uint8Array | null;
    stepLeds: Uint8Array | null;
    capture: boolean;       // the module owns the knobs (knob_capture_param)
    seq: number;            // -1 = nothing seen yet
    footer: string;         // footer_param text
    header: string;         // header_param text
    display: DisplayState | null;
    page: PageState | null;
    screen: ScreenState | null;
}

const tracks = new Map<number, TrackFeedback>();
let pollTick = 0;
let displayDirty = false;
let footerDirty = false;

let lastActivity = -1e12;

/** The module's header label for a track ('' = none). */
export function feedbackHeader(track: number): string {
    return tracks.get(track)?.header ?? '';
}

/** The module's footer line for a track ('' = none). */
export function feedbackFooter(track: number): string {
    return tracks.get(track)?.footer ?? '';
}

/** True once after the header/footer text changed. */
export function footerTakeDirty(): boolean {
    const d = footerDirty;
    footerDirty = false;
    return d;
}

function stateOf(track: number): TrackFeedback {
    let st = tracks.get(track);
    if (!st) { st = { leds: null, stepLeds: null, capture: false, seq: -1, footer: '', header: '', display: null, page: null, screen: null }; tracks.set(track, st); }
    return st;
}

/** Call once per UI tick for the active track. `read` fetches a param of the
 *  track's synth by key. Returns text to toast, or null. */
export function feedbackPoll(
    track: number, keys: FeedbackKeys, read: (key: string) => string | null,
): string | null {
    pollTick++;
    if (pollTick % POLL_EVERY !== 0) return null;
    const st = stateOf(track);
    if (keys.ledsKey) st.leds = parsePadLeds(read(keys.ledsKey));
    if (keys.stepLedsKey) st.stepLeds = parseStepLeds(read(keys.stepLedsKey));
    if (keys.captureKey) st.capture = parseInt(read(keys.captureKey) ?? '', 10) === 1;
    let pageNow = false;
    if (keys.pageKey) {
        const pg = parsePage(read(keys.pageKey), st.page);
        if (pg !== st.page && (!pg || !st.page || pg.raw !== st.page.raw)) displayDirty = true;
        st.page = pg;
        pageNow = !!pg;
    }
    if (keys.screenKey) {
        const sc = parseScreen(read(keys.screenKey), st.screen);
        if (sc !== st.screen && (!sc || !st.screen || sc.seq !== st.screen.seq || (!!sc !== !!st.screen))) displayDirty = true;
        st.screen = sc;
    }
    if (keys.displayKey) {
        const d = parseDisplay(read(keys.displayKey), st.display);
        /* A page on screen ignores the playhead: it repaints only when it changes. */
        if (!pageNow && d && (!st.display || d.seq !== st.display.seq || d.pos !== st.display.pos || d.mark !== st.display.mark
                  || d.end !== st.display.end || d.header !== st.display.header)) displayDirty = true;
        st.display = d;
    }
    if (keys.headerKey) {
        const ht = read(keys.headerKey) ?? '';
        if (ht !== st.header) { st.header = ht; footerDirty = true; }
    }
    if (keys.footerKey) {
        const ft = read(keys.footerKey) ?? '';
        if (ft !== st.footer) { st.footer = ft; footerDirty = true; }
    }
    if (!keys.textKey) return null;
    const s = parseStatus(read(keys.textKey));
    if (!s) return null;
    const first = st.seq < 0;
    const changed = s.seq !== st.seq;
    st.seq = s.seq;
    return !first && changed && s.text ? s.text : null;
}

/** Latest pad colours for a track, or null (not declared / not read yet). */
export function feedbackLeds(track: number): Uint8Array | null {
    return tracks.get(track)?.leds ?? null;
}

/** Latest step-row colours for a track, or null (not declared / not read yet). */
export function feedbackStepLeds(track: number): Uint8Array | null {
    return tracks.get(track)?.stepLeds ?? null;
}

/** The module on this track asked to own the knobs (last poll). */
export function feedbackCapture(track: number): boolean {
    return tracks.get(track)?.capture ?? false;
}

/** Forget a track (its module changed) so stale colours/seq never leak. */
export function feedbackForget(track: number): void { tracks.delete(track); }

export function feedbackReset(): void { tracks.clear(); pollTick = 0; displayDirty = false; lastActivity = -1e12; }
export function feedbackTickNo(): number { return pollTick; }

/** Latest display state for a track, or null. */
export function feedbackDisplay(track: number): DisplayState | null {
    return tracks.get(track)?.display ?? null;
}

/** The module's own 128x64 picture for a track, or null (not declared / nothing to draw now). */
export function feedbackScreen(track: number): ScreenState | null {
    return tracks.get(track)?.screen ?? null;
}

/** The module's knob page for a track, or null (not declared / none now). */
export function feedbackPage(track: number): PageState | null {
    return tracks.get(track)?.page ?? null;
}

/** True once after the display changed (playhead, peaks or header): the
 *  caller repaints the frame. */
export function displayTakeDirty(): boolean {
    const d = displayDirty;
    displayDirty = false;
    return d;
}

/** A knob or the jog was touched/turned: the knob page owns the screen for
 *  DISPLAY_IDLE_MS. */
export function displayActivity(nowMs: number): void { lastActivity = nowMs; }

/** Whether the display view (rather than the knob page) should be on screen. */
export function displayShowing(nowMs: number, keys: FeedbackKeys | null, track: number): boolean {
    if (!keys || !keys.displayKey) return false;
    if (nowMs - lastActivity < DISPLAY_IDLE_MS) return false;
    return !!tracks.get(track)?.display;
}

/** The write that Delete + pad turns into: [key, value], or null when the
 *  module does not declare delete_pad_param or the pad is not in the rack. */
export function deletePadWrite(keys: FeedbackKeys | null, rackPad1: number): [string, string] | null {
    if (!keys || !keys.deleteKey || !(rackPad1 >= 1)) return null;
    return [keys.deleteKey, String(rackPad1 - 1)];
}

/** The write that Move's own Shift + pad turns into: [key, value], or null when the module does not
 *  declare shift_pad_param or the pad is not in the rack. Same value as deletePadWrite (rack pad - 1). */
export function shiftPadWrite(keys: FeedbackKeys | null, rackPad1: number): [string, string] | null {
    if (!keys || !keys.shiftPadKey || !(rackPad1 >= 1)) return null;
    return [keys.shiftPadKey, String(rackPad1 - 1)];
}

/** The write a step button press turns into: [key, value], or null when the
 *  module does not declare step_buttons_param or the button is not 0..15. */
export function stepPressWrite(keys: FeedbackKeys | null, button: number): [string, string] | null {
    if (!keys || !keys.stepKey || !(button >= 0 && button < STEP_LED_COUNT)) return null;
    return [keys.stepKey, String(button)];
}

/** The write a step button RELEASE turns into: [key, "0..15"], or null when the
 *  module does not declare step_up_param or the button is not 0..15. */
export function stepUpWrite(keys: FeedbackKeys | null, button: number): [string, string] | null {
    if (!keys || !keys.stepUpKey || !(button >= 0 && button < STEP_LED_COUNT)) return null;
    return [keys.stepUpKey, String(button)];
}

/** The write a knob turn under a held Loop button turns into: [key, "N:delta"
 *  (+ ":1" with Shift)], or null when the module does not declare
 *  loop_knob_param. `knob` is 0-based, N is 1-based. */
export function loopKnobWrite(
    keys: FeedbackKeys | null, knob: number, delta: number, fine: boolean,
): [string, string] | null {
    if (!keys || !keys.loopKnobKey || !(knob >= 0 && knob < 8) || !delta) return null;
    return [keys.loopKnobKey, (knob + 1) + ':' + delta + (fine ? ':1' : '')];
}

/** The write a captured knob turn becomes: [key, "N:delta[:1]"], or null when the
 *  module declares no knob_delta_param. `knob` is 0-based. */
export function knobDeltaWrite(
    keys: FeedbackKeys | null, knob: number, delta: number, fine: boolean, del = false,
): [string, string] | null {
    if (!keys || !keys.knobDeltaKey || !(knob >= 0 && knob < 8) || !delta) return null;
    /* ":2" = Delete held (the module wipes that knob's automation) */
    return [keys.knobDeltaKey, (knob + 1) + ':' + delta + (del ? ':2' : fine ? ':1' : '')];
}

/** The write Move's Undo (Shift = redo) becomes: [key, "undo" | "redo"], or null. */
export function undoWrite(keys: FeedbackKeys | null, redo: boolean): [string, string] | null {
    if (!keys || !keys.undoKey) return null;
    return [keys.undoKey, redo ? 'redo' : 'undo'];
}
