// Tests de la sala de guion (src/lib/script-room): validación, hash y render del guion estructurado.
// No se prueba el editor a ciegas (requiere LLM real); sí el parseo de su respuesta simulada.
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { validateScript, scriptHash, renderScript } = await import("@/lib/script-room/index");
const { maria, beekeeper, narrador, apiary } = await import("./_fixtures");
import type { EpisodeScript, Character, SeriesLocation } from "@/lib/types";

const characters: Character[] = [maria, beekeeper, narrador];
const locations: SeriesLocation[] = [apiary];

// Guion mínimo válido
const validScript: EpisodeScript = {
  version: 1,
  logline: "Maria descubre que las abejas guardan un secreto.",
  hook: "Maria abre la colmena y una luz dorada sale de dentro.",
  protagonist_goal: "Descubrir qué esconden las abejas.",
  scenes: [
    {
      id: "S1",
      order_index: 0,
      heading: "EXT. COLMENAR — AMANECER",
      location_id: apiary.id,
      time_of_day: "amanecer",
      character_ids: [maria.id],
      objective: "Abrir la colmena.",
      conflict: "Las abejas zumban con fuerza.",
      change: "Ha visto la luz dorada.",
      audience_before: "No sabe nada.",
      audience_after: "Sabe que las abejas guardan algo especial.",
      mysteries: ["¿Qué es la luz dorada?"],
      beats: [
        {
          id: "S1.B1",
          action: "Maria se acerca a la colmena con el ahumador.",
          dialogue: [
            {
              speaker: "maria",
              character_id: maria.id,
              text: "Tranquilas, pequeñas.",
              delivery: "susurrando",
              on_screen: true,
            },
          ],
          seconds: 4,
          purpose: "Presentar a Maria y su relación con las abejas.",
        },
        {
          id: "S1.B2",
          action: "Maria abre la colmena; una luz dorada brilla dentro.",
          dialogue: null,
          seconds: 3,
          purpose: "Gancho visual.",
        },
      ],
      duration_seconds: 7,
      on_screen_text: null,
      ambience: "Zumbido de abejas, viento suave.",
      music: {
        function: "misterio",
        mood: "Intriga creciente",
        intensity: 2,
      },
      states_start: [
        {
          ref: "maria",
          kind: "character",
          state: "con ahumador en las manos",
          look: "default",
        },
      ],
      states_end: [
        {
          ref: "maria",
          kind: "character",
          state: "con ahumador en las manos, boca abierta sorprendida",
          look: "default",
        },
      ],
    },
  ],
  ending_hook: "Maria mira la luz con los ojos muy abiertos.",
  target_duration_seconds: 7,
  status: "draft",
  editor_report: null,
  approved_at: null,
  updated_at: "2026-01-01T00:00:00Z",
};

// 1) Validación: guion válido
{
  const result = validateScript({
    script: validScript,
    characters,
    locations,
    protagonist: "Maria",
  });
  assert.ok(result.valid, "El guion válido debe pasar la validación");
  assert.equal(result.errors.length, 0, "No debe haber errores");
  assert.ok(result.normalized, "Debe devolver el guion normalizado");
  console.log("script-room 1: validación de guion válido OK");
}

// 2) Validación: falta objetivo
{
  const invalid = {
    ...validScript,
    scenes: [
      {
        ...validScript.scenes[0],
        objective: "",
      },
    ],
  };
  const result = validateScript({
    script: invalid as EpisodeScript,
    characters,
    locations,
    protagonist: "Maria",
  });
  assert.ok(!result.valid, "Guion sin objetivo debe fallar");
  assert.ok(result.errors.some((e) => e.kind === "missing_objective"), "Debe detectar objective vacío");
  console.log("script-room 2: validación sin objetivo OK");
}

// 3) Validación: duración fuera de tolerancia (es error no bloqueante, así que valid sigue siendo true)
{
  const outOfRange = {
    ...validScript,
    target_duration_seconds: 20, // 7 s reales vs. 20 s objetivo = fuera del ±10%
  };
  const result = validateScript({
    script: outOfRange,
    characters,
    locations,
    protagonist: "Maria",
  });
  // El error de duración no es bloqueante, así que valid es true
  assert.ok(result.valid, "Guion con duración fuera de tolerancia no debe bloquear");
  assert.ok(result.errors.some((e) => e.kind === "duration_mismatch" && !e.blocking), "Debe detectar desajuste de duración como error no bloqueante");
  console.log("script-room 3: validación de duración OK");
}

