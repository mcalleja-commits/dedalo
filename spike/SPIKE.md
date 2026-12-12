# Dédalo — Spike de de-risk de vídeo (Fase 0)

> Objetivo: responder CON DATOS REALES si podemos generar microdrama vertical
> (9:16, 8s/plano), con el **mismo personaje** plano a plano, lo bastante bueno
> y lo bastante barato para que la unidad económica tenga sentido.
> NO es producir una obra: es medir consistencia, coste, reintentos y tiempo.

## Hipótesis a validar
1. **Consistencia de personaje**: Lucía/Adrián se reconocen como la misma persona
   en los 5 planos del grafo.
2. **Coste real por plano** (y por "nodo mirable" tras reintentos).
3. **Tasa de reintentos**: cuántas generaciones tiramos hasta una válida.
4. **Tiempo** de generación por plano (vídeo es asíncrono).
5. **Interactividad**: que el grafo (1 decisión → 2 ramas → 2 finales) se arma y navega.

## Cadena de producción a probar (todo dentro de Vulcano)
```
gpt-image-2 TextToImage   → ficha base de cada personaje (retrato vertical neutro)
gpt-image-2 ImageToImage  → primer fotograma de cada escena, desde la ficha base
                            (esto es lo que ancla la identidad plano a plano)
Veo 3.1 ImageToVideo      → anima cada escena desde su fotograma (9:16, 8s, audio nativo)
```

## Matriz de modelos del spike
| Uso | Modelo | Por qué |
|---|---|---|
| Fichas + primer fotograma | `gpt_image_2` (high/medium) | ImageToImage para misma identidad |
| Vídeo principal (5 planos) | `veo_3_fast` ($0.15/s) | mejor calidad/precio |
| Comparativa calidad (2 planos) | `veo_3` ($0.40/s) | techo de calidad |
| Comparativa barata (2 planos) | `grok_imagine_video_15` ($0.08/s) | suelo de coste |

## Presupuesto estimado (USD, gasto real auditado en Vulcano)
| Partida | Cálculo | Coste |
|---|---|---|
| Fichas e primeros fotogramas | ~8 img gpt-image-2 (mix high/medium) + reintentos | ~$3 |
| Veo Fast, 5 planos | 5 × 8s × $0.15 + ~1.5x reintentos | ~$9 |
| Veo Standard, 2 planos | 2 × 8s × $0.40 | ~$6.4 |
| Grok, 2 planos | 2 × 8s × $0.08 | ~$1.3 |
| **Total objetivo** | | **~$20–30** |

Tope duro del spike: **$40**. Si se alcanza sin resultado válido, es en sí un hallazgo.

## Protocolo
1. Generar fichas base Lucía y Adrián (gpt-image-2).
2. Generar primer fotograma de cada uno de los 5 nodos (ImageToImage desde ficha).
3. Veo Fast ImageToVideo de los 5 nodos.
4. Repetir N1 y Final A en Veo Standard y en Grok (comparativa).
5. Registrar por plano: modelo, coste, intentos, tiempo, URL CDN, veredicto de consistencia.
6. Montar un grafo navegable mínimo (puede ser un HTML estático con los vídeos) para
   sentir la interactividad.

## Registro de resultados (ejecutado 2026-12-07)

### Imágenes (gpt-image-2)
- Fichas base Lucía/Adrián: calidad alta, hiperrealistas, coherentes con la biblia. $0.30 c/u.
- 5 fotogramas de escena (ImageToImage desde ficha base): **identidad preservada de forma
  excelente** en las 5 escenas. $0.075 c/u (medium).
- Rehechos 5 fotogramas con vestuario recatado (cuello alto) para intentar pasar moderación Veo.
- **Consistencia de personaje a nivel de imagen: 5/5.** Es el hallazgo clave y sale verde.

### Vídeo (ImageToVideo 9:16, 8s, con audio)
| Nodo | Veo 3.1 Fast | Grok Imagine 1.5 |
|---|---|---|
| N1 | ✅ (2º intento, recatado) $1.20 | ✅ $0.64 |
| N2A | ❌ moderación (x2) | ✅ $0.64 |
| N2B | ❌ moderación (x2) | ✅ $0.64 |
| Final A | ✅ $1.20 (orig) + $1.20 (recatado) | ✅ $0.64 |
| Final B | ❌ moderación (x2) | ✅ $0.64 |

- **Identidad preservada al animar**: sí, tanto en Veo como en Grok (verificado en fotograma póster).
- **Audio**: todos los clips llevan pista AAC estéreo. Veo = audio nativo 256 kbps; Grok ~128 kbps.
  El diálogo hablado del modelo NO sigue el guion español → en producción se silencia y se
  sustituye por voz controlada (ElevenLabs / TTS Vulcano) + música.
