// Siembra el almacén JSON (.data/db.json) con el microdrama de ejemplo "El contrato"
// (el del spike). Ejecuta: node scripts/seed.mjs
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const now = new Date().toISOString();
const S = "demo_elcontrato";

const series = {
  id: S,
  title: "El contrato",
  logline: "Para salvar a su familia, Lucía acepta un matrimonio de conveniencia con un magnate que esconde un secreto.",
  synopsis: "Thriller romántico vertical. Lucía Marín firma un contrato con Adrián Montenegro sin saber qué oculta la Villa. Las decisiones del espectador deciden si encuentra el amor o la verdad.",
  genre: "thriller romántico",
  tone: "íntimo, tenso, cinematográfico",
  format: "interactive",
  language: "es-ES",
  aspect_ratio: "9:16",
  status: "writing",
  cover_url: null,
  owner: null,
  created_at: now,
  updated_at: now,
};

const characters = [
  { id: "ch_lucia", series_id: S, name: "Lucía Marín", age: 28, role: "protagonista",
    description: "Mujer española, 28 años, pelo castaño ondulado largo hasta los hombros, ojos marrones expresivos, piel clara, complexión delgada, facciones suaves. Vestido elegante azul marino de tirantes. Expresión base: determinación con un punto de vulnerabilidad.",
    base_image_url: null, voice_id: null, created_at: now },
  { id: "ch_adrian", series_id: S, name: "Adrián Montenegro", age: 36, role: "antagonista/interés romántico",
    description: "Hombre español, 36 años, pelo negro corto peinado hacia atrás, barba corta recortada, ojos oscuros intensos, mandíbula marcada, 1,85 m. Traje gris marengo sin corbata, camisa blanca. Expresión base: control y misterio.",
    base_image_url: null, voice_id: null, created_at: now },
];

const locations = [
  { id: "loc_villa", series_id: S, name: "Villa Montenegro",
    description: "Gran salón de una mansión moderna de lujo al atardecer: ventanales del suelo al techo, mármol, mobiliario minimalista oscuro, luz dorada cálida, al fondo luces de ciudad. De noche en los finales.",
    created_at: now },
];

const variables = [
  { id: "var_conf", series_id: S, name: "confianza_adrian", initial_value: "0", description: "Sube al aceptar/amar, baja al investigar. Matiza el final." },
];

const N = (id, code, title, summary, x, y, extra = {}) => ({
  id, series_id: S, code, title, summary, script: null, location_id: "loc_villa",
  is_start: false, is_ending: false, ending_label: null, pos_x: x, pos_y: y,
  created_at: now, updated_at: now, ...extra,
});

const nodes = [
  N("n_n1", "N1", "La propuesta", "Adrián ofrece a Lucía el contrato de matrimonio. Un mensaje anónimo la avisa: «No confíes en Montenegro».", 320, 40, { is_start: true,
    script: "INT. VILLA MONTENEGRO - SALÓN - ATARDECER\n\nLucía sostiene el contrato. La luz dorada entra de lado.\n\nADRIÁN\nFírmalo y tu familia estará a salvo. Es todo lo que te pido.\n\n(El móvil de Lucía vibra: «No confíes en Montenegro».)\n\nLUCÍA\n(dudando)\n¿Y qué pides tú a cambio... de verdad?" }),
  N("n_n2a", "N2A", "La habitación", "Lucía descubre una pared con fotos de su familia. Adrián aparece detrás.", 100, 300),
  N("n_n2b", "N2B", "Los documentos", "Lucía encuentra documentos comprometedores. Suena el teléfono: es su madre.", 560, 300),
  N("n_fa", "FINAL_A", "Un amor imposible", "Deciden huir juntos.", 100, 560, { is_ending: true, ending_label: "Un amor imposible" }),
  N("n_fb", "FINAL_B", "La verdadera heredera", "Lucía toma el control del imperio.", 560, 560, { is_ending: true, ending_label: "La verdadera heredera" }),
];

const C = (id, from, to, label, effect, order) => ({ id, series_id: S, from_node_id: from, to_node_id: to, label, effect, order_index: order, created_at: now });
const choices = [
  C("c1", "n_n1", "n_n2a", "Aceptar el matrimonio", "confianza_adrian+1", 0),
  C("c2", "n_n1", "n_n2b", "Investigar a Adrián", "confianza_adrian-1", 1),
  C("c3", "n_n2a", "n_fa", "Escuchar su versión", null, 0),
  C("c4", "n_n2b", "n_fb", "Enfrentar la verdad", null, 0),
];

const shots = [
  { id: "sh_n1_1", series_id: S, node_id: "n_n1", order_index: 0, shot_type: "medium", duration_seconds: 8,
    description: "Lucía de pie en el salón sostiene el contrato, duda.", frame_prompt: "Lucía Marín standing in the grand living room of Villa Montenegro at sunset, warm side light, holding a document, doubtful expression; blurred man in grey suit in background. Medium shot, vertical 9:16, cinematic.",
    motion_prompt: "Camera slowly pushes in on Lucía as she lowers her eyes to the contract then looks up with determination.",
    dialogue: "¿Y qué pides tú a cambio... de verdad?", character_ids: ["ch_lucia"], camera_motion: "slow push-in", requires_lip_sync: 0,
    start_frame_url: null, clip_video_url: null, provider: "grok", status: "planned", cost_usd: 0, created_at: now, updated_at: now },
];

const db = { series: [series], characters, locations, variables, nodes, choices, shots, sessions: [], messages: [] };

const dir = path.join(process.cwd(), ".data");
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "db.json"), JSON.stringify(db, null, 2), "utf8");
console.log("Sembrado: 'El contrato' → .data/db.json");
