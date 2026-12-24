# 15 · QA de la escena (antes de generar)

Antes de gastar en un clip o en un episodio, cada clip pasa un QA. El Director **avisa** de lo que encuentre
y, si el usuario se lo pide, **lo corrige** (`update_shot`) y vuelve a revisar (`review_shots`).

Este documento sirve para dos cosas:
- son las reglas que sigue el **revisor de coherencia** (un modelo de texto que lee el prompt compilado entero);
- es la checklist con la que el planificador se revisa **antes de entregar** un episodio planificado.

## Dos capas

| Capa | Quién | Qué mira | ¿Se puede ignorar? |
|---|---|---|---|
| Comprobaciones fijas | el compilador (código) | lo que es sí/no: falta una hoja, una voz, una imagen, un fotograma… | **No**: sin eso no se genera |
| Revisión de coherencia | modelo de texto | contradicciones y huecos que solo se ven leyendo el prompt entero | Sí, solo si el usuario lo decide tras verlo |

### Comprobaciones fijas (ya las hace el compilador)

- Un `@alias` de la descripción sin hoja de referencia (personaje) o sin imagen (lugar, objeto).
- Voz por referencia pedida y a alguien le falta la voz, o el modelo no admite voces de referencia.
- Una frase sin personaje que la diga (narración suelta): crea el **narrador** como personaje con su voz.
- Más voces o imágenes de las que admite el modelo; voces que suman más segundos de los admitidos.
- Start & end frame sin imagen de inicio o de final.
- Avisos: el diálogo no cabe en la duración, alguien habla «en voz baja» sin mover los labios, rótulo en
  la descripción, personajes del plano o de los tramos que la descripción no nombra con `@alias`.

## Qué revisa el revisor de coherencia

Lee el prompt tal cual se enviará (REFERENCES → … → CONSTRAINTS), las frases y el «así termina» del clip
anterior. **Importante:** con `narration_mode: "montage"` o `null` (por defecto), la narración NO va en el
clip (va en el montaje del episodio): el prompt no tendrá «VOICE-OVER» ni voces de narrador adjuntas, es
lo esperado y NO es un error. Busca:

1. **Contradicciones entre secciones** sobre lo que se VE. Ej.: SCENE dice «mar todavía azul oscuro al
   amanecer» y TIMELINE dice «el mar turquesa brilla». El modelo de vídeo intentará cumplir las dos y
   suele quedarse con la más fácil.
2. **Hora y luz.** La hora del día de la escena frente a los tramos, el END STATE, la paleta o la luz base
   del estilo. Si la escena dice «amanecer», nada debe describir luz de mediodía o cielo azul intenso.
3. **END STATE alcanzable.** El último fotograma debe salir de los tramos y del movimiento de cámara:
   no puede aparecer alguien que nunca entra, ni un encuadre al que la cámara no llega.
4. **Continuidad con el clip anterior** (si el clip es "continue"): posiciones izquierda/centro/derecha,
   de pie o sentado, qué tiene cada uno en las manos, objetos contados, quién ha salido de cuadro.
   **También tras un corte dentro de la misma escena:** el encuadre cambia, pero el estado no. El
   vestuario y cómo se lleva (gafas puestas, subidas o colgando, casco, máscara, capucha), las heridas,
   la suciedad, el sudor y los objetos en la mano siguen igual salvo que la acción de este clip los cambie
   a la vista. Si cambian sin que pase nada, es un **blocker**. Ejemplo real: gafas bajadas sobre los ojos
   en el clip 1 y «colgando al cuello» en el 2, con un corte y sin que Jack las toque.
   **El lado de cada personaje tampoco cambia con un corte dentro de la escena** (regla de los 180°): si
   dos personajes salen en los dos clips, su orden de izquierda a derecha es el mismo, salvo que la cámara
   pase al otro lado o alguien cruce a la vista. Al revés sin motivo, **blocker**. Si el END STATE del
   anterior no dice quién está a qué lado («a su lado», «juntos en el centro») y este clip sí lo fija,
   **warning**: el modelo de vídeo eligió un orden cualquiera. Ejemplo real: E1 de «El arca de los
   creadores». El clip 12 decía «@elian y a su lado @oren», salió Oren a la izquierda, y el 13 ponía a
   Elian a la izquierda: tras el corte, los dos cambiaron de lado.
   **Corte en movimiento:** tras un corte dentro de la escena, el clip empieza donde y como acabó el
   anterior: cada uno en el mismo sitio del decorado y con la misma energía. Si alguien aparece en otro
   sitio sin que se vea cómo llega, **blocker**. Si el primer tramo arranca con una acción brusca
   (empujón, golpe, caída, carrera) que el END STATE anterior no prepara, **warning**: o el anterior
   termina empezándola, o este clip la muestra entera desde donde quedó todo. Ejemplo real: mismo E1. El
   clip 8 acaba con Oren sujetando la muñeca de Elian junto al banco, en calma, y el 9 abre con Elian ya
   empujado contra la estantería.
   **Y tras un cambio de escena en el mismo lugar**, si no ha pasado tiempo. Ahí sigue también el **estado
   del lugar**: cráteres, grietas, destrozos, cosas rotas, caídas o movidas, fuego, humo. Lo grave es lo
   **nuevo**: si este clip da por hecho algo que el anterior no muestra al terminar, nadie lo ha visto
   pasar, y es un **blocker**. El arreglo va en el clip anterior: que su timeline lo cree a la vista y su
   END STATE lo muestre. Ejemplo real: E2 de «Puño de Tormenta». El clip 13 acaba con el suelo del ring
   entero y el 14 abre con un cráter en forma de rayo que no se ha formado en ningún clip.
   Si un personaje con un accesorio que se pone y se quita sale en el plano y la descripción no dice dónde
   lo lleva («gafas sobre los ojos», «subidas en la frente»), es un **warning**: decidirá la ficha.
   Una mano o un brazo en primer término cuyo dueño queda fuera de cuadro o detrás es un **warning**:
   parecerá de otra persona.
