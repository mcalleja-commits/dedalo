# Dedalo · Sistema de diseño del estudio

Dedalo se vende al usuario final: una persona creativa, no técnica, que quiere hacer su serie hablando
con el Director. La interfaz tiene que parecer un producto profesional (piensa en Linear, Frame.io,
Runway o CapCut), no una herramienta interna. Este documento manda sobre cualquier costumbre anterior
del código.

## Principios

1. **El resultado primero.** Lo que más le importa al usuario (el vídeo, la imagen del personaje, la
   portada) va arriba y grande. Los datos y ajustes, debajo o en un panel.
2. **Una pantalla, una tarea.** Cada sección responde a «¿qué hago aquí?» con un título, una frase y
   una acción principal. Nada de muros de campos.
3. **Siempre sabe dónde está y qué viene después.** La barra de etapas lo dice; cada pantalla vacía
   explica qué falta y cómo conseguirlo (casi siempre: «Pídeselo al Director» con un texto sugerido).
4. **Sin jerga.** Nada técnico en modo Sencillo (ver «Lenguaje»).
5. **Consistencia absoluta.** Mismas piezas (`src/components/ui/primitives.tsx`), mismos tamaños,
   mismos radios, mismos textos para lo mismo (`src/lib/ui-copy.ts`).
6. **Sin sorpresas de coste.** Toda acción que gasta dinero lo dice en el propio botón («Generar ·
   1,01 $») y pide confirmación (ya lo hace `runTool` con `ToolConfirmDialog`).

## Estructura del estudio (`/studio/[id]`)

```
┌ Cabecera (56 px): logo · Mis creaciones / Serie · [Sencillo|Avanzado] · coste · cola · usuario ┐
├ Chat del Director (360 px, plegable) │ Barra de etapas (Historia · Reparto · Mundo · Música ·    │
│                                      │ Episodios · Ver) + «Siguiente paso»                       │
│                                      │ ───────────────────────────────────────────────────────── │
│                                      │ Contenido de la sección (ancho completo, sin panel dcho.) │
└──────────────────────────────────────┴───────────────────────────────────────────────────────────┘
```

- Secciones (`StudioView` en `src/lib/store.ts`): `story` Historia · `cast` Reparto · `world` Mundo
  (localizaciones + objetos) · `music` Música · `episodes` Episodios · `watch` Ver.
- **No hay panel derecho.** Lo que estaba en `Inspector.tsx` (título, logline, género, tono, estado,
  portada, variables) vive en la sección Historia.
- El episodio se abre como **página a pantalla completa** (overlay) con cabecera propia y pestañas
  `Guion · Clips · Montaje`; el vídeo final del episodio arriba.
- Contenido de sección: ancho máximo 1120 px centrado (`mx-auto max-w-[1120px] px-8 py-8`), salvo el
  mapa de episodios y el reproductor, que usan todo el ancho.

## Tokens

Definidos en `src/styles/globals.css` (Tailwind v4, `@theme inline`). Usa siempre las clases de token,
nunca colores sueltos (`text-red-400`, `bg-[oklch(...)]`, `emerald-400`…).

| Uso | Clase |
|---|---|
| Fondo de página | `bg-background` |
| Superficie / tarjeta | `bg-card` (o `bg-card/60` sobre fondo) · segunda capa `bg-surface-2` |
| Texto | `text-foreground` · secundario `text-muted-foreground` |
| Acento (marca, acción principal, selección) | `primary` (dorado) |
| Estados | `success` · `warning` · `danger` · `info` (texto, `bg-*/10`, `border-*/30`) |
| Bordes | `border-border` · inputs `border-input` · foco `ring-ring` |

Radios: tarjeta `rounded-xl` · control/botón `rounded-lg` (o `rounded-md` en compactos) · chip
`rounded-full`. Sombras: solo en elementos flotantes (popover, drawer, modal).

## Tipografía

Geist (sans). Escala cerrada, no inventes tamaños:

| Rol | Clase |
|---|---|
| Título de página | `text-2xl font-semibold tracking-tight` |
| Título de sección | `text-base font-semibold` |
| Título de tarjeta | `text-sm font-semibold` |
| Cuerpo | `text-sm` (14 px) · lectura larga `text-[15px] leading-relaxed` |
| Secundario | `text-xs text-muted-foreground` (12 px) |
| Etiqueta de campo / sobretítulo | `text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground` |
| Mínimo absoluto | 11 px. **Prohibido** `text-[9px]`/`text-[10px]` para texto que haya que leer. |

