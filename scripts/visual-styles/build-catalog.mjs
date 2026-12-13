#!/usr/bin/env node
/**
 * Construye el catálogo de estilos visuales de la skill micro-series.
 *
 *   Entrada:  scripts/visual-styles/styles.seed.json   (id, name, medium, description, image_prompt)
 *   Salida:   skills/micro-series/assets/visual-styles.json
 *             [{ id, name, medium, description, image_url, thumb_url, analyze: {…VisualStyleSpec} }]
 *
 * Por cada estilo:
 *   1. Genera el fotograma de muestra (Nano Banana 3 vía Wiro en Vulcano, 9:16, 2K). 💰 ~0,0336 $/imagen
 *   2. Lo convierte con ffmpeg a JPG (1080 px de ancho) + miniatura (360 px) y los sube al almacenamiento
 *      público (S3 si DEDALO_ASSET_STORE=s3; si no, public/styles/).
 *   3. Lo analiza con Claude (Bedrock) usando el MISMO prompt de análisis que `analyze_visual_style`
 *      y guarda la ficha estructurada en `analyze`. 💰 céntimos por estilo (tokens de Claude)
 *
 * Es reanudable e idempotente: salta lo que ya está hecho (imagen o análisis) salvo con --force, y
 * guarda el catálogo tras cada estilo.
 *
 * Uso (por defecto es un SIMULACRO: no gasta nada, solo dice qué haría y cuánto costaría):
 *   node --env-file=.env.local scripts/visual-styles/build-catalog.mjs
 *   node --env-file=.env.local scripts/visual-styles/build-catalog.mjs --yes
 *   node --env-file=.env.local scripts/visual-styles/build-catalog.mjs --yes --only=anime,neon-noir
 *   Opciones: --yes (ejecuta y gasta) · --only=id1,id2 · --force (rehace aunque exista)
 *             --skip-images · --skip-analysis · --concurrency=3
 */
import { readFile, writeFile, rename, mkdir, rm } from "fs/promises";
import { existsSync } from "fs";
import { execFile } from "child_process";
import { promisify } from "util";
import os from "os";
import path from "path";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const SEED_PATH = path.join(ROOT, "scripts", "visual-styles", "styles.seed.json");
const CATALOG_PATH = path.join(ROOT, "skills", "micro-series", "assets", "visual-styles.json");

const IMAGE_COST_USD = 0.0336; // google/nano-banana-3 en Wiro (catálogo de Vulcano, 2026-12-13)
const IMAGE_MODEL = "google/nano-banana-3";

// ── argumentos ────────────────────────────────────────────────────────────────────────────────
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);
const RUN = args.yes === true;
const FORCE = args.force === true;
const ONLY = typeof args.only === "string" ? new Set(args.only.split(",").map((s) => s.trim())) : null;
const CONCURRENCY = Math.max(1, Number(args.concurrency) || 3);

// ── prompt de análisis (copia literal de buildStyleAnalysisPrompt en tool-groups/visual-style.ts) ──
function buildStyleAnalysisPrompt(tone) {
  return (
    "Define el estilo visual de esta imagen. Indica la paleta de colores (de 3-4 colores), la calidad " +
    "de la luz, la textura, dos o tres películas o directores de fotografía de referencia, y una frase " +
    "que defina su identidad. Hazlo lo suficientemente específico como para que cada clip tenga el " +
    `mismo aspecto. La película es ${tone}.`
  );
}
const ANALYSIS_FORMAT =
  "\n\nResponde SOLO con un objeto JSON (sin texto alrededor ni bloque de código) con estas claves, " +
  "todas en INGLÉS, que es el idioma en que mejor responden los modelos de imagen. Sé CONCISO: cada " +
  "valor es una frase corta (máximo 25 palabras; la paleta, 3-4 colores con su función en pocas palabras), " +
  "porque la ficha se añade a cada prompt de imagen y de vídeo de la serie:\n" +
  '{"medium": "técnica de imagen (p. ej. photorealistic live-action film still)", ' +
  '"palette": "3-4 colores con su función", ' +
  '"light": "calidad, dirección, dureza y temperatura de la luz", ' +
  '"texture": "grano, nitidez, acabado", ' +
  '"references": "2-3 películas o directores de fotografía", ' +
  '"identity": "una frase que resuma el mundo", ' +
  '"era_world": "época, vestuario, arquitectura y atrezo que muestra la imagen", ' +
  '"avoid": "lo que NO debe aparecer para no romper este estilo"}';

