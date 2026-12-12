# scripts

Utilidades fuera del runtime de la app.

## build-interactive-demo.py

Genera un MP4 que recorre **todo el árbol** de una serie interactiva intercalando
**cartones de decisión** entre los clips — es decir, un vídeo lineal que enseña la
experiencia interactiva (ideal para tráiler, redes o subir a S3).

Recorre el grafo desde el nodo inicial (DFS por todas las ramas): clip del nodo →
cartón de decisión (resaltando la opción elegida) o de flujo lineal → siguiente nodo →
cartón de FINAL en los endings. Abre con una intro (título + logline) y cierra con la
marca Dedalo. Las dimensiones se toman del primer clip (fallback 9:16 448×672).

### Requisitos
- `ffmpeg` y `ffprobe` en el PATH.
- `Pillow` (para pintar los cartones). Instálalo en un venv:

```bash
python3 -m venv .venv
.venv/bin/pip install Pillow
```

### Uso
```bash
# Con el intérprete del venv (donde está Pillow):
.venv/bin/python scripts/build-interactive-demo.py <seriesId> [--out ruta.mp4]

# Ejemplo:
.venv/bin/python scripts/build-interactive-demo.py demo_elcontrato
# → public/share/demo_elcontrato/demo_elcontrato-demo-interactivo.mp4
```

Por defecto escribe en `public/share/<seriesId>/<seriesId>-demo-interactivo.mp4`.

### Notas / límites
- Lee el grafo de `.data/db.json` (repo JsonRepo). Para MySQL habría que exportar antes.
- Solo compone **clips locales** (rutas bajo `/public`, p. ej. `/generated/...`). Un nodo
  sin clip local se omite (sale solo su cartón). Para clips en CDN, descárgalos antes a `public/`.
- Este `ffmpeg` (brew) puede venir **sin libfreetype** (sin filtro `drawtext`); por eso los
  textos se rasterizan con Pillow y ffmpeg solo compone imágenes + clips (`concat -c copy`).
- Fuentes: usa Arial (macOS) o DejaVu (Linux); ajusta `FONT_CANDIDATES_*` en el script si faltan.
