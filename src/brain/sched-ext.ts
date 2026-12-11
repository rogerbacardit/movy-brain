/* Per-section options the scheduler honours (plans/web-manager/api-v2.md).
 * Pure helpers over a BrainSong; every one falls back to the old behaviour
 * when the optional fields are absent. */

import type { BrainSet, BrainSong, EndMode } from './model.js';

/** How the song ends. GLIDE on the LAST section (with ramp bars) is a
 *  transition of that many bars; glide on any other section has no tempo
 *  target (one BPM per song) so it is stored but inert. */
export function endModeOf(s: BrainSong): EndMode {
    const e = s.stepEnd?.[s.order.length - 1];
    return e && e.glide && e.ramp > 0 ? 'transition' : s.end;
}

export function rampBarsOf(s: BrainSong): number {
    const e = s.stepEnd?.[s.order.length - 1];
    return e && e.glide && e.ramp > 0 ? e.ramp : s.transitionBars;
}

/** Muted-track mask when `step` starts; undefined = the song has none (leave mutes alone). */
export function muteOf(s: BrainSong | undefined, step: number): number | undefined {
    return s && s.stepMute ? (s.stepMute[step] ?? 0) : undefined;
}

/** The scene that loops before the show: the first song's INTRO section, else the Set's intro (-1 = none). */
export function introSceneOf(b: BrainSet): number {
    const s = b.songs[0];
    const k = s?.stepIntro;
    return s && k !== undefined && k >= 0 && k < s.order.length ? s.order[k] : b.intro;
}
