# Brain live web manager — PRIORITY TODO (approved idea, not started)

Edit everything of the Brain from a browser on the LAN, live, while Movy plays:
songs (name, BPM, key, end, ramp, intro, bridge, steps), setlists (Set per song,
order), module presets per track, cues, devices. Mockups: `plans/web-manager/`.

## Architecture (option a)
- `host/web.c` (+ split files): HTTP + SSE thread in movy-host, started beside
  `testbus_start()` (host/main.c:139), off the audio core, port 7750, opt-in in
  prefs, PIN shown on the Move screen. No arbitrary JS (do not reuse UI_EVAL).
- Mailbox serviced on the UI tick (`ui_web_service` beside `ui_eval_service`,
  host/ui.c:112) → `src/brain/web-api.ts` applies a fixed op set through the
  Brain's own functions. The UI stays the single writer of ui-state.json
  (`brain`), setlists.json and devices.json (`safeWrite`).
- UI publishes a versioned snapshot on change; browser gets it via SSE.
- Edits to the playing song go through `schedArm`/`cueCancel` like `brainLoad`
  (live.ts:128). Web shows "editing on the Move" when the knob editor has it.

## Phases
1. Songs + setlists live (Set picker needs the engine set library list).
2. Presets per track: UI helper like `stepPreset` (schwung-preset-knob.ts) + list read.
3. Cues + devices.

## Tests
Pure ops in browser-test/logic/, C test for HTTP parser + PIN, perf test of UI
tick with a client attached, device gate: edit from phone while playing, zero
underruns in frame_stats.

## Requisitos añadidos (2026-12-09)
- **Solo escritorio**, no móvil: layout de varias columnas (biblioteca | canción | setlist), pensado para pantalla grande y ratón/teclado. Sin diseño responsive.
- **Lee todos los Sets de Movy en la Move** (biblioteca `/data/UserData/UserLibrary/Movy/`, `library.json` + `Sets/`), no solo el Set abierto, **y sus clips** (escenas, pistas, notas) para poder verlos y elegir escenas desde la web.
- **Editar setlists y songs** por completo. Un paso puede repetirse con **duraciones distintas** (ya soportado por `BrainSong.stepBars`; `web-api.ts` ya acepta `{scene, bars}` por paso; la UI web debe permitir editar compases por paso).

## Hallazgos de lectura de Sets y clips (investigación 2026-12-09)
- Biblioteca: `/data/UserData/UserLibrary/Movy/library.json` (`sets[]`: id `m`+base36(ms), name, created, clips, parent) + `Sets/<id>/` (`seq-state.json`, `chains.json`, `ui-state.json`, `versions.json`).
- `seq-state.json` es texto por líneas, no JSON: `bpm`, `sg` (canción), `tk <pista> <clip> <mute>`, `cl <pista> <slot> <len> <loop> <notas tick:gate:pitch:vel:step;…>` (PPQN 96), `cp …`. No hay nombres de clip; el color es fijo por pista (`src/seq/colors.ts`).
- El motor no expone los clips de un Set no abierto (`get_param("lib")` solo da id/clips/depth/name). **Decisión recomendada:** el host C lee `library.json` y `seq-state.json` con fopen (solo lectura; el motor escribe atómico), sin tocar Rust ni TS.
- Enlace: una canción de setlist = un Set (`setlists.json`, `songs[].uuid` = id de library.json). Las canciones Brain de un Set viven en `Sets/<id>/ui-state.json` → `brain`. Por tanto la web debe editar el `brain` por Set, y las setlists como listas de Sets (16 setlists × 32 canciones).
- Revisar `web-api.ts`: asumía un solo `brain` en el estado; hay que pasar a un `brain` por Set.

## Decisiones de diseño (2026-12-09, mockup `plans/web-manager/desktop/mock-desktop-v8.html`)
- **Setlist se llama LIVESET** en la UI (en código/API sigue `setlist`). Hasta 16 livesets, 32 canciones cada uno; cada liveset tiene nombre editable (≤16, mayúsculas), clonar, borrar con confirmación y duración total.
- **Sets**: pantalla fija de 32 pads (4×8) = los 32 Sets de la Move, un Set por pad, sin sub-sets (ignorar `parent` de `library.json`), sin reordenar. Cada Set tiene un color asignable (mismo que su pad). Columnas de la lista: POS, NAME, KEY, BPM, CLIPS.
- **Rejilla de clips**: 8 columnas = escenas, 16 filas = pistas, separadas cada 4 (una pantalla de pads de la Move). Cabecera de pista con módulo/preset leídos de `chains.json` (solo lectura).
- **Configuración de canción POR LIVESET (importante)**: un mismo Set puede estar en varios livesets con configuración distinta. Modelo: cada Set tiene su canción Brain por defecto (`ui-state.json` → `brain`); cada entrada de liveset referencia el Set (`uuid`) y guarda SOLO overrides (bpm, key, end, ramp, intro, bridge, transitionTo, macros, pasos con compases/presets). La web edita los overrides cuando se selecciona una canción dentro de un liveset y la config por defecto cuando se selecciona un Set en SETS. Implica ampliar `setlists.json` (`songs[].over`) y `web-api.ts` (ops `lsSongSet`, `lsSongReset`, …) y que el scheduler resuelva la config efectiva (Set default + overrides) al cargar la canción desde un liveset.
- **Presets por paso**: propuesta, requiere probar en la Move (cambio de preset sin cortes).

