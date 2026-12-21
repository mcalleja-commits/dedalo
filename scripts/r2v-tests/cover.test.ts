// Tests de la portada (key art) del paso 8 — funciones PURAS de src/lib/cover.ts, sin Repo ni motor
// de jobs: importar src/lib/director/tool-groups/production.ts o src/lib/jobs/engine.ts directamente
// desde node revienta (tiran de @/lib/providers y @/lib/repo, directorios que el loader mínimo de
// este repo no resuelve a su index.ts — ver _alias-loader.mjs), así que lo que de verdad decide el
// payload (orden/tope de referencias, vestuario, 9:16/4K, bloques de título y negative) vive en
// cover.ts como función pura y se prueba aquí. La puerta de confirmación la usa `generate_cover`
// (tool-groups/production.ts) llamando a `isConfirmationMessage(ctx.lastUserText, COVER_COST_USD)`
// tal cual (mismo criterio que `generate_shot`/`generate_episode`): se prueba ese mismo predicado.
// Ejecutar: node scripts/r2v-tests/cover.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import type { Character, Prop, SeriesLocation } from "@/lib/types";

register("./_alias-loader.mjs", import.meta.url);

const { buildCoverJob, resolveCoverReferences, COVER_MAX_REFERENCES } = await import("@/lib/cover");
const { isConfirmationMessage } = await import("@/lib/director/tool-groups/shared");
const { NANO_BANANA_3_4K_CATALOG_COST_USD } = await import("@/lib/pricing/vulcano-prices");

const base = { series_id: "s1", created_at: "2026-01-01" };

const hero: Character = {
  ...base,
  id: "c-hero",
  name: "Max",
  wardrobe: "chaqueta de cuero",
  sheet_url: "https://cdn.example.com/max-default-sheet.png",
  portrait_url: "https://cdn.example.com/max-portrait.png",
  wardrobe_variants: [
    { name: "Gala", wardrobe: "esmoquin negro", sheet_url: "https://cdn.example.com/max-gala-sheet.png" },
  ],
};
const sidekick: Character = {
  ...base,
  id: "c-sidekick",
  name: "Nora",
  sheet_url: null,
  portrait_url: "https://cdn.example.com/nora-portrait.png",
};
const noImage: Character = { ...base, id: "c-noimg", name: "Fantasma" };

const loc: SeriesLocation = { ...base, id: "l1", name: "Catedral", sheet_url: "https://cdn.example.com/catedral-sheet.png" };
const locFallback: SeriesLocation = { ...base, id: "l2", name: "Puerto", image_url: "https://cdn.example.com/puerto.png" };

const prop: Prop = { ...base, id: "p1", name: "Reloj roto", sheet_url: "https://cdn.example.com/reloj-sheet.png" };

// ── 1) Orden (personajes → localizaciones → objetos) y elección de hoja de vestuario ───────────────
{
  const { references, warnings } = resolveCoverReferences({
    characterRefs: [{ character_id: "c-hero", wardrobe_variant_name: "Gala" }, { character_id: "c-sidekick" }],
    locationIds: ["l1", "l2"],
    propIds: ["p1"],
    characters: [hero, sidekick, noImage],
    locations: [loc, locFallback],
    props: [prop],
  });
  assert.equal(references.length, 5, "5 referencias resueltas (2 personajes + 2 localizaciones + 1 objeto)");
  assert.equal(references[0].url, "https://cdn.example.com/max-gala-sheet.png", "usa la hoja del vestuario Gala, no la por defecto");
  assert.match(references[0].label, /Gala/, "la etiqueta nombra el vestuario elegido");
  assert.equal(references[1].url, "https://cdn.example.com/nora-portrait.png", "sin hoja: cae al retrato");
  assert.equal(references[2].url, "https://cdn.example.com/catedral-sheet.png", "localización: hoja");
  assert.equal(references[3].url, "https://cdn.example.com/puerto.png", "localización sin hoja: cae a la imagen maestra");
  assert.equal(references[4].url, "https://cdn.example.com/reloj-sheet.png", "objeto: hoja");
  assert.equal(warnings.length, 0, "todas las referencias pedidas tenían imagen: sin avisos");
  console.log("orden + vestuario OK");
}

// ── 2) Elemento elegido sin ninguna imagen usable → se omite y se avisa ─────────────────────────────
{
  const { references, warnings } = resolveCoverReferences({
    characterRefs: [{ character_id: "c-noimg" }],
    locationIds: [],
    propIds: [],
    characters: [noImage],
    locations: [],
    props: [],
  });
  assert.equal(references.length, 0, "no se inventa ninguna referencia");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Fantasma/, "el aviso nombra el elemento sin imagen");
  console.log("aviso de elemento sin imagen OK");
}

