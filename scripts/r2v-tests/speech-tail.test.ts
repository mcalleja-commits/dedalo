// Silencio al final del clip tras la última frase (compiler.ts, SPEECH_TAIL_S) y efectos manuales del
// montaje que cruzan un corte (update_montage.add_sfx, conservados por mergeMontageAssets). Sin red. Ejecutar:
//   node --no-warnings scripts/r2v-tests/speech-tail.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { EpisodeMontage } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);

const { alignLineTimings, SPEECH_TAIL_S } = await import("@/lib/r2v/compiler");
const { mergeMontageAssets } = await import("@/lib/montage/timeline");
const { makeGraph, makeLine, maria } = await import("./_fixtures");

// Caso real (E1 de «El arca de los creadores»): frase de 6 palabras en el último tramo (5-8 s) de un clip
// de 8 s. Antes acababa en 7,6 s y la voz, algo más lenta, se cortaba; ahora termina antes de 7 s.
{
  const g = makeGraph();
  const line = makeLine({ shot_id: "s", character_id: maria.id, text: "Tecnología no registrada. Procedo a detener." });
  const beats = [
    { from: 0, to: 5, action: "@maria cruza el taller." },
    { from: 5, to: 8, action: "@maria mira el guantelete y dice su frase." },
  ];
  const t = alignLineTimings([line], beats, 8, g);
  assert.ok(t, "hay turno");
  assert.ok(t![0].end <= 8 - SPEECH_TAIL_S + 1e-6, `acaba en ${t![0].end} s`);
}

// Si no cabe con la cola, no se comprime la frase: llega hasta el final (y el compilador lo avisa).
{
  const g = makeGraph();
  const line = makeLine({ shot_id: "s", character_id: maria.id, text: "una dos tres cuatro cinco seis siete ocho nueve diez" });
  const t = alignLineTimings([line], [{ from: 0, to: 4, action: "@maria dice su frase." }], 4, g);
  assert.ok(t && t[0].end <= 4 && t[0].end > 4 - SPEECH_TAIL_S, `acaba en ${t?.[0].end} s`);
}

// Un efecto manual anclado a dos planos se conserva al reconstruir el montaje; si falta un plano, se quita.
{
  const base = (clips: string[]): EpisodeMontage => ({
    version: 1,
    clips: clips.map((id) => ({ shot_id: id, in: 0, out: 4 })),
    titles: [],
    subtitles: [],
    narration: [],
    ambience: [],
    music: [],
    updated_at: "2026-12-24T00:00:00.000Z",
  });
  const prev = base(["a", "b", "c"]);
  prev.ambience.push({
    id: "sfx1", from: 2, to: 8, kind: "bed", prompt: "music box", manual: true,
    start_anchor: { shot_id: "a", offset: 2 }, end_anchor: { shot_id: "b", offset: 0 },
    asset: { url: "https://x/m.mp3", duration_seconds: 6, created_at: "2026-12-24T00:00:00.000Z" } as never,
  });
  const kept = mergeMontageAssets(base(["a", "b", "c"]), prev);
  assert.equal(kept.montage.ambience.length, 1);
  assert.equal(kept.montage.ambience[0].asset?.url, "https://x/m.mp3");
  assert.equal(mergeMontageAssets(base(["a", "c"]), prev).montage.ambience.length, 0);
}

console.log("speech-tail.test.ts OK");
