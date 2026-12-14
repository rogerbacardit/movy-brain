/* browser-test/logic/night.mjs — night mode (LED brightness): Shift + volume knob.
 * Ported from the binary night-mode.patch into src/app/night.ts. Run by logic.mjs. */

import { eq, ok, _log } from './harness.mjs';

export async function run() {
    _log('\n── Night mode: LED brightness levels ──');
    const { platform, setPlatformForTest } = await import('../../dist/esm/platform/index.js');
    const N = await import('../../dist/esm/app/night.js');
    const files = {};
    setPlatformForTest({ ...platform, readFile: (p) => files[p] ?? null, writeFile: (p, c) => { files[p] = c; return true; } });
    try {
        eq('starts at level 0 (normal)', N.nightLevel(), 0);
        eq('level 0 leaves colours alone', [N.nightColor(8, 0), N.nightWhite(120)].join(), '8,120');
        N.nightTurn(1);
        eq('under 5 detents: no change', [N.nightLevel(), N.nightTakeChanged()].join(), '0,false');
        N.nightTurn(4);
        eq('5 detents = one level, saved', [N.nightLevel(), N.nightTakeChanged(), files['/data/UserData/schwung/movy-night.txt']].join(), '1,true,1');
        eq('change flag fires once', N.nightTakeChanged(), false);
        eq('level 1 dims only the alternate pads', [N.nightColor(8, 0), N.nightColor(8, 1) !== 8].join(), '8,true');
        ok('white buttons dim with the level', N.nightWhite(120) < 120 && N.nightWhite(1) >= 1);
        for (let i = 0; i < 40; i++) N.nightTurn(1);
        eq('clamped at the darkest level 6', N.nightLevel(), 6);
        eq('level 6 turns the background colours off', N.nightColor(70, 0), 0);
        for (let i = 0; i < 80; i++) N.nightTurn(-1);
        eq('and back to 0 at the other end', N.nightLevel(), 0);
        N.nightTakeChanged();
        eq('toast reads brightness out of 7', (N.nightTurn(5), N.nightToast()), 'Brillo LED 6/7');
        N.nightTurn(-5); N.nightTakeChanged();   /* leave the shared module state at level 0 */
        eq('left at level 0 for the other suites', N.nightLevel(), 0);
    } finally {
        setPlatformForTest(platform);
    }
}