// ── 3) Tope de referencias del modelo (COVER_MAX_REFERENCES) ────────────────────────────────────────
{
  const manyChars: Character[] = Array.from({ length: COVER_MAX_REFERENCES + 3 }, (_, i) => ({
    ...base,
    id: `c-${i}`,
    name: `Extra ${i}`,
    sheet_url: `https://cdn.example.com/extra-${i}.png`,
  }));
  const { references, warnings } = resolveCoverReferences({
    characterRefs: manyChars.map((c) => ({ character_id: c.id })),
    locationIds: [],
    propIds: [],
    characters: manyChars,
    locations: [],
    props: [],
  });
  assert.equal(references.length, COVER_MAX_REFERENCES, "se recorta al máximo del modelo");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], new RegExp(String(COVER_MAX_REFERENCES)), "el aviso menciona el tope superado");
  console.log("tope de referencias OK");
}

// ── 4) Payload final: 9:16 / 4K, bloques de título y negative, modelo Wiro ──────────────────────────
{
  const built = buildCoverJob({
    seriesTitle: "Sombras de Roma",
    titleText: "SOMBRAS DE ROMA",
    conceptName: "El espejo partido",
    prompt: "A cinematic poster split by a cracked mirror reflecting two versions of the same street.",
    negativePrompt: "distorted faces, extra limbs, misspelled title, collage look",
    characterRefs: [{ character_id: "c-hero" }],
    locationIds: ["l1"],
    propIds: [],
    characters: [hero],
    locations: [loc],
    props: [],
  });

  assert.equal(built.payload.aspect_ratio, "9:16", "vertical 9:16, no 16:9");
  assert.equal(built.payload.resolution, "4K");
  assert.equal(built.payload.router_model, "google/nano-banana-3");
  assert.equal(built.payload.vulcano_provider, "wiroai");
  assert.equal(built.payload.catalog_cost, NANO_BANANA_3_4K_CATALOG_COST_USD);
  assert.deepEqual(built.payload.reference_image_urls, [hero.sheet_url, loc.sheet_url], "refs en orden personaje → localización, SIN frame_image_url (multi-ref real)");
  assert.equal(built.payload.frame_image_url, undefined, "no debe fijar frame_image_url: rompería el multi-referencia en VulcanoImageProvider.submit");

  const prompt = built.payload.prompt as string;
  assert.match(prompt, /A cinematic poster split by a cracked mirror/, "conserva el PROMPT FINAL del Director");
  assert.match(prompt, /Reference image 1: character sheet of Max/, "mapa de referencias, personaje primero");
  assert.match(prompt, /Reference image 2: location sheet of Catedral/, "mapa de referencias, localización segunda");
  assert.match(prompt, /"SOMBRAS DE ROMA"/, "cita el título exacto, entre comillas");
  assert.match(prompt, /Avoid: distorted faces, extra limbs, misspelled title, collage look/, "negative prompt como bloque Avoid");
  console.log("payload 9:16/4K + bloques de prompt OK");
}

// ── 5) Puerta de confirmación fresca: mismo predicado que usa generate_cover para actor "director" ──
{
  const { COVER_COST_USD } = await import("@/lib/cover");
  assert.equal(isConfirmationMessage("¿cuánto cuesta esto?", COVER_COST_USD), false, "una pregunta no es confirmación: debe bloquear");
  assert.equal(isConfirmationMessage(undefined, COVER_COST_USD), false, "sin mensaje del usuario: debe bloquear");
  assert.equal(isConfirmationMessage("Sí, genérala", COVER_COST_USD), true, "afirmación explícita: no bloquea");
  assert.equal(isConfirmationMessage(`Adelante (~$${COVER_COST_USD.toFixed(3)})`, COVER_COST_USD), true, "elegir la opción con el importe mostrado: no bloquea");
  // 20-12-2026: «Sí:» con dos puntos y el importe con coma decimal no se reconocían.
  assert.equal(isConfirmationMessage("Sí: valido el storyboard y genera E1 (~31,74 $)", 31.74), true, "«Sí:» confirma");
  assert.equal(isConfirmationMessage("Genera E1 entero (~31,74 $)", 31.74), true, "afirmación + importe con coma");
  assert.equal(isConfirmationMessage("Quiero E1 por 31,74 $", 31.74), true, "importe con coma decimal");
  assert.equal(isConfirmationMessage("sin prisa, ¿qué opinas?", 31.74), false, "«sin» no es «si»");
  console.log("puerta de confirmación OK");
}

console.log("cover: todos los tests OK");
