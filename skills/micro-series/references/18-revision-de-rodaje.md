# Revisión de rodaje

**Cada clip se revisa SOLO al terminar de generarse** (desde el 24-12-2026), antes de dar su trabajo por
terminado: comprobaciones fijas (movimiento, voz cortada al final) y el modelo de visión frente al guion
(~0,14 $ por clip). Se ajusta con `production_settings.auto_take_review`: `"vision"` (por defecto), `"free"`
(solo las fijas, gratis) u `"off"`. La revisión queda en el plano (`take_reviews`) y la ves en el estado.

**El rodaje se para con un «retake».** Los clips de un episodio se generan de uno en uno y en orden
(1 → 2 → … → N, también al cambiar de escena; `production_settings.generation_order: "by_scene"` los hace en
orden solo dentro de cada escena, con las escenas en paralelo). Si la toma de un plano pide rehacerse, el
siguiente NO se envía: su trabajo falla con «Escena parada: el plano N no pasó la revisión de toma (…)», y los
que van detrás se cancelan. Lo mismo si el anterior está pendiente de rehacer (`clip_stale`): «Escena parada:
el plano N está pendiente de rehacer». No se genera encima de un plano malo ni desfasado. Qué haces:
- Cuéntale al usuario los hallazgos y propón el arreglo en el guion del plano (update_shot) y su regeneración
  con su coste. Nunca regeneres por tu cuenta.
- Si el usuario da la toma por buena, apruébala (`approve_shots`): la aprobación desbloquea la escena. Luego
  vuelve a generar los planos que se pararon.

`review_take` sigue disponible para revisar a mano un clip (por ejemplo, uno anterior a esta revisión automática).

## Proceso

1. **Extracción de fotogramas:** inicio, cada tramo de la timeline (from), final.
2. **Voz cortada al final** (gratis): si en el último tercio de segundo sigue sonando la banda de voz y el
   clip tiene frases, la última se corta con el final (blocker `speech_cut`). Arreglo: un último tramo sin
   habla de al menos 1 s y el tramo de la frase del tamaño de la frase. Si el tramo de habla es mucho más
   largo que la frase, el modelo la estira hasta llenarlo.
3. **Detección de defectos de movimiento** (port de `detectar-defectos-movimiento.py`):
   - Saltos aislados (un fotograma cambia mucho más que sus vecinos)
   - Saltos periódicos cada N fotogramas (cost uras del generador entre bloques)
   - Tramos congelados (fotogramas idénticos ≥ 0,4 s)
4. **Revisión con modelo de visión:** fotogramas + guion → hallazgos:
   - Identidad de personajes (cara, pelo, ropa) vs. hojas de referencia
   - Acción del guion vs. lo que se ve en cada fotograma
   - Estados de continuidad (coronas puestas, armas envainadas…)
   - Texto visible que no debería aparecer (logos, watermarks)
   - Personajes u objetos duplicados

## Revisión punto por punto (planos con estado)

Si el plano tiene estado (`state`), la misma revisión de visión (sin llamada extra) recibe la lista de
comprobación del plano. Cada punto vuelve como ✔ o ✘ con el segundo del fallo y queda en
`take_reviews[].checklist`.
- **Bloquean** (✘ → «retake»): identidad, vestuario, accesorios, heridas, prohibiciones y **la vista** (qué
  queda delante y detrás desde la cámara y quién a cada lado, `view`). **Avisan**: distribución del decorado,
  manos, objetos y luz, salvo un fallo grave (otro objeto, otro decorado, una ventana o puerta que cambia de
  pared o desaparece, la noche se hace de día), que también bloquea. Una pieza pequeña que falta (una lupa,
  una taza) no obliga a rehacer la toma.
- **Tiempos:** una acción que ocurre pero hasta ~1,5 s antes o después de su tramo es un aviso. Bloquea si
  no ocurre, ocurre de otra manera o rompe la historia (alguien que tenía que entrar ya está dentro).
- Un punto que el revisor no contesta queda **sin comprobar** (no cuenta como bien): sale un aviso con la
  lista y la toma queda, como mucho, «aceptable con notas». Míralo en el clip.
- `review_take` y el aviso automático al terminar el lote te dan el informe así:

  ```
  Clip 12 · RECHAZADO
  ✔ Identidad de @elian   ✔ Vestuario de @elian   ✘ @elian: gafas negras, puestas (desaparecen en 4,2 s)
  ```

  más «Otros hallazgos» y «Correcciones propuestas». Enséñaselo al usuario tal cual y propón repetir solo
  ese plano con su coste.

## Veredicto

- **ok:** todo bien, montar el episodio.
- **retake:** hay bloqueadores, regenerar (máx. 3 intentos por plano). Si el clip está **aprobado** por el
  usuario, no lo rehagas: cuéntale lo que has visto y pregúntale (rehacerlo le quita la aprobación).
- **accept_with_notes:** usable pero con advertencias menores.

## Límites

Máximo 3 intentos por plano. Al 3.º intento fallido, el sistema genera un diagnóstico (causa probable y qué cambiar) y la decisión pasa al usuario: regenerar con cambios mayores (prompt, referencias, modelo, duración) o aceptar con notas.

## Tabla de diagnóstico (3.º intento fallido)

| Lo que falla | Causa probable | Qué cambiar |
|---|---|---|
| Defectos de movimiento (saltos, congelaciones) | Modelo o duración inadecuados para esta acción | Otro modelo, duración más corta o acción más simple |
| Identidad del personaje cambia | Hoja de referencia insuficiente o modelo no la respeta | Regenera la hoja (neutra, sin objetos) o cambia de modelo |
| Objetos/personas duplicados | La descripción o las hojas piden el objeto que se duplica | Descripción más simple, hoja neutra (sin objetos), o dividir el plano |
| Acción no cumplida | Fotograma inicial inadecuado (personaje ya sentado cuando debe entrar) o acción demasiado compleja | Ajustar fotograma inicial, simplificar la acción o dividir el plano |
| Estados de continuidad no respetados | Modelo no interpreta los estados o fotograma del anterior no coincide | Verificar continuity_check o regenerar el plano anterior |
| Texto visible que no debería | Modelo añade logotipos o texto ilegible | Otro modelo o añadir «no logos, no text» al negative_prompt |

## Coste

~2-5 ¢ por revisión (modelo de visión con 2-6 fotogramas + hojas de referencia). La revisión NO regenera el clip: solo lo analiza. Si el veredicto es "retake", usar `generate_shot` (mismo shot_id) para el siguiente intento.

## Cuándo revisar

- **Obligatorio:** nunca. Es opcional.
- **Recomendado:** clips clave (gancho, revelación, acción compleja), primer clip de una escena nueva, cuando haya dudas sobre el resultado.
- **NO recomendado:** clips sencillos (plano de situación sin personajes, primer plano estático con diálogo corto).

El Director decide según el contexto. Si el usuario pide revisar todos los clips de un episodio, hazlo; si no lo pide, solo revisa los que merezcan atención.
