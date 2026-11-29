**Español** | [English](BRAIN.en.md)

# Brain de Movy: canciones en directo

## Qué es el Brain

El Brain es la capa de directo de Movy. Con tus **escenas** montas **canciones**. Después Movy las toca una tras otra, así que no tienes que tocar el Move entre secciones. Mientras suena una sección, las **cues** pueden enviar MIDI a tu equipo (sintes, pedales, cajas de ritmos).

También puedes encadenar canciones en una **setlist** y tocar un concierto entero.

## Entrar y salir del modo Live

Pulsa **Shift + Step 4**. Vuelve a pulsarlo para salir.

## La pantalla Live

![Pantalla Live](../assets/brain_live.png)

![Pantalla Live en la escena de intro, esperando a que empieces.](../assets/brain_intro.png)

- **Línea grande:** el nombre de la canción. Debajo, el BPM y la tonalidad (KEY).
- **Debajo:** la escena actual, el paso como `x/total`, una barra de progreso con los compases que quedan, y lo que viene después (la siguiente sección o la siguiente canción).
- **Fila inferior:** el modo de final de la canción (STOP, NEXT o RAMP) y tres indicadores: **1 HOLD**, **2 SKIP** y **ARM**.

## Canciones, escenas y pasos

Una **escena** es una parte de tu música (estrofa, estribillo, redoble...). Un **paso** es una escena que suena durante un número de compases (BARS). Cuando acaban los compases, la canción pasa al siguiente paso.

Una canción puede ser cualquier lista de escenas, en cualquier orden y con repeticiones. Puede tener hasta unos 128 pasos.

Ejemplo (BARS = 8):

| Paso | Escena | Dura |
|------|--------|------|
| 1 | Intro | 8 compases |
| 2 | Estrofa | 8 compases |
| 3 | Estribillo | 8 compases |
| 4 | Estrofa | 8 compases |
| 5 | Estribillo | 8 compases |
| 6 | Puente | 8 compases |

Puedes cambiar los compases de cada paso en la página SEQUENCE.

## El editor de canciones

![La lista de canciones del Set.](../assets/brain_songs.png)

Un clic en el jog en la pantalla Live abre **SETLISTS**. Las canciones del Set abierto están en la fila **[THIS SET]**. Abre una canción para editarla.

- **[NEW]** crea una canción.
- **Capture** renombra la canción seleccionada.
- **+ / -** (flechas Arriba / Abajo) mueven la canción un puesto antes o después.
- **Delete**, pulsado dos veces, la borra.
- **Back** sube un nivel.
- La fila **[DEVICES]** abre la lista de dispositivos.

Una canción tiene tres páginas. Gira el jog para cambiar de página. Cada página tiene ocho knobs, de K1 a K8.

**Página 1**

![Los ocho knobs de la página 1 (K1 a K8), tal como se ven en el Move.](../assets/brain_song_edit.png)

| Knob | Qué ves | Qué significa |
|---|---|---|
| K1 KEY | `F#M` | La canción está en fa# menor. Solo informativo: no se transpone nada. |
| K2 STEPS | `12` | La canción tiene 12 pasos (secciones). Clic en el jog para editarlos. |
| K3 BARS | `8` | Cada paso dura 8 compases antes de pasar al siguiente. |
| K4 END | `RAMP` | Al terminar la canción, hace una rampa hacia la siguiente. Otros valores: STOP, NEXT. |
| K5 RAMP BARS | `4` | Esa rampa dura 4 compases. |
| K6 BRIDGE | `6` | La escena que suena durante la rampa: la escena 6 (LAST mantiene la escena del último paso). |
| K7 INTRO | `1` | La escena que se repite desde Play hasta que empieza la primera canción: la escena 1 (común a todo el Set). |
| K8 BPM | `124.5` | El tempo de la canción. Mantén Shift al girar K8 para pasos de 0,1. |

Gira un knob para cambiar su valor; tócalo para ver su nombre resaltado.

**Página 2**

![Página 2: la escena de relleno (FILL).](../assets/brain_fill_page.png)

- **K1 FILL:** la escena de relleno (la usa el pad FILL).

**Página 3: macros**

![Página 3: los macros (un CC por knob).](../assets/brain_macros.png)

Cada knob envía un número de CC. **Shift + knob** elige a qué dispositivo va. En modo Live, los knobs 1 a 8 envían esos CC por el canal de ese dispositivo. Las macros se guardan con cada canción.

Consejo: algunos knobs necesitan varios clics por paso. END necesita 6, KEY, BRIDGE e INTRO necesitan 4, y BARS necesita 2.

## La página SEQUENCE

![La página SEQUENCE: los pasos de la canción.](../assets/brain_seq.png)

Un clic en el jog sobre **K2 STEPS** abre la lista de pasos.

- Un **pad de escena** (fila inferior) añade un paso.
- **K1** mueve el paso seleccionado.
- **K2** cambia sus compases.
- **Delete** lo elimina.

## Setlists (conciertos)

![La lista de setlists.](../assets/brain_setlists.png)

![Las canciones de una setlist, con BPM y tonalidad.](../assets/brain_setlist_songs.png)

![Elegir un Set de tu biblioteca con [ADD].](../assets/brain_setlist_pick.png)

Una **setlist** es un concierto: una lista de Sets de Movy, con una canción por Set. La primera canción del Brain de cada Set aporta las escenas, el BPM, la tonalidad y el modo de final.

Un clic en el jog en la pantalla Live abre **SETLISTS**. Se guardan de forma global en `setlists.json`. La última setlist que abriste es la activa.

