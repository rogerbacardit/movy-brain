/* browser-test/logic/module-feedback.mjs — a module's pad colours and status
 * text (keyboard/module-feedback.ts).
 *
 * Run by browser-test/logic.mjs.
 */

import { eq, _log } from './harness.mjs';

export async function run() {
    _log('\nmodule feedback (pad_leds / status_text):');
    const m = await import('../../dist/esm/keyboard/module-feedback.js');
    const { feedbackKeysOf, parsePadLeds, padLedColor, parseStatus, feedbackPoll,
            feedbackLeds, feedbackReset, POLL_EVERY, BLINK_TICKS } = m;

    eq('no declaration -> null', feedbackKeysOf({ pad_layout: 'drums' }), null);
    eq('both keys read', JSON.stringify(feedbackKeysOf({ pad_leds_param: 'pad_leds', status_text_param: 'status_text' })),
       '{"ledsKey":"pad_leds","textKey":"status_text","displayKey":null,"deleteKey":null,"stepKey":null,"stepLedsKey":null,"stepUpKey":null,"screenKey":null,"loopKnobKey":null,"captureKey":null,"knobDeltaKey":null,"undoKey":null,"pedalKey":null,"muteKey":null,"transportKey":null,"pageKey":null}');
    eq('one key is enough', JSON.stringify(feedbackKeysOf({ status_text_param: 't' })),
       '{"ledsKey":null,"textKey":"t","displayKey":null,"deleteKey":null,"stepKey":null,"stepLedsKey":null,"stepUpKey":null,"screenKey":null,"loopKnobKey":null,"captureKey":null,"knobDeltaKey":null,"undoKey":null,"pedalKey":null,"muteKey":null,"transportKey":null,"pageKey":null}');
    eq('display and delete keys read', JSON.stringify(feedbackKeysOf({ display_param: 'd', delete_pad_param: 'x' })),
       '{"ledsKey":null,"textKey":null,"displayKey":"d","deleteKey":"x","stepKey":null,"stepLedsKey":null,"stepUpKey":null,"screenKey":null,"loopKnobKey":null,"captureKey":null,"knobDeltaKey":null,"undoKey":null,"pedalKey":null,"muteKey":null,"transportKey":null,"pageKey":null}');

    eq('short string is rejected', parsePadLeds('0102'), null);
    eq('non-hex is rejected', parsePadLeds('zz'.repeat(32)), null);
    const hex = Array.from({ length: 32 }, (_, i) => (i === 3 ? 'FF' : i.toString(16).padStart(2, '0'))).join('');
    const arr = parsePadLeds(hex);
    eq('32 entries parsed', arr.length, 32);
    eq('entry 2 is 2', arr[2], 2);
    eq('entry 3 is 0xFF', arr[3], 255);

    eq('steady colour', padLedColor(0x0B, 0), 11);
    eq('blink on-phase shows the colour', padLedColor(0x80 | 127, 0), 127);
    eq('blink off-phase is black', padLedColor(0x80 | 127, BLINK_TICKS), 0);
    eq('blink returns', padLedColor(0x80 | 127, 2 * BLINK_TICKS), 127);

    eq('status parses', JSON.stringify(parseStatus('12:MUTE 2')), '{"seq":12,"text":"MUTE 2"}');
    eq('status text may hold a colon', parseStatus('3:A:B').text, 'A:B');
    eq('status without seq is rejected', parseStatus('MUTE'), null);

    /* Poller: throttled, first value silent, a new seq toasts once. */
    feedbackReset();
    const keys = { ledsKey: 'pad_leds', textKey: 'status_text' };
    let reads = 0, text = '0:', leds = hex;
    const read = (k) => { reads++; return k === 'pad_leds' ? leds : text; };
    const run = (n) => { let out = []; for (let i = 0; i < n; i++) { const r = feedbackPoll(1, keys, read); if (r) out.push(r); } return out; };
    eq('reads happen once per POLL_EVERY ticks only', (run(POLL_EVERY - 1), reads), 0);
    run(1);
    eq('one poll = two reads', reads, 2);
    eq('first value is remembered, not shown', run(POLL_EVERY * 2).length, 0);
    text = '1:REC 1';
    eq('a new seq toasts once', JSON.stringify(run(POLL_EVERY * 3)), '["REC 1"]');
    text = '2:REC 1';
    eq('the same text with a new seq toasts again', JSON.stringify(run(POLL_EVERY)), '["REC 1"]');
    eq('colours are kept per track', feedbackLeds(1)[3], 255);
    eq('another track has none', feedbackLeds(2), null);
    /* A track first seen with seq > 0 stays silent too. */
    feedbackReset();
    text = '9:STOP 3';
    eq('first sight of a non-zero seq is silent', run(POLL_EVERY).length, 0);

    /* ── display_param: "<seq>|<pos>|<peaks>|<header>" ── */
    const { parseDisplay, feedbackDisplay, displayTakeDirty, displayActivity, displayShowing,
            deletePadWrite, DISPLAY_IDLE_MS } = m;
    const peaks = Array.from({ length: 128 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
    const d1 = parseDisplay('7|42|' + peaks + '|PLAY 1 - 4 BARS');
    eq('display seq', d1.seq, 7);
    eq('display pos', d1.pos, 42);
    eq('display header', d1.header, 'PLAY 1 - 4 BARS');
    eq('display peaks 128', d1.peaks.length, 128);
    eq('display peak 5', d1.peaks[5], 5);
    eq('a bar ends the header (5th field is the ticks)', parseDisplay('1|0||A|B').header, 'A');
    eq('empty peaks -> null (nothing to draw)', parseDisplay('1|0||EMPTY 1').peaks, null);
    eq('garbage is rejected', parseDisplay('x|y'), null);
    eq('short peaks are rejected', parseDisplay('1|0|0102|H').peaks, null);
    eq('pos is clamped to the 128 columns', parseDisplay('1|999|' + peaks + '|H').pos, 127);
    const again = parseDisplay('7|50|' + 'zz'.repeat(128) + '|PLAY', d1);
    eq('same seq keeps the parsed peaks (no re-parse)', again.peaks === d1.peaks, true);
    eq('same seq, new pos', again.pos, 50);

    feedbackReset();
    const dkeys = { ledsKey: null, textKey: null, displayKey: 'display', deleteKey: null };
    let dval = '1|10|' + peaks + '|REC 1';
    let dreads = 0;
    const dread = () => { dreads++; return dval; };
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(3, dkeys, dread);
    eq('display read once per poll', dreads, 1);
    eq('track 3 has a display', feedbackDisplay(3).header, 'REC 1');
    eq('first read marks it dirty', displayTakeDirty(), true);
    eq('and only once', displayTakeDirty(), false);
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(3, dkeys, dread);
    eq('an unchanged display does not repaint', displayTakeDirty(), false);
    dval = '1|11|' + peaks + '|REC 1';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(3, dkeys, dread);
    eq('a moving playhead repaints', displayTakeDirty(), true);

    /* Toggle: shows by default, knob page while a knob/jog is in use, back after the idle time. */
    eq('shows with nothing touched', displayShowing(1e9, dkeys, 3), true);
    eq('not for a track with no display', displayShowing(1e9, dkeys, 4), false);
    eq('not for a module that declares none', displayShowing(1e9, { ...dkeys, displayKey: null }, 3), false);
    displayActivity(1e9);
    eq('a touched knob brings the knob page', displayShowing(1e9 + 10, dkeys, 3), false);
    eq('still the knob page just before the idle time', displayShowing(1e9 + DISPLAY_IDLE_MS - 1, dkeys, 3), false);
    eq('and the display returns after it', displayShowing(1e9 + DISPLAY_IDLE_MS, dkeys, 3), true);
    eq('a throttled poll: 25 Hz at ~196 ticks/s', POLL_EVERY, 8);

    /* Delete + pad forwarding */
    eq('delete write: rack pad 1 -> index 0', JSON.stringify(deletePadWrite({ ...dkeys, deleteKey: 'delete_pad' }, 1)), '["delete_pad","0"]');
    eq('delete write: rack pad 32 -> index 31', deletePadWrite({ ...dkeys, deleteKey: 'delete_pad' }, 32)[1], '31');
    eq('no key, no write', deletePadWrite(dkeys, 3), null);
    eq('pad outside the rack, no write', deletePadWrite({ ...dkeys, deleteKey: 'x' }, -1), null);

    /* ── step_buttons_param / step_leds_param / loop_knob_param, display mark ── */
    const { parseStepLeds, feedbackStepLeds, stepPressWrite, loopKnobWrite } = m;
    const k3 = feedbackKeysOf({ step_buttons_param: 'step', step_leds_param: 'step_leds', loop_knob_param: 'loop_knob' });
    eq('step keys are read from the hierarchy root', k3.stepKey + ',' + k3.stepLedsKey + ',' + k3.loopKnobKey, 'step,step_leds,loop_knob');
    eq('a hierarchy that declares none of them is null', feedbackKeysOf({ levels: {} }), null);
    eq('a module declaring only pad_leds has no step keys', feedbackKeysOf({ pad_leds_param: 'p' }).stepKey, null);
    eq('step press write: button 0', JSON.stringify(stepPressWrite(k3, 0)), '["step","0"]');
    eq('step press write: button 15', stepPressWrite(k3, 15)[1], '15');
    eq('step press write: out of range', stepPressWrite(k3, 16), null);
    eq('no step key, no write', stepPressWrite(feedbackKeysOf({ pad_leds_param: 'p' }), 3), null);
    eq('loop knob write: knob 1 turn +3', JSON.stringify(loopKnobWrite(k3, 0, 3, false)), '["loop_knob","1:3"]');
    eq('loop knob write: negative delta', loopKnobWrite(k3, 5, -2, false)[1], '6:-2');
    eq('loop knob write: Shift = fine', loopKnobWrite(k3, 1, 1, true)[1], '2:1:1');
    eq('loop knob write: a zero turn is nothing', loopKnobWrite(k3, 1, 0, false), null);
    eq('no loop key, no write', loopKnobWrite(feedbackKeysOf({ pad_leds_param: 'p' }), 1, 1, false), null);
    const sl = Array.from({ length: 16 }, (_, i) => (i + 1).toString(16).padStart(2, '0')).join('');
    eq('step leds: 32 hex digits -> 16 bytes', parseStepLeds(sl)[15], 16);
    eq('step leds: short is rejected', parseStepLeds('0102'), null);
    feedbackReset();
    const skeys = { ledsKey: null, textKey: null, displayKey: null, deleteKey: null, stepKey: 'step', stepLedsKey: 'step_leds', loopKnobKey: null };
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(2, skeys, (k) => (k === 'step_leds' ? sl : null));
    eq('step leds are polled per track', feedbackStepLeds(2)[4], 5);
    eq('another track has none', feedbackStepLeds(1), null);
    feedbackReset();
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(2, { ...skeys, stepLedsKey: null }, () => sl);
    eq('without step_leds_param nothing is read', feedbackStepLeds(2), null);

    const dm = parseDisplay('3|40,12|' + peaks + '|START 1 +3/16');
    eq('display pos with a mark: pos', dm.pos, 40);
    eq('display pos with a mark: mark', dm.mark, 12);
    eq('display without a mark: -1', parseDisplay('3|40|' + peaks + '|H').mark, -1);
    eq('display mark is clamped', parseDisplay('3|40,999|' + peaks + '|H').mark, 127);
    eq('display negative mark = none', parseDisplay('3|40,-1|' + peaks + '|H').mark, -1);
    eq('display without ticks: null', parseDisplay('3|40|' + peaks + '|H').ticks, null);
    eq('display empty ticks: null', parseDisplay('3|40|' + peaks + '|H|').ticks, null);
    const dt = parseDisplay('3|40|' + peaks + '|PLAY 1 - 4 BARS|0A8B0C');
    eq('display ticks header intact', dt.header, 'PLAY 1 - 4 BARS');
    eq('display ticks parsed', Array.from(dt.ticks).join(','), '10,139,12');
    const dp = parseDisplay('3|40|' + peaks + '|H|0A8B/0040');
    eq('display phrase ticks parsed', Array.from(dp.phrase).join(','), '0,64');
    eq('display ticks before the slash', Array.from(dp.ticks).join(','), '10,139');
    eq('display phrase only', Array.from(parseDisplay('3|40|' + peaks + '|H|/0040').phrase).join(','), '0,64');
    eq('display phrase only: no ticks', parseDisplay('3|40|' + peaks + '|H|/0040').ticks, null);
    eq('display without a slash: no phrase', dt.phrase, null);
    eq('display phrase kept for same seq', parseDisplay('3|41|' + peaks + '|H', dp).phrase, dp.phrase);
    eq('display ticks kept for same seq', parseDisplay('3|41|' + peaks + '|H', dt).ticks, dt.ticks);
    eq('display ticks replaced on new seq', parseDisplay('4|41|' + peaks + '|H|05', dt).ticks.length, 1);
    feedbackReset();
    const mkeys = { ledsKey: null, textKey: null, displayKey: 'display', deleteKey: null };
    let mval = '1|10,5|' + peaks + '|H';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(3, mkeys, () => mval);
    displayTakeDirty();
    mval = '1|10,9|' + peaks + '|H';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(3, mkeys, () => mval);
    eq('a moving marker repaints', displayTakeDirty(), true);

    /* ── knob_capture_param / knob_delta_param / undo_param, display end marker ── */
    const { feedbackCapture, knobDeltaWrite, undoWrite } = m;
    const ck = feedbackKeysOf({ knob_capture_param: 'cap', knob_delta_param: 'kd', undo_param: 'ud' });
    eq('capture keys are read', ck.captureKey + ',' + ck.knobDeltaKey + ',' + ck.undoKey, 'cap,kd,ud');
    eq('each of them alone declares feedback', feedbackKeysOf({ undo_param: 'ud' }).undoKey, 'ud');
    eq('knob delta write', knobDeltaWrite(ck, 0, 3, false)[1], '1:3');
    eq('knob delta write names the key', knobDeltaWrite(ck, 5, -2, true)[0] + ' ' + knobDeltaWrite(ck, 5, -2, true)[1], 'kd 6:-2:1');
    eq('knob delta: a zero turn is nothing', knobDeltaWrite(ck, 1, 0, false), null);
    eq('knob delta: knob 9 is nothing', knobDeltaWrite(ck, 8, 1, false), null);
    eq('no knob_delta_param, no write', knobDeltaWrite(feedbackKeysOf({ pad_leds_param: 'p' }), 1, 1, false), null);
    eq('undo write', undoWrite(ck, false)[0] + ' ' + undoWrite(ck, false)[1], 'ud undo');
    eq('redo write', undoWrite(ck, true)[1], 'redo');
    eq('no undo_param, no write', undoWrite(feedbackKeysOf({ pad_leds_param: 'p' }), false), null);
    feedbackReset();
    const capKeys = { ledsKey: null, textKey: null, displayKey: null, deleteKey: null, captureKey: 'cap' };
    let capv = '1';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(4, capKeys, (k) => (k === 'cap' ? capv : null));
    eq('capture is read per track', feedbackCapture(4), true);
    eq('another track is not captured', feedbackCapture(1), false);
    capv = '0';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(4, capKeys, (k) => (k === 'cap' ? capv : null));
    eq('capture goes back to 0', feedbackCapture(4), false);
    feedbackReset();
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(4, { ...capKeys, captureKey: null }, () => '1');
    eq('without knob_capture_param nothing is read', feedbackCapture(4), false);
    const de = parseDisplay('3|40,12,96|' + peaks + '|END 1 12/16');
    eq('display with start and end markers', de.mark + ',' + de.end, '12,96');
    eq('display with an end marker only', parseDisplay('3|40,-1,96|' + peaks + '|H').mark + ',' + parseDisplay('3|40,-1,96|' + peaks + '|H').end, '-1,96');
    eq('display without an end marker: -1', parseDisplay('3|40,12|' + peaks + '|H').end, -1);
    eq('display end is clamped', parseDisplay('3|40,1,999|' + peaks + '|H').end, 127);
    eq('display pos alone has no markers', parseDisplay('3|40|' + peaks + '|H').end, -1);

    /* ── knob_page_param: a module's knob page ── */
    const { parsePage } = await import('../../dist/esm/keyboard/module-page.js');
    const { feedbackPage } = m;
    const rawPage = 'PISTA 3|PLAY|2|IN;d;0.250;+4/16|OUT;d;1.000;4 BARS|VOL;d;0.500;100|PAN;d;0.380;L24|FX;b;PHS|AMT;d;0.700;70|SPD;b;1.5|REV;b;OFF';
    const pg = parsePage(rawPage);
    eq('page: title and state', pg.left + '/' + pg.right + '/' + pg.focus, 'PISTA 3/PLAY/2');
    eq('page: 8 cells', pg.cells.length, 8);
    eq('page: a dial', JSON.stringify(pg.cells[0]), '{"label":"IN","dial":true,"pos":0.25,"text":"+4/16"}');
    eq('page: a box', JSON.stringify(pg.cells[4]), '{"label":"FX","dial":false,"pos":0,"text":"PHS"}');
    eq('page: empty -> null', parsePage(''), null);
    eq('page: too few entries -> null', parsePage('A|B|0|X;b;1'), null);
    eq('page: unchanged string keeps the parsed object', parsePage(rawPage, pg), pg);
    eq('page: focus out of range is 0', parsePage(rawPage.replace('|2|', '|9|')).focus, 0);
    feedbackReset();
    let pgRaw = rawPage, pgReads = 0;
    const pgKeys = { ledsKey: null, textKey: null, displayKey: null, deleteKey: null, pageKey: 'knob_page' };
    const pgRead = (k) => { pgReads++; return k === 'knob_page' ? pgRaw : null; };
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, pgKeys, pgRead);
    eq('page is read per track, once per poll', pgReads + ':' + feedbackPage(1).left, '1:PISTA 3');
    displayTakeDirty();
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, pgKeys, pgRead);
    eq('an unchanged page does not repaint', displayTakeDirty(), false);
    pgRaw = rawPage.replace('PLAY', 'STOP');
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, pgKeys, pgRead);
    eq('a changed page repaints', displayTakeDirty(), true);
    pgRaw = '';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, pgKeys, pgRead);
    eq('empty page: waveform again, repaint', feedbackPage(1) === null && displayTakeDirty(), true);
    feedbackReset();
    pgReads = 0;
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, { ...pgKeys, pageKey: null, ledsKey: 'x' }, pgRead);
    eq('undeclared page is never read', feedbackPage(1), null);

    /* ── screen_param: the module's own 128x64 bitmap, step_up_param ── */
    const { parseScreen, screenRects, SCREEN_BYTES } = await import('../../dist/esm/keyboard/module-screen.js');
    const { feedbackScreen, stepUpWrite } = m;
    const bmp = (fn) => { const a = new Uint8Array(SCREEN_BYTES); fn(a); return Array.from(a, (v) => v.toString(16).padStart(2, '0')).join(''); };
    const px = (a, x, y) => { a[y * 16 + (x >> 3)] |= 0x80 >> (x & 7); };
    const rawScr = '12|' + bmp((a) => { px(a, 0, 0); px(a, 127, 63); });
    const sc = parseScreen(rawScr);
    eq('screen: seq', sc.seq, 12);
    eq('screen: 1024 bytes', sc.bits.length, 1024);
    eq('screen: MSB is the leftmost pixel', sc.bits[0], 0x80);
    eq('screen: last pixel is bit 0 of the last byte', sc.bits[1023], 0x01);
    eq('screen: empty -> null', parseScreen(''), null);
    eq('screen: wrong length -> null', parseScreen('1|' + 'ff'.repeat(1023)), null);
    eq('screen: bad digit -> null', parseScreen('1|' + 'zz'.repeat(1024)), null);
    eq('screen: no seq -> null', parseScreen('|' + 'ff'.repeat(1024)), null);
    eq('screen: same seq keeps the parsed bits (no re-parse)', parseScreen('12|' + 'zz'.repeat(1024), sc), sc);
    const rr = [];
    screenRects(sc.bits, (x, y, w, h) => rr.push([x, y, w, h].join(',')));
    eq('rects: two single pixels', rr.join(';'), '0,0,1,1;127,63,1,1');
    const box = parseScreen('1|' + bmp((a) => { for (let y = 10; y < 20; y++) for (let x = 5; x < 40; x++) px(a, x, y); }));
    const br = []; screenRects(box.bits, (x, y, w, h) => br.push([x, y, w, h].join(',')));
    eq('rects: identical rows merge into one rectangle', br.join(';'), '5,10,35,10');
    const full = parseScreen('1|' + 'ff'.repeat(1024));
    const fr = []; screenRects(full.bits, (x, y, w, h) => fr.push([x, y, w, h].join(',')));
    eq('rects: a full frame is one rectangle', fr.join(';'), '0,0,128,64');
    const blank = parseScreen('1|' + '00'.repeat(1024));
    eq('rects: a blank frame is none', screenRects(blank.bits, () => {}), 0);
    const kScr = feedbackKeysOf({ screen_param: 'screen', step_up_param: 'step_up' });
    eq('screen/step_up keys read from the hierarchy', kScr.screenKey + ',' + kScr.stepUpKey, 'screen,step_up');
    eq('step_up write', JSON.stringify(stepUpWrite(kScr, 7)), '["step_up","7"]');
    eq('step_up: not declared, no write', stepUpWrite(k3, 7), null);
    feedbackReset();
    let scrRaw = rawScr, scrReads = 0;
    const scrKeys = { ledsKey: null, textKey: null, displayKey: null, deleteKey: null, screenKey: 'screen' };
    const scrRead = (k) => { if (k === 'screen') scrReads++; return k === 'screen' ? scrRaw : null; };
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, scrKeys, scrRead);
    eq('screen is read once per poll', scrReads, 1);
    eq('screen is kept per track', feedbackScreen(1).seq + ':' + feedbackScreen(2), '12:null');
    eq('a new screen repaints', displayTakeDirty(), true);
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, scrKeys, scrRead);
    eq('an unchanged seq does not repaint', displayTakeDirty(), false);
    scrRaw = '13|' + bmp((a) => px(a, 3, 3));
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, scrKeys, scrRead);
    eq('a new seq repaints', displayTakeDirty(), true);
    scrRaw = '';
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, scrKeys, scrRead);
    eq('empty: the normal view returns, repaint', feedbackScreen(1) === null && displayTakeDirty(), true);
    feedbackReset(); scrReads = 0;
    for (let i = 0; i < POLL_EVERY; i++) feedbackPoll(1, { ...scrKeys, screenKey: null, ledsKey: 'x' }, scrRead);
    eq('an undeclared screen is never read', scrReads, 0);
}
