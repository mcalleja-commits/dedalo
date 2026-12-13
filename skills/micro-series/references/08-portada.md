# Paso 8 · Portada

## Objetivo

Crear el **key art** de la serie: la imagen que la identifica en el catálogo, en el enlace compartido y
en redes. Estilo póster de plataforma de streaming, con los personajes reales de la serie.

## Abrir el paso

Pregunta con `present_options`:

- «Tengo una idea para la portada» → pídele que la describa (escena, quién sale, qué emoción).
- «Propónmela tú»

## Cómo se compone

1. **Concepto.** Si el usuario la ha descrito, conviértela en prompt. Si te la delega, propón
   **un concepto en una frase** que concentre el secreto de la serie sin revelar la verdad (p. ej.
   *"José Agustín de espaldas en el bosque de noche; detrás, entre los árboles, una silueta con su
   misma cara"*). Si dudas entre dos conceptos, ofrécelos con `present_options`.
2. **Composición del póster:**
   - Formato **vertical 9:16** (aunque la serie sea 16:9: la portada se usa en catálogo y móvil).
   - **Protagonista en primer plano**, reconocible. Uno o dos secundarios como mucho.
   - Una imagen con **un conflicto visible**, no un retrato posado.
   - **Espacio libre arriba o abajo** para el título.
   - Luz, paleta y acabado del **estilo visual** de la serie.
   - **Sin texto** en la imagen: el título lo pone la plataforma encima. Los modelos escriben mal las
     letras.
3. **Generación** (`generate_cover`): ImageToImage con las **hojas de referencia de los personajes**
   que aparecen, para que las caras sean las reales. Cuesta dinero: pide aprobación con el importe.
4. **Muéstrasela al usuario** y pide confirmación: «Me gusta» · «Otra variante» · «Quiero cambiar algo».
5. Al aprobarla, guárdala como portada de la serie (`set_cover`).

Si los personajes aún no tienen hoja de referencia, avisa: la portada puede generarse solo desde el
guion, pero las caras no serán las de la serie. Recomienda generar antes las hojas.

## Errores típicos

- Pedir texto o título dentro de la imagen.
- Una portada que revela la verdad final.
- Caras inventadas porque no se usaron las hojas de referencia.
- Dar la portada por buena sin que el usuario la haya visto.

## Cierre del paso

Con la portada aprobada, el asistente está completo. Díselo al usuario y propón empezar la
producción del episodio 1 (`09-planificacion-clips.md`).