// ── utilidades ────────────────────────────────────────────────────────────────────────────────
async function readJson(p, fallback) {
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return fallback;
  }
}
async function writeJsonAtomic(p, data) {
  const tmp = `${p}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
  await rename(tmp, p);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Vulcano (misma forma que src/lib/providers/vulcano.ts) ────────────────────────────────────
async function callVulcano(route, body) {
  const base = process.env.DEDALO_VULCANO_URL;
  if (!base) throw new Error("Falta DEDALO_VULCANO_URL en .env.local");
  const payload = { ...body, config: { ...(body.config ?? {}), project: "dedalo", description: "Dedalo · catálogo de estilos visuales" } };
  const res = await fetch(`${base}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const text = await res.text();
  const brace = text.indexOf("{");
  if (brace < 0) throw new Error(`Vulcano devolvió una respuesta no-JSON (${res.status})`);
  const d = JSON.parse(text.slice(brace));
  if (!(d.success ?? !d.error)) throw new Error("Vulcano no pudo: " + JSON.stringify(d.result?.errors ?? d.errors ?? d.error ?? d).slice(0, 300));
  return d.result ?? {};
}

async function generateImage(prompt) {
  const result = await callVulcano("model/TextToImage", {
    config: { provider: "wiroai", model: "wiroai_dynamic" },
    model: IMAGE_MODEL,
    resolution: "2K",
    prompt,
    aspect_ratio: "9:16",
  });
  if (typeof result.content === "string" && result.content.startsWith("http")) return result.content;
  const id = result.async_job_struct?.id;
  if (!id) throw new Error("Vulcano no devolvió ni URL ni async_job_struct.id");
  for (let i = 0; i < 60; i++) {
    await sleep(4000);
    const r = await callVulcano("tool/get_async_response", { result: { async_job_struct: { id } } });
    if (r.status === "error") throw new Error(String(r.reason ?? r.detail ?? "error de Vulcano"));
    if (typeof r.content === "string" && r.content.startsWith("http")) return r.content;
  }
  throw new Error("Tiempo de espera agotado esperando la imagen");
}

// ── almacenamiento público (mismo esquema de env que src/lib/storage.ts) ──────────────────────
let _s3 = null;
async function s3() {
  if (_s3) return _s3;
  const { S3Client } = await import("@aws-sdk/client-s3");
  const profile = (process.env.DEDALO_S3_PROFILE || "").trim();
  let credentials;
  if (profile) {
    const { fromIni } = await import("@aws-sdk/credential-providers");
    credentials = fromIni({ profile });
  }
  _s3 = new S3Client({ region: process.env.DEDALO_S3_REGION || process.env.AWS_REGION || "us-east-1", ...(credentials ? { credentials } : {}) });
  return _s3;
}
async function putPublic(key, buf, contentType) {
  const store = (process.env.DEDALO_ASSET_STORE || "local").trim().toLowerCase();
  const bucket = process.env.DEDALO_S3_BUCKET || "";
  const publicBase = (process.env.DEDALO_S3_PUBLIC_BASE || "").replace(/\/$/, "");
  if (store === "s3" && bucket && publicBase) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    const prefix = (process.env.DEDALO_S3_PREFIX || "dedalo").replace(/^\/|\/$/g, "");
    const acl = (process.env.DEDALO_S3_ACL || "").trim();
    const fullKey = `${prefix}/${key}`;
    await (await s3()).send(new PutObjectCommand({ Bucket: bucket, Key: fullKey, Body: buf, ContentType: contentType, ...(acl ? { ACL: acl } : {}) }));
    return `${publicBase}/${fullKey}`;
  }
  const dest = path.join(ROOT, "public", key);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  return `/${key}`;
}

