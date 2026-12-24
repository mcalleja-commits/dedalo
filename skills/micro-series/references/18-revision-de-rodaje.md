# Revisión de rodaje

**Cada clip se revisa SOLO al terminar de generarse** (desde el 24-12-2026), antes de dar su trabajo por
terminado: comprobaciones fijas (movimiento, voz cortada al final) y el modelo de visión frente al guion
(~0,14 $ por clip). Se ajusta con `production_settings.auto_take_review`: `"vision"` (por defecto), `"free"`
(solo las fijas, gratis) u `"off"`. La revisión queda en el plano (`take_reviews`) y la ves en el estado.

**La escena se para con un «retake».** Los planos de una misma escena se generan en orden (las escenas
distintas, en paralelo). Si la toma de un plano pide rehacerse, el siguiente de su escena NO se envía:
su trabajo falla con «Escena parada: el plano N no pasó la revisión de toma (…)». No se genera encima de un
plano malo. Qué haces:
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