- **[NEW]** crea una setlist. **Capture** la renombra. **Delete** dos veces la borra. **Copy** (el botón de duplicar de la página de Sets) la duplica. **+ / -** reordenan.
- Haz clic en una setlist para ver sus canciones, cada una con su BPM y tonalidad. **[ADD]** elige un Set de tu lista de Sets. **Delete** quita una canción. **+ / -** reordenan. Un clic abre el editor de canciones de ese Set.
- **[THIS SET]** es la lista de canciones del Set abierto. **[DEVICES]** es la lista de dispositivos.

### Tocar un concierto

![Una canción armada (ARM SONG 2) entrará cuando acabe la actual.](../assets/brain_armed.png)

1. Pulsa **Play**. La escena de intro de la canción se repite hasta que estés listo.
2. Con una setlist activa, los **pads de la fila superior son sus canciones**. Hay 8 por página. Los pads 5 y 6 de la fila inferior cambian de página.
3. Pulsa un pad para **armar** una canción. Entra cuando acaba la actual. Si es de otro Set, empieza a cargarse al momento.
4. **Shift + pad** cambia en el **siguiente compás**, sin esperar al final.
5. Cuando una canción acaba con modo NEXT o RAMP, el siguiente Set se abre en el compás, a su propio tempo, y su canción empieza desde el paso 1. RAMP antes acelera o frena hasta el BPM de la siguiente canción.

Si la siguiente canción aún no ha cargado, Movy espera. Nunca corta la música.

## HOLD, SKIP y FILL

![Pantalla Live mientras suena el pad FILL.](../assets/brain_fill.png)

Mientras suena una canción, tres pads la dirigen:

- **Pad 1, HOLD:** mantiene la sección actual en bucle. La cuenta de compases se congela y se enciende el indicador **1 HOLD**. Púlsalo otra vez para soltar. Úsalo para alargar un estribillo cuando el público está arriba, para tocar algo encima o para hablar con el público.
- **Pad 2, SKIP:** salta a la siguiente sección en el próximo compás. Úsalo cuando una sección se hace larga. Púlsalo varias veces para saltar varias secciones.
- **Pad 3, FILL:** toca un compás de la escena de relleno de la canción (por ejemplo un redoble) y vuelve a tu sección sin perder la cuenta. Úsalo en el último compás antes de un cambio.

Ejemplo: al público le encanta la estrofa, así que pulsas **HOLD** para quedarte 8 compases más. Pulsas **FILL** para el redoble. Luego **HOLD** otra vez para soltar y entrar al estribillo. Si el estribillo se alarga, **SKIP** al puente.

## Modos de final

Qué pasa después del último paso:

- **STOP:** la canción se para.
- **NEXT:** empieza la siguiente canción.
- **RAMP:** el tempo cambia poco a poco durante RAMP BARS y sigue la siguiente canción.

## Cues

![Las cues de una escena.](../assets/brain_cues.png)

Una **cue** envía MIDI cuando empieza una sección.

1. **Shift + pad de escena** abre las cues de esa sección.
2. **[ADD]** crea una cue.
3. **K1** elige el tipo: **PC** (cambio de programa, con bank select), **CC**, **mute** o **tempo**.
4. **K2 a K5** rellenan los campos de ese tipo.

Cada cue sale un poco antes, según el tiempo de antelación (lead) del dispositivo que la recibe.

## Dispositivos

![La lista de dispositivos.](../assets/brain_devices.png)

La página **[DEVICES]** lista los dispositivos MIDI a los que Movy puede enviar (hasta 16). La lista está a la derecha. Los ajustes del dispositivo seleccionado están a la izquierda.

El jog selecciona un dispositivo. **[ADD]** añade uno. **Delete** lo quita. **Capture** lo renombra.

| Knob | Ajuste |
|------|--------|
| K1 CH | Canal MIDI. |
| K2 CLOCK | ON: le llegan el reloj MIDI y el Start/Stop. |
| K3 LEAD | Con cuántos ms de antelación se envían sus cues. |
| K4 PC | ON: acepta cambios de programa. |

La lista se guarda en `devices.json`. Es global, así que te acompaña en todos los Sets. Dos dispositivos pueden compartir canal, y suenan los dos. Movy envía reloj y Start/Stop siempre que algún dispositivo tenga CLOCK en ON.

## Pánico

Mantén pulsados los dos últimos pads de la fila inferior (rojos) durante medio segundo. Movy envía All Notes Off y All Sound Off por los 16 canales y se detiene.

## Referencia rápida

| Control | Acción |
|---------|--------|
| Shift + Step 4 | Entrar / salir del modo Live |
| Play | Arrancar la canción (suena la intro en bucle) |
| Clic en el jog (pantalla Live) | Abrir SETLISTS |
| Pad de la fila superior | Armar una canción (entra cuando acaba la actual) |
| Shift + pad de la fila superior | Cambiar de canción en el siguiente compás |
| Pads inferiores 5 / 6 | Página anterior / siguiente de canciones de la setlist |
| Pad 1 HOLD | Mantener en bucle la sección actual |
| Pad 2 SKIP | Saltar a la siguiente sección |
| Pad 3 FILL | Tocar un compás de la escena de relleno |
| Shift + pad de escena | Abrir las cues de esa sección |
| Dos últimos pads inferiores (0,5 s) | Pánico |
| Shift + K8 | BPM en pasos de 0,1 |
| Capture / Delete / + - / Back | Renombrar / borrar (pulsar dos veces) / reordenar / subir de nivel |
