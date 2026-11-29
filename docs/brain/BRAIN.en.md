[Español](BRAIN.es.md) | **English**

# Movy Brain: live songs

## What the Brain is

The Brain is Movy's live-performance layer. You build **songs** from your **scenes**. Then Movy plays them one after another, so you don't have to touch the Move between sections. While a section plays, **cues** can send MIDI to your hardware (synths, pedals, drum machines).

You can also chain songs into a **setlist** and play a whole concert.

## Entering and leaving Live mode

Press **Shift + Step 4**. Press it again to leave.

## The Live screen

![Live screen](../assets/brain_live.png)

![The Live screen on the intro scene, waiting for you to start.](../assets/brain_intro.png)

- **Big line:** the song name. BPM and KEY are under it.
- **Below:** the current scene, the step as `x/total`, a progress bar with the bars left, and what comes next (the next section or the next song).
- **Bottom row:** the song's end mode (STOP, NEXT or RAMP) and three pills: **1 HOLD**, **2 SKIP** and **ARM**.

## Songs, scenes and steps

A **scene** is a part of your music (verse, chorus, drum roll...). A **step** is one scene played for a number of bars (BARS). When the bars are done, the song moves to the next step.

A song can be any list of scenes, in any order, with repeats. It can have up to about 128 steps.

Example (BARS = 8):

| Step | Scene | Plays for |
|------|--------|-----------|
| 1 | Intro | 8 bars |
| 2 | Verse | 8 bars |
| 3 | Chorus | 8 bars |
| 4 | Verse | 8 bars |
| 5 | Chorus | 8 bars |
| 6 | Bridge | 8 bars |

You can change the bars of each step on the SEQUENCE page.

## The song editor

