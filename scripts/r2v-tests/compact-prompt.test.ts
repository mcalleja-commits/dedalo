// Prompt CORTO por defecto (v5, 26-12-2026, «hagámoslo como Buzzy»): una línea de uso por referencia, el
// estilo en una línea, el eje en una frase, la acción breve, el diálogo literal y las reglas mínimas.
// Y los avisos de planificación «como Buzzy» de plan_shots. Sin red ni LLM.
// Ejecutar: node --no-warnings scripts/r2v-tests/compact-prompt.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { DialogueLine, Shot } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);
delete process.env.DEDALO_LLM;

const { compileShot, promptStyleFor } = await import("@/lib/r2v/compiler");
const { makeGraph, makeShot, makeLine, maria, node } = await import("./_fixtures");

const SEEDANCE_WIRO = "seedance_25_vulcano_wiro";
const compactGraph = (shots: Shot[], lines: DialogueLine[] = []) => {
  const g = makeGraph({ shots, lines });
  return { ...g, series: { ...g.series, production_settings: { ...(g.series.production_settings as object), prompt_style: null } as never } };
};

// Por defecto, corto; "sections" vuelve al de secciones.
{
  assert.equal(promptStyleFor({ production_settings: null } as never), "compact");
  assert.equal(promptStyleFor({ production_settings: { prompt_style: "sections" } } as never), "sections");
}

// Estructura: referencias con su uso, eje, cámara, plano, tramos, final, diálogo, sonido y reglas.
{
  const shot = makeShot({
    description: "Plano medio en tres cuartos: @maria, a la izquierda del cuadro, sostiene el ahumador.",
    location_id: "loc_apiary",
    camera_motion: "Static camera, tripod.",
    axis: "La cámara al sur de las colmenas; @maria a la izquierda.",
    timeline: [
      { from: 0, to: 2.5, action: "@maria levanta el ahumador." },
      { from: 2.5, to: 5, action: "@maria sonríe y dice la frase." },
    ],
    last_frame_context: "@maria a la izquierda, con el ahumador en alto.",
    duration_seconds: 5,
  });
  const line = makeLine({ character_id: maria.id, text: "Mira cuánta miel." });
  const graph = compactGraph([shot], [line]);
  const c = compileShot({ graph, node, shot, lines: [line], modelId: SEEDANCE_WIRO });
  const p = c.prompt;
  assert.ok(!/^REFERENCES:/.test(p), "no es el formato de secciones");
  assert.match(p, /is Maria: take the whole appearance from this sheet: face, hair, body, outfit, colours and every detail exactly as drawn\./, "uso claro de la hoja del personaje");
  assert.match(p, /is Apiary: the same place, layout and materials/, "uso claro de la hoja del sitio");
  assert.match(p, /never its white background, several views, grid or labels\./, "qué no usar de las hojas, una vez");
  assert.match(p, /^Axis: La cámara al sur de las colmenas; Maria a la izquierda\.$/m, "el eje en una frase, con nombres");
  assert.match(p, /^Camera: Static camera, tripod\.$/m);
  assert.match(p, /^Shot: Plano medio en tres cuartos: Maria .*Only Maria is in the shot\.$/m);
  assert.match(p, /^0-2\.5 s: Maria levanta el ahumador\.$/m);
  assert.match(p, /^End: Maria a la izquierda/m);
  assert.match(p, /^Maria \([\d.]+-[\d.]+ s\): "Mira cuánta miel\."$/m, "frase literal con su turno");
  assert.match(p, /Spoken in Spanish/);
  assert.match(p, /no music/);
  assert.match(p, /One continuous shot, no cuts\. No on-screen text\./);
  assert.equal((c.payload.reference_images as unknown[]).length, 2, "las referencias viajan igual");
}

console.log("compact-prompt.test.ts OK");