## DECISIÓN (2026-12-09): transición y rampa POR PASO
El usuario confirmó que Ramp, Bridge scene, Transition (destino) e Intro **no son de la canción ni del clip** (un clip es de una sola pista; el tempo y el cambio de escena son globales): son **por paso** de la canción, porque la misma escena puede repetirse con duraciones distintas y comportarse distinto en cada aparición.
Modelo propuesto: cada paso lleva una opción «al terminar este paso» = { rampa: compases de glide del BPM (0 = salto, def. 4), puente: escena que suena durante la rampa o «mantener la última», destino: siguiente paso (o siguiente canción del liveset si es el último) }. La intro es una escena inicial del liveset/Set (bucle al pulsar Play). Ya existen cues por escena (`tempo`: a = BPM, b = compases de rampa) que cubren el cambio de tempo con rampa al EMPEZAR una escena.
Pendiente: ampliar `BrainSong` (`stepEnd[]` paralelo a `order`/`stepBars`), `web-api.ts` (op `stepEnd`), `sched.ts` (resolver rampa/puente al cambiar de paso) y la UI (la tabla de pasos gana una columna/expansión «AL TERMINAR»). Mientras tanto el mockup mantiene RAMP/BRIDGE/TRANSITION TO a nivel de canción (y RAMP como «+4 BPM / 8 bars» y TRANSITION TO como desplegable, que NO existen en el modelo real: la rampa son N compases, el destino es siempre el siguiente).

## Pistas del Set: módulo + preset (IMPORTANTE, 2026-12-09)
Cada Set tiene hasta **16 pistas**; cada pista aloja un **módulo** (SYNTH, DRUM o SOUND/sampler) con un **preset** concreto, que puede ser **de fábrica (FACTORY)** o **propio (USER)**. La web debe mostrarlo y editarlo: panel «TRACKS · <Set>» en la columna Canción (2 columnas × 8 filas; tipo, módulo, preset, etiqueta F/USER; selector de módulo; selector de preset con grupos FACTORY/USER y «Save current as USER preset…»; pistas libres con «+ add module»). Las pistas pertenecen al **Set** (mismas en todos los livesets). Los presets por paso (propuesta) eligen del mismo catálogo. Fuente de datos real: `Sets/<id>/chains.json` (+ catálogo de módulos y presets de fábrica/usuario del motor); escribirlo requiere pasar por el motor/UI (la UI no escribe chains.json: lo escribe el motor), así que la edición web de módulo/preset necesita un comando de motor nuevo. Pendiente de investigar: cómo distinguir preset de fábrica y de usuario en cada módulo y cómo cambiarlos sin cortes con el Set sonando.

## BRIDGE on/off por paso (2026-12-09)
En vez de elegir una escena puente, cada paso lleva un interruptor BRIDGE on/off: ON = el tempo se desliza N compases (RAMP BARS) hacia lo siguiente; OFF = salto brusco. Una escena distinta durante la rampa se consigue añadiendo un paso normal. Pendiente de confirmar con el usuario que ésta es la intención («bridge» = transición con glide de tempo).

## Nombres de escena = partes de la canción (2026-12-09)
Las escenas 1-8 de cada Set se muestran con un nombre de parte (INTRO, VERSE, PRE, CHORUS, DROP, BREAK, BUILD, OUTRO, FILL…; ≤8 caracteres, mayúsculas) junto al número y el color. Son **del Set** (se reflejan en todos los livesets que lo usan) y editables en la cabecera de la rejilla de clips. **Hoy el Brain/motor no guarda nombres de escena** (`seq-state.json` no tiene nombres): hay que añadir un campo `sceneNames[8]` en el `ui-state.json` del Set (lo escribe la UI, no el motor) y exponerlo en la Move si se quiere verlo allí.

## Secciones por REPETICIONES (2026-12-09)
La tabla de la canción se llama **SECTIONS** (antes «steps»). Cada sección = una escena del Set + **número de repeticiones** (×N) del bucle de esa escena; la duración sale de repeticiones × longitud de bucle de la escena. Hoy el Brain guarda **compases por paso** (`stepBars`), así que en la implementación real: (1) calcular la longitud de bucle de cada escena (p. ej. el clip más largo de la escena, en compases, a partir de `seq-state.json` `cl … len_steps`), (2) convertir repeticiones ↔ compases al leer/escribir (`stepBars = repeticiones × loopBars`), (3) decidir qué pasa si cambian los clips de la escena (¿se conservan las repeticiones o los compases?). Se quitó la columna de presets por sección (queda solo el panel TRACKS). ON END por sección = [CUT | GLIDE] + compases de rampa.


**Drag & drop de clips MIDI (2026-12-11):** copiar/mover clips dentro del Set y exportar .mid; en la implementación real el seq-state.json lo escribe el motor, así que copiar/mover necesita un comando de motor nuevo (clip copy/move) y exportar .mid se genera en el navegador desde las notas leídas.