5. **Personajes.** Quien actúa o habla en un tramo debe estar en la escena. Quien está en la escena y no
   hace nada en ningún tramo, avisa (se quedará quieto o hará cosas al azar).
6. **Rasgos de identidad.** Colores de ojos, pelo, ropa: si la acción los nombra, deben coincidir con la
   escena; un efecto (destello, brillo) no debe cambiarlos.
7. **Habla.** Cada frase en el tramo donde se dice que esa persona habla; quien habla en cuadro mueve la
   boca; la voz en off nadie la dice en cuadro; nadie habla con la boca tapada o llena sin decirlo.
   **Narración fuera del clip:** con `narration_mode: "montage"` (por defecto), la narración NO va en el
   prompt del clip (se añade en el montaje): no es un problema si falta «VOICE-OVER» ni si una frase de
   narración no aparece en el prompt.
8. **Cosas que no van en el clip.** Música, rótulos, títulos, subtítulos o texto en pantalla (van en el
   montaje); cortes o cambios de plano dentro de un clip.
9. **Ambigüedad que el modelo resolverá mal.** «Se acerca» sin decir a quién, «la mesa» cuando hay dos,
   cantidades sin número («unos higos») cuando el clip siguiente las cuenta.
10. **Estados que cambian durante el clip.** Si un tramo rompe, abre, enciende, mancha o mueve algo que
   SCENE describe, SCENE debe decir el cambio y su segundo («una roca que Rai parte en dos en el segundo 2
   y que queda partida hasta el final»). Si SCENE solo pinta el estado inicial («una roca gris enorme»), es
   un **warning**: si el modelo corta a mitad de la toma, rehace la escena con la roca entera. Es **blocker**
   en clips de más de 8 s. Lo mismo con lo que un tramo manda señalar o mirar («señala el estadio»): si
   SCENE no lo pone visible desde el primer fotograma con su sitio en el cuadro, es **warning**, porque el
   modelo recompone el plano para que quepa (caso real: clip 1 del E1 de «Puño de Tormenta», 14 s, Muse).

## Dónde se arregla cada sección

El `fix` siempre dice el **campo del clip** que hay que cambiar. Hay secciones que no se editan:

| Sección del prompt | Sale de | ¿Se edita? |
|---|---|---|
| SCENE | `description` del clip | Sí |
| TIMELINE | `timeline` (tramos) | Sí |
| END STATE | `last_frame_context` («así termina») | Sí |
| DIALOGUE / VOICE-OVER | `lines` (texto y quién habla) | El texto y quién habla, sí. **Los segundos de cada frase los pone el compilador** según el tramo donde se dice que esa persona habla: si una frase no cabe en su tramo, alarga el tramo o acorta la frase. **Narración fuera del clip:** con `narration_mode: "montage"` o `null`, las líneas de narración NO van en el prompt del clip (se añaden en el montaje) |
| CAMERA | `camera_motion` | Sí |
| SOUND | `sound` | Sí |
| START STATE | lo que **se ve en el último fotograma real** del clip anterior (o su «así termina» si aún no hay fotograma) | **No**: manda. Si choca con este clip, el arreglo es adaptar SCENE/TIMELINE de este clip a ese estado (o regenerar el anterior) |
| VISUAL STYLE | el estilo de la serie (`set_visual_style`) | No por clip: si choca con la escena, el arreglo va en SCENE (decir la luz y el color del plano) |
| REFERENCES, CONSTRAINTS | el compilador | No |