/** Descarga la imagen y devuelve { full, thumb, analysis } como Buffers JPG. */
async function processImage(url, id) {
  const dir = path.join(os.tmpdir(), `dedalo-style-${id}-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`No se pudo descargar la imagen (${res.status})`);
    const src = path.join(dir, "src");
    await writeFile(src, Buffer.from(await res.arrayBuffer()));
    const out = (name, width, q) =>
      execFileAsync("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-vf", `scale=${width}:-2`, "-q:v", String(q), path.join(dir, name)]);
    await out("full.jpg", 1080, 3);
    await out("thumb.jpg", 360, 4);
    await out("analysis.jpg", 768, 4);
    return {
      full: await readFile(path.join(dir, "full.jpg")),
      thumb: await readFile(path.join(dir, "thumb.jpg")),
      analysis: await readFile(path.join(dir, "analysis.jpg")),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ── análisis con Claude (Bedrock, mismas credenciales que el Director) ─────────────────────────
let _claude = null;
async function claude() {
  if (_claude) return _claude;
  const { AnthropicBedrock } = await import("@anthropic-ai/bedrock-sdk");
  _claude = new AnthropicBedrock({ awsRegion: process.env.AWS_REGION || "us-east-1" });
  return _claude;
}
async function analyzeImage(jpgBuffer, entry) {
  const model = process.env.DEDALO_LLM_MODEL || "us.anthropic.claude-opus-5-5";
  const tone = `${entry.name}: ${entry.description}`;
  const msg = await (await claude()).messages.create({
    model,
    max_tokens: 1500,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpgBuffer.toString("base64") } },
          { type: "text", text: buildStyleAnalysisPrompt(tone) + ANALYSIS_FORMAT },
        ],
      },
    ],
  });
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const spec = JSON.parse(json);
  for (const k of ["medium", "palette", "light", "texture", "references", "identity"]) {
    if (typeof spec[k] !== "string" || !spec[k].trim()) throw new Error(`La ficha no trae "${k}"`);
  }
  return { spec, usage: msg.usage };
}

// ── principal ─────────────────────────────────────────────────────────────────────────────────
async function main() {
  const seed = await readJson(SEED_PATH, null);
  if (!Array.isArray(seed)) throw new Error(`No se pudo leer ${SEED_PATH}`);
  const previous = await readJson(CATALOG_PATH, []);
  const byId = new Map(previous.map((e) => [e.id, e]));

  // El catálogo sigue el orden de la semilla; conserva lo ya generado.
  const catalog = seed.map((s) => {
    const prev = byId.get(s.id) ?? {};
    return {
      id: s.id,
      name: s.name,
      medium: s.medium,
      description: s.description,
      image_url: prev.image_url ?? null,
      thumb_url: prev.thumb_url ?? null,
      analyze: prev.analyze ?? null,
    };
  });

  const targets = catalog.filter((e) => !ONLY || ONLY.has(e.id));
  const needImage = targets.filter((e) => !args["skip-images"] && (FORCE || !e.image_url));
  const needAnalysis = targets.filter((e) => !args["skip-analysis"] && (FORCE || !e.analyze));

  console.log(`Estilos en la semilla: ${seed.length} · seleccionados: ${targets.length}`);
  console.log(`Imágenes a generar: ${needImage.length} × ${IMAGE_COST_USD} $ = ${(needImage.length * IMAGE_COST_USD).toFixed(2)} $ (Vulcano)`);
  console.log(`Análisis a hacer: ${needAnalysis.length} (Claude por Bedrock, unos céntimos cada uno)`);
  if (!RUN) {
    console.log("\nSIMULACRO: no se ha generado nada. Añade --yes para ejecutar y gastar.");
    for (const e of targets) console.log(`  - ${e.id}${needImage.includes(e) ? " [imagen]" : ""}${needAnalysis.includes(e) ? " [análisis]" : ""}`);
    return;
  }

  let spent = 0;
  let inTok = 0;
  let outTok = 0;
  let saving = Promise.resolve();
  const save = () => (saving = saving.then(() => writeJsonAtomic(CATALOG_PATH, catalog)));

  const queue = [...targets];
  async function worker() {
    while (queue.length) {
      const e = queue.shift();
      const seedEntry = seed.find((s) => s.id === e.id);
      try {
        let analysisJpg = null;
        if (needImage.includes(e)) {
          const t0 = Date.now();
          const tempUrl = await generateImage(seedEntry.image_prompt);
          spent += IMAGE_COST_USD;
          const imgs = await processImage(tempUrl, e.id);
          const v = Date.now().toString(36); // evita cachés del CDN al regenerar
          e.image_url = await putPublic(`styles/${e.id}-${v}.jpg`, imgs.full, "image/jpeg");
          e.thumb_url = await putPublic(`styles/${e.id}-${v}-thumb.jpg`, imgs.thumb, "image/jpeg");
          analysisJpg = imgs.analysis;
          console.log(`✓ imagen ${e.id} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
          await save();
        }
        if (needAnalysis.includes(e)) {
          if (!e.image_url) throw new Error("no hay imagen que analizar");
          if (!analysisJpg) {
            const src = e.image_url.startsWith("http") ? e.image_url : path.join(ROOT, "public", e.image_url);
            analysisJpg = e.image_url.startsWith("http") ? Buffer.from(await (await fetch(src)).arrayBuffer()) : await readFile(src);
          }
          const { spec, usage } = await analyzeImage(analysisJpg, e);
          inTok += usage?.input_tokens ?? 0;
          outTok += usage?.output_tokens ?? 0;
          e.analyze = { ...spec, analyzed_at: new Date().toISOString() };
          console.log(`✓ análisis ${e.id}`);
          await save();
        }
      } catch (err) {
        console.error(`✗ ${e.id}: ${err.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await save();

  const done = catalog.filter((e) => e.image_url && e.analyze).length;
  console.log(`\nCatálogo: ${done}/${catalog.length} estilos completos → ${path.relative(ROOT, CATALOG_PATH)}`);
  console.log(`Gasto en imágenes (Vulcano): ${spent.toFixed(2)} $ · tokens de Claude: ${inTok} de entrada, ${outTok} de salida`);
  if (!existsSync(CATALOG_PATH)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
