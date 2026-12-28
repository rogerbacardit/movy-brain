/* browser-test/logic/favs-page.mjs — the favourite-kits page (VIEW_FAVS) and the
 * Mute+jog favourite gesture. Ported from the binary post-ui-favs-night.patch into
 * src/midi/favs-page.ts, src/midi/mute-fav.ts, src/renderer/favs-view.ts.
 * The page-owner (a module with a preset list) is not faked here, so the jump
 * itself is not driven; everything around it is. Run by logic.mjs. */

import { eq, ok, appState, _log } from './harness.mjs';

export async function run() {
    _log('\n── Favourites page: Mute + Capture, modules -> kits ──');
    const { platform, setPlatformForTest } = await import('../../dist/esm/platform/index.js');
    const { FAV_PATH } = await import('../../dist/esm/model/kit-favorites.js');
    const S = await import('../../dist/esm/app/state.js');
    const { setMuteHeld } = await import('../../dist/esm/seq/router.js');
    const { seqToastText, seqToast, seqToastTick } = await import('../../dist/esm/seq/render.js');
    const { paramPageActive } = await import('../../dist/esm/seq/param-page.js');
    const { favsPageIntercept, favsPageActive, favsPage, favsPageVM } = await import('../../dist/esm/midi/favs-page.js');
    const { muteFavIntercept } = await import('../../dist/esm/midi/mute-fav.js');
    const { renderFavsView, FAVS_ROWS } = await import('../../dist/esm/renderer/favs-view.js');

    const files = { [FAV_PATH]: JSON.stringify({ dx7: ['|3|EPIANO', '|5|STRINGS'], dr32: ['1|0|KICK'] }) };
    setPlatformForTest({ ...platform, readFile: (p) => files[p] ?? null, writeFile: (p, c) => { files[p] = c; return true; } });
    const CC_CAPTURE = 52, BACK = MoveBack, MAIN = MoveMainButton, KNOB = MoveMainKnob;
    const cc = (k, v) => [0xB0, k, v];
    const before = appState.currentView;
    try {
        eq('view 14 is named favs', S.viewName(S.VIEW_FAVS), 'favs');
        eq('Capture alone does not open it', favsPageIntercept(cc(CC_CAPTURE, 127)), false);
        setMuteHeld(true);
        eq('Mute + Capture opens it', [favsPageIntercept(cc(CC_CAPTURE, 127)), favsPageActive()].join(), 'true,true');
        eq('the release of Capture is swallowed once', favsPageIntercept(cc(CC_CAPTURE, 0)), true);
        setMuteHeld(false);
        ok('the page owns the screen (a param page layer)', paramPageActive() && appState.currentView === S.VIEW_FAVS);
        eq('level 1 lists the modules, sorted', favsPage.mods.map((m) => m.id + ':' + m.n).join(), 'dr32:1,dx7:2');
        eq('title and rows', [favsPageVM().title, favsPageVM().rows.join('|')].join('/'), 'FAVORITOS/  DR32  (1)|  DX7  (2)');
        favsPageIntercept(cc(KNOB, 1));
        eq('jog down selects the second module', favsPage.selected, 1);
        favsPageIntercept(cc(KNOB, 1));
        eq('jog stops at the last row', favsPage.selected, 1);
        eq('click on the knob button is consumed', favsPageIntercept(cc(MAIN, 127)), true);
        eq('click opens that module\'s kits', [favsPage.level, favsPage.mod, favsPageVM().rows.join('|'), favsPageVM().right].join(), '2,dx7,EPIANO|STRINGS,1/2');
        favsPageIntercept(cc(KNOB, 127));
        favsPageIntercept(cc(MAIN, 127));
        eq('click on a kit of a module that is not loaded, with no track under the knobs, refuses with a toast', seqToastText(), 'NO HAY PISTA');
        eq('and stays on the page', favsPageActive(), true);
        appState.shiftHeld = true;
        favsPageIntercept(cc(MAIN, 127));
        appState.shiftHeld = false;
        eq('Shift+click deletes the favourite and saves', [favsPage.rows.length, JSON.parse(files[FAV_PATH]).dx7.join()].join(), '1,|5|STRINGS');
        eq('delete toast', seqToastText(), 'FAV - EPIANO');
        eq('Back at level 2 goes up to the modules', [favsPageIntercept(cc(BACK, 127)), favsPage.level, favsPageActive()].join(), 'true,1,true');
        eq('Back at level 1 is left to the ordinary route', [favsPageIntercept(cc(BACK, 127)), favsPageActive()].join(), 'false,true');
        S.appState.currentView = before;
        eq('closed: not active', favsPageActive(), false);

        /* the toast stays 3x longer when asked to */
        seqToast('FAV + X', 196 * 3);
        let n = 0; while (seqToastText() && n < 700) { seqToastTick(); n++; }
        eq('a toast with a ttl lasts that many ticks', n, 588);

        _log('\n── Mute + jog without a kit under the knobs ──');
        setMuteHeld(true);
        eq('Mute + click with no preset list is left alone', muteFavIntercept(cc(MAIN, 127)), false);
        eq('Mute + turn with no preset list is left alone', muteFavIntercept(cc(KNOB, 1)), false);
        appState.shiftHeld = true;
        eq('Shift+Mute is never a favourite gesture', muteFavIntercept(cc(MAIN, 127)), false);
        appState.shiftHeld = false;
        setMuteHeld(false);
        eq('without Mute nothing is taken', muteFavIntercept(cc(MAIN, 127)), false);

        _log('\n── Favourites page: render ──');
        const calls = [];
        const g = globalThis;
        const keep = { clear_screen: g.clear_screen, fill_rect: g.fill_rect };
        g.clear_screen = () => calls.push('clear'); g.fill_rect = (...a) => calls.push('rect' + a.join(','));
        renderFavsView({ title: 'FAVORITOS', right: null, rows: [], selected: 0 });
        renderFavsView({ title: 'X', right: '1/30', rows: Array.from({ length: 30 }, (_, i) => 'K' + i), selected: 20 });
        g.clear_screen = keep.clear_screen; g.fill_rect = keep.fill_rect;
        ok('renders empty and long lists without throwing; clears each frame', calls.filter((c) => c === 'clear').length === 2);
        ok('the list shows whole rows only', FAVS_ROWS >= 4 && FAVS_ROWS <= 7);
    } finally {
        appState.currentView = before; appState.shiftHeld = false; setMuteHeld(false);
        setPlatformForTest(platform);
    }
}