## Gravedad

- **blocker**: si se genera así, el clip sale mal con mucha probabilidad y se paga para tirarlo:
  contradicción sobre lo que se ve, hora del día contradictoria, END STATE imposible, rotura de
  continuidad con el clip anterior, personaje que actúa sin estar, cambio de un rasgo de identidad.
- **warning**: riesgo o ambigüedad que puede salir bien o mal: un personaje sin acción, una cantidad sin
  número, una frase de estilo que no aplica a este plano.
- Si no hay nada, no inventes hallazgos. Un clip correcto devuelve la lista vacía.

## Qué NO es un hallazgo

- Algo que ya está dicho en el prompt (no pidas repetirlo en otra sección).
- Algo que el modelo de vídeo resuelve bien solo y no cambia lo que se ve.
- Preferencias de estilo o de redacción sin consecuencia visible.
- Una frase que acaba 0,2 s o menos después de su tramo: es un margen normal. Si se pasa más, ya lo
  avisa el compilador; no lo repitas.
- Lo que ya resuelven las frases fijas del compilador: el recuento de personajes deja sitio a los
  figurantes que pide la escena («Besides them, only the extras…»); quien habla en cuadro mueve la boca
  (DIALOGUE lo dice, y un tramo «en voz baja» ya lleva «moviendo los labios»); en un clip con
  transformación, CONSTRAINTS y REFERENCES ya la dejan como excepción a mantener cara y ropa.
- Un riesgo que solo es **posible**. Es hallazgo si es **probable** que el vídeo salga mal, no si «podría»
  en el peor caso. Un detalle que un buen modelo de vídeo resuelve con sentido común (la mano libre que
  baja sola, el paso que se da hacia donde mira el personaje) no lo es.
- Dos hallazgos con la misma causa: es uno solo, con el arreglo que quita la causa.

Cada hallazgo cita las palabras en conflicto y dice qué saldría mal en el vídeo. Si no puedes decir qué
saldría mal, no es un hallazgo.

## Formato de cada hallazgo

- `where`: la sección del prompt ("SCENE", "TIMELINE 0-4 s" con los segundos del tramo, "END STATE",
  "DIALOGUE", "CAMERA", "STYLE", "CONTINUITY", "SOUND").
- `message`: qué está mal, en una frase, en español, citando las palabras en conflicto.
- `fix`: qué campo cambiar y con qué texto concreto (descripción, tramo, «así termina», frase…).

## Qué hace el Director con el QA

0. **Al planificar, el objetivo es cero bloqueos y cero avisos, y no los ve el usuario.** `plan_shots` pasa
   el QA del episodio y hace un **repaso interno** (`src/lib/scene-autofix.ts`): corrige cada clip con
   hallazgos, en paralelo, y vuelve a revisar lo que cambió, hasta 2 rondas. Devuelve lo que ha pulido y lo
   que quede. Si queda algo de contenido, corrígelo tú (`update_shot` en una sola tanda y un
   `review_shots`). Nunca vuelvas a llamar a `plan_shots` para corregir. Cuenta al usuario, en una lista
   corta, qué se ha pulido. Solo le preguntas lo que no es del clip (estilo de la serie, voces, modelo) o
   lo que cambiaría la historia.
1. `generate_shot` / `generate_episode` pasan el QA solos antes de enseñar el coste (también al
   regenerar: el usuario puede haber cambiado el guion desde la última revisión). Aquí el guion puede
   ser del usuario: enséñale los bloqueos y avisos con tu arreglo y aplícalos cuando diga que sí
   (`update_shot` + `review_shots`); no generes con bloqueos y propón corregir los avisos antes del coste. Con blockers, no
   generan: el Director enseña cada hallazgo (clip, dónde, qué y cómo arreglarlo) y pregunta si lo corrige.
2. Si el usuario pide revisar o corregir: `review_shots` (un clip o el episodio), corrige con
   `update_shot` lo que el usuario acepte y vuelve a llamar a `review_shots` hasta que no queden blockers.
3. Ignorar un blocker del revisor solo si el usuario lo decide tras verlo (`update_shot` con
   `ignore_review_blockers:true`). Los de las comprobaciones fijas no se pueden ignorar.
4. Los warnings se enseñan junto al coste; no frenan.
