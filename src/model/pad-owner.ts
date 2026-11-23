/* Who owns a track's pads: the MIDI FX (chain index 0) when it declares a pad
 * surface (pad_layout "drums") or feedback keys (pad_leds_param, ...), else the
 * synth (chain index 1) exactly as before. Pure, so it is testable on its own.
 *
 * `models` is the track's chain-model array. Anything with the two getters
 * used here will do. */
interface PadOwnerLike {
    getFeedbackKeys(): unknown | null;
    getDrumConfig(): { padCount: number } | null;
}

export function pickPadOwner<T extends PadOwnerLike>(models: ArrayLike<T> | null | undefined): T | undefined {
    const fx = models?.[0];
    /* Optional calls: slot 0 may hold a bare/virtual model (or a test double). */
    if (fx && (fx.getFeedbackKeys?.() || (fx.getDrumConfig?.()?.padCount ?? 0) > 0)) return fx;
    return models?.[1];
}