![The Set's song list.](../assets/brain_songs.png)

Jog click on the Live screen opens **SETLISTS**. Your open Set's own songs are in the **[THIS SET]** row. Open a song to edit it.

- **[NEW]** creates a song.
- **Capture** renames the selected song.
- **+ / -** (Up / Down arrows) move the song one place earlier or later.
- **Delete**, pressed twice, deletes it.
- **Back** goes up one level.
- The **[DEVICES]** row opens the device list.

A song has three pages. Turn the jog to change page. Each page has eight knobs, K1 to K8.

**Page 1**

![The eight knobs of page 1 (K1 to K8), as shown on the Move.](../assets/brain_song_edit.png)

| Knob | What you see | What it means |
|---|---|---|
| K1 KEY | `F#M` | The song is in F# minor. Information only: nothing is transposed. |
| K2 STEPS | `12` | The song has 12 steps (sections). Click the jog to edit them. |
| K3 BARS | `8` | Each step lasts 8 bars before the song moves on. |
| K4 END | `RAMP` | When the song ends, it ramps into the next one. Other values: STOP, NEXT. |
| K5 RAMP BARS | `4` | That ramp lasts 4 bars. |
| K6 BRIDGE | `6` | The scene that plays during the ramp: scene 6 (LAST keeps the last step's scene). |
| K7 INTRO | `1` | The scene that loops from Play until the first song starts: scene 1 (shared by the whole Set). |
| K8 BPM | `124.5` | The song tempo. Hold Shift while turning K8 for 0.1 steps. |

Turn a knob to change its value; touch it to see its name highlighted.

**Page 2**

![Page 2: the fill scene (FILL).](../assets/brain_fill_page.png)

- **K1 FILL:** the fill scene (used by the FILL pad).

**Page 3: macros**

![Page 3: the macros (one CC per knob).](../assets/brain_macros.png)

Each knob sends a CC number. **Shift + knob** picks which device receives it. In Live mode, knobs 1 to 8 send those CCs on that device's channel. Macros are saved with each song.

Tip: some knobs need several clicks per step. END needs 6, KEY, BRIDGE and INTRO need 4, and BARS needs 2.

## The SEQUENCE page

![The SEQUENCE page: the steps of the song.](../assets/brain_seq.png)

Jog click on **K2 STEPS** opens the step list.

- A **scene pad** (bottom row) adds a step.
- **K1** moves the selected step.
- **K2** sets its bars.
- **Delete** removes it.

## Setlists (concerts)

![The setlists list.](../assets/brain_setlists.png)

![A setlist's songs, with BPM and key.](../assets/brain_setlist_songs.png)

![Picking a Set from your library with [ADD].](../assets/brain_setlist_pick.png)

A **setlist** is a concert: a list of Movy Sets, with one song per Set. The Set's first Brain song gives the scenes, BPM, key and end mode.

Jog click on the Live screen opens **SETLISTS**. They are saved globally in `setlists.json`. The last setlist you opened is the active one.

- **[NEW]** creates a setlist. **Capture** renames it. **Delete** twice deletes it. **Copy** (the duplicate button of the Sets page) duplicates it. **+ / -** reorder.
- Click a setlist to see its songs, each with BPM and key. **[ADD]** picks a Set from your Set list. **Delete** removes a song. **+ / -** reorder. A click opens that Set's song editor.
- **[THIS SET]** is the song list of the open Set. **[DEVICES]** is the device list.

### Playing a concert

![An armed song (ARM SONG 2) will start when the current one ends.](../assets/brain_armed.png)

1. Press **Play**. The song's intro scene loops until you are ready.
2. With an active setlist, the **top-row pads are its songs**. There are 8 per page. Bottom pads 5 and 6 turn the page.
3. Press a pad to **arm** a song. It enters when the current song ends. If it is from another Set, it starts loading right away.
4. **Shift + pad** switches at the **next bar** instead of waiting for the end.
5. When a song ends with end mode NEXT or RAMP, the next Set opens on the bar, at its own tempo, and its song starts from step 1. RAMP first speeds up or slows down to the next song's BPM.

If the next song is not loaded yet, Movy waits. It never stops the music.

## HOLD, SKIP and FILL

![The Live screen while the FILL pad plays.](../assets/brain_fill.png)

While a song plays, three pads steer it:

- **Pad 1, HOLD:** keeps the current section looping. The bar count freezes and the **1 HOLD** pill lights. Press again to release. Use it to stretch a chorus when the crowd is up, to play something on top, or to talk to the audience.
- **Pad 2, SKIP:** jumps to the next section at the next bar. Use it when a section drags. Press it several times to skip several sections.
- **Pad 3, FILL:** plays one bar of the song's fill scene (for example a drum roll), then returns to your section without losing the count. Use it on the last bar before a change.

Example: the crowd loves the verse, so press **HOLD** to stay 8 more bars. Press **FILL** for the roll. Then **HOLD** again to release into the chorus. If the chorus drags, **SKIP** to the bridge.

## End modes

What happens after the last step:

- **STOP:** the song stops.
- **NEXT:** the next song starts.
- **RAMP:** the tempo changes gradually over RAMP BARS, and the next song follows.

## Cues

![A scene's cues.](../assets/brain_cues.png)

A **cue** sends MIDI when a section starts.

1. **Shift + scene pad** opens the cues of that section.
2. **[ADD]** creates a cue.
3. **K1** picks the type: **PC** (program change, with bank select), **CC**, **mute** or **tempo**.
4. **K2 to K5** fill in the fields for that type.

Each cue is sent a little early, by the lead time of the receiving device.

## Devices

![The device list.](../assets/brain_devices.png)

The **[DEVICES]** page lists the MIDI devices Movy can send to (up to 16). The list is on the right. The selected device's settings are on the left.

Jog selects a device. **[ADD]** adds one. **Delete** removes it. **Capture** renames it.

| Knob | Setting |
|------|---------|
| K1 CH | MIDI channel. |
| K2 CLOCK | ON: MIDI clock and Start/Stop go to this device. |
| K3 LEAD | How early, in ms, its cues are sent. |
| K4 PC | ON: it accepts program changes. |

The list is saved in `devices.json`. It is global, so it follows you across all Sets. Two devices can share a channel, and both will play. Movy sends clock and Start/Stop whenever any device has CLOCK on.

## Panic

Hold the last two pads of the bottom row (red) for half a second. Movy sends All Notes Off and All Sound Off on all 16 channels, then stops.

## Quick reference

| Control | Action |
|---------|--------|
| Shift + Step 4 | Enter / leave Live mode |
| Play | Start the song (intro loops) |
| Jog click (Live screen) | Open SETLISTS |
| Top-row pad | Arm a song (enters when the current one ends) |
| Shift + top-row pad | Switch song at the next bar |
| Bottom pads 5 / 6 | Previous / next page of setlist songs |
| Pad 1 HOLD | Keep looping the current section |
| Pad 2 SKIP | Jump to the next section |
| Pad 3 FILL | Play one bar of the fill scene |
| Shift + scene pad | Open that section's cues |
| Last two bottom pads (hold 0.5 s) | Panic |
| Shift + K8 | BPM in 0.1 steps |
| Capture / Delete / + - / Back | Rename / delete (press twice) / reorder / go up |