- **Moderación Veo/Vertex**: BLOQUEANTE y errática. 8 de 11 intentos de Veo rechazados por
  "input image violates Vertex AI usage guidelines", incluso con vestuario recatado y mujer sola,
  sin contenido explícito. Grok no bloqueó ninguno de 6. Veo no cobra los bloqueados.
- **Tiempo**: imágenes ~20-40s; vídeo ~1-3 min por clip.
- **Coste total del spike**: ~$10 USD (de $40 de tope). Imágenes ~$2.4; Veo cobrado $3.6; Grok $3.8.

### Set final entregado
- Microdrama interactivo completo (5 nodos, 1 decisión, 2 finales) en Grok, vestuario coherente.
- Comparativa Veo vs Grok en N1 y Final A.
- Reproductor navegable: `index.html`.

## Gate de decisión → **VERDE (con condición de proveedor)**
- Consistencia de personaje ✅ (5/5 en imagen, preservada en vídeo). Era el riesgo nº1: superado.
- Coste/nodo ✅ muy por debajo del umbral ($0.64 Grok / $1.20 Veo por clip de 8s; fotograma $0.075).
- **Condición**: Veo vía Vertex es un riesgo de moderación para el género romántico/drama
  (bloquea ~70% de inputs). Decisión de producto: **motor principal Grok (fiable y barato),
  Veo como opción premium con lógica de reintento + fallback automático a otro proveedor**.
  La abstracción `VideoProvider` es, por tanto, obligatoria desde el día uno.
- Siguiente paso: Fase 1 (estudio narrativo con Claude) sobre esta base validada.

## Test de audio / voz / lip-sync (añadido 2026-12-08)
- **Voz TTS español**: `google/gemini-3-1-tts` (validated) generó audio ES ($0.0019) pero el MCP
  devolvió 320 bytes no reproducibles → salida no usable por esta vía. **ElevenLabs** pide un
  parámetro `[model]` que el MCP no expone → no ejecutable end-to-end por el MCP.
- **Lip-sync / avatar hablante**: `pruna/p-video-avatar` (ImageToVideo vía wiroai) SÍ funcionó:
  `avatar_lucia.mp4`, 768×1152 vertical, 29s, con voz (TTS interna del modelo), **identidad
  preservada y boca animada hablando**. Coste $0.73. Pegas: lento (~10 min), ignoró
  `duration_seconds` (29s en vez de 8), voz/guion NO controlables (hace su propia TTS; el MCP no
  expone campo de audio de entrada para inyectar nuestra voz).
- **Re-test lip-sync con Sálvora (2026-12-08, tras actualización del MCP)**: el payload de
  `ImageToVideo` cambió — el modelo del router va ahora en `router_model` (no `model`) y aparecen
  claves nuevas `voices` y `generate_audio`. Se repitió `pruna/p-video-avatar` sobre un retrato
  frontal de Lucía (gpt_image_2) con dos prompts: (1) acotación en inglés + frase ES, (2) SOLO la
  frase ES. Resultado (confirmado de oído por el usuario): **ambos clips hablan en INGLÉS**. Salida
  siempre ~29s (ignora `duration_seconds`), AAC mono 24kHz. Clips: `public/generated/
  slv_lucia_avatar.mp4` y `slv_lucia_avatar_es.mp4`. Coste de la prueba: ~$1.55 (2×$0.73 avatar +
  2×$0.075 imagen).
- **Conclusión firme**: `pruna/p-video-avatar` tiene la **TTS interna fijada a inglés**; el texto del
  `prompt` NO controla el idioma y el parámetro `voices` no está documentado para este modelo. No es
  viable para ES por esta vía. **NO hay modelo de speech-to-text runnable** en el MCP para verificar
  idioma automáticamente.
- **Conclusión audio/lip-sync**: alcanzable en Vulcano pero NO production-ready por el MCP actual.
  Para lip-sync con NUESTRA voz (ElevenLabs ES, ya generada: `slv_l*.mp3`) hace falta un modelo
  **dirigido por audio** (image+audio→vídeo), que el MCP no expone. Resolver como stages separados con
  proveedor intercambiable: (a) pedir a Sistemas que exponga en Vulcano un lip-sync con audio de
  entrada / HeyGen nativo; o (b) capa externa (ElevenLabs + fal.ai/Sync.so/LatentSync). Diseño:
  AudioProvider + LipSyncProvider desacoplados del modelo de vídeo.