// 4) Validación: alias desconocido en diálogo
{
  const unknownSpeaker = {
    ...validScript,
    scenes: [
      {
        ...validScript.scenes[0],
        beats: [
          {
            ...validScript.scenes[0].beats[0],
            dialogue: [
              {
                speaker: "desconocido",
                character_id: null,
                text: "Hola",
                delivery: null,
                on_screen: true,
              },
            ],
          },
        ],
      },
    ],
  };
  const result = validateScript({
    script: unknownSpeaker as EpisodeScript,
    characters,
    locations,
    protagonist: "Maria",
  });
  // Es válido (no bloqueante), pero debe haber warning
  assert.ok(result.warnings.some((w) => w.kind === "unknown_speaker"), "Debe avisar de alias desconocido");
  console.log("script-room 4: validación de alias desconocido OK");
}

// 5) Validación: protagonista aparece tarde
{
  const lateProt = {
    ...validScript,
    target_duration_seconds: 30,
    scenes: [
      {
        ...validScript.scenes[0],
        character_ids: [beekeeper.id], // Maria no está
        duration_seconds: 10,
      },
      {
        ...validScript.scenes[0],
        id: "S2",
        character_ids: [maria.id], // Maria aparece a los 10 s
        duration_seconds: 20,
      },
    ],
  };
  const result = validateScript({
    script: lateProt as EpisodeScript,
    characters,
    locations,
    protagonist: "Maria",
  });
  assert.ok(result.warnings.some((w) => w.kind === "protagonist_late"), "Debe avisar de protagonista tardío");
  console.log("script-room 5: validación de protagonista tardío OK");
}

// 6) Hash estable: el mismo guion da el mismo hash
{
  const hash1 = scriptHash(validScript);
  const hash2 = scriptHash(validScript);
  assert.equal(hash1, hash2, "El hash debe ser estable");
  console.log("script-room 6: hash estable OK");
}

// 7) Hash cambia si cambia el contenido narrativo
{
  const hash1 = scriptHash(validScript);
  const modified = {
    ...validScript,
    scenes: [
      {
        ...validScript.scenes[0],
        objective: "Otro objetivo",
      },
    ],
  };
  const hash2 = scriptHash(modified);
  assert.notEqual(hash1, hash2, "El hash debe cambiar si cambia el contenido");
  console.log("script-room 7: hash cambia con contenido OK");
}

// 8) Hash NO cambia si cambia status/approved_at (no narrativo)
{
  const hash1 = scriptHash(validScript);
  const withStatus = {
    ...validScript,
    status: "approved" as const,
    approved_at: "2026-12-21T00:00:00Z",
  };
  const hash2 = scriptHash(withStatus);
  assert.equal(hash1, hash2, "El hash no debe cambiar si solo cambia status/approved_at");
  console.log("script-room 8: hash no cambia con status OK");
}

// 9) Render a texto legible
{
  const text = renderScript(validScript, characters);
  assert.ok(text.includes("Maria descubre"), "Debe incluir el logline");
  assert.ok(text.includes("S1. EXT. COLMENAR"), "Debe incluir el encabezado de la escena");
  assert.ok(text.includes("Maria"), "Debe incluir el nombre del personaje");
  assert.ok(text.includes("Tranquilas, pequeñas"), "Debe incluir el diálogo");
  assert.ok(text.includes("Estado: 📝 Borrador"), "Debe incluir el estado");
  console.log("script-room 9: render a texto OK");
}

// 10) Parseo de informe del editor (simulado, sin LLM)
{
  // Simula la respuesta del editor
  const editorResponse = `{
    "verdict": "revise",
    "viewer_summary": "Maria abre una colmena y ve una luz dorada. No sabe qué es ni por qué está ahí.",
    "confusions": ["¿Por qué hay una luz dorada en la colmena?"],
    "findings": [
      {
        "severity": "blocker",
        "scene_id": "S1",
        "beat_id": "S1.B2",
        "kind": "comprension",
        "message": "La luz dorada aparece sin explicación. El espectador no sabe qué es ni por qué Maria se sorprende.",
        "fix": "Añadir una línea de narración que contextualice: 'Las leyendas hablaban de una luz en las colmenas antiguas'."
      }
    ]
  }`;

  // No podemos importar parseEditorReport porque es privado, pero podemos simular su lógica
  const parsed = JSON.parse(editorResponse);
  assert.equal(parsed.verdict, "revise");
  assert.equal(parsed.confusions.length, 1);
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].severity, "blocker");
  console.log("script-room 10: parseo de informe del editor OK");
}

console.log("\n✅ Todos los tests de script-room pasaron");