Números (duraciones, costes, recuentos): `tabular-nums`.

## Espaciado y medidas

Escala de 4 px. Huecos habituales: 8 (`gap-2`) dentro de un control, 12 (`gap-3`) entre elementos de
una tarjeta, 16/24 (`gap-4`/`gap-6`) entre tarjetas y secciones, 32 (`py-8`) márgenes de página.
Alturas: botón 36 px (`h-9`) / compacto 32 px (`h-8`); input 36 px; chip 20 px; cabecera 56 px; barra de
etapas 52 px. Iconos `lucide-react`: 16 px en texto y botones, 20 px en cabeceras, 14 px en chips.

## Piezas (`src/components/ui/`)

- `button.tsx` → `Button` (variantes `default` dorado = acción principal, una por pantalla;
  `secondary`, `outline`, `ghost`; tamaños `sm`, `default`, `lg`, `icon`).
- `primitives.tsx` → `Card`, `SectionHeader`, `Badge` (tonos), `StatusDot`, `Segmented` (pestañas
  internas), `IconButton` (siempre con `label`), `EmptyState`, `MediaThumb` (imagen/vídeo con
  proporción y hueco vacío elegante), `Drawer` (panel lateral de edición), `Advanced` / `SimpleOnly`.
- `src/components/studio/fields.tsx` → `EditableText`, `EditableArea`, `FieldLabel` (edición en línea).
- Si necesitas una pieza nueva reutilizable, créala en `src/components/ui/` con el mismo estilo.

## Sencillo y Avanzado

`useUiMode` / `useAdvanced` (`src/lib/ui-mode.ts`), `<Advanced>` y `<SimpleOnly>`. Por defecto,
**Sencillo**. El interruptor está en la cabecera.

En **Sencillo** NO se ve: prompts (frame/motion/compilado, en inglés o no), `@alias`, códigos de nodo
(E1, T2E1 → se muestra «Episodio 1»), ids, nombre del modelo/proveedor, resolución, seed, pistas y
ajustes de mezcla, avisos técnicos del montaje, estados internos de jobs, variables, «cadena
continue», payloads, «Rehacer fotograma», etc. Se ve: imágenes, vídeos, títulos, resúmenes en
castellano, duraciones, estado en palabras, coste total y las acciones principales.

En **Avanzado** se ve todo lo de ahora (nada se pierde), ordenado y con el mismo estilo.

## Lenguaje

Castellano de España, de tú, frases cortas, sin tecnicismos. Glosario obligatorio:

| No digas | Di |
|---|---|
| nodo, node, escena (por episodio) | episodio |
| grafo | mapa de la historia (interactiva) / episodios (lineal) |
| plano, shot (en Sencillo) | clip |
| prompt | descripción (y solo en Avanzado) |
| job, encolar, cola | trabajo, en marcha, «se está generando» |
| render, merge | montaje, montar |
| writing / producing / draft… | `SERIES_STATUS` de `ui-copy.ts` |
| cue, stem, ducking, LUFS | (solo Avanzado) |
| failed | «Ha fallado · Reintentar» |
| logline | resumen en una frase |

Avisos: di qué pasa y qué hacer, con un botón si hay acción. Nunca un error crudo. Costes con
`formatUsd` («1,01 $»), duraciones con `formatSeconds` («2:10»).

## Estados que toda pantalla debe cubrir

Cargando (esqueleto con la forma final, no un spinner suelto) · vacío (`EmptyState` con siguiente paso)
· trabajando (`StatusDot pulse` + texto) · error (mensaje humano + reintentar) · lleno. Hover y foco
visibles en todo lo clicable (`focus-visible:ring-2 ring-ring`). Nada se desborda: textos largos con
`truncate`/`line-clamp`, nunca scroll horizontal.

## Comprobación «pixel perfect» antes de dar algo por terminado

- Revisado en el navegador real a 1440×900 y a 1280×800 (y que no se rompa a 1200×700).
- Alineación a la rejilla de 4 px; mismos márgenes entre secciones hermanas; iconos centrados ópticamente.
- Sin textos en inglés ni jerga en modo Sencillo; todo lo técnico sigue en Avanzado.
- Estados vacío/cargando/error vistos.
- `npx tsc --noEmit` limpio y `npx eslint` sin errores nuevos en tus ficheros.
