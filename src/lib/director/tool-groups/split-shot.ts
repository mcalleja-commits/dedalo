/**
 * `split_shot`: parte un plano en dos seguidos (ver la descripción de la tool en shots.ts). Aparte de shots.ts
 * para poder probarlo sin arrastrar los proveedores.
 */
import { needSeries, type ToolContext } from "./shared";
import { isActiveJobStatus } from "@/lib/types";

export interface SplitShotInput {
  node_code: string;
  shot_order: number;
  first_duration_seconds: number;
  lines_to_second?: number[];
  second_transition?: "cut" | "continue";
}

export async function runSplitShot(i: SplitShotInput, ctx: ToolContext): Promise<string> {
  const sid = needSeries(ctx);
  const node = await ctx.repo.getNodeByCode(sid, i.node_code);
  if (!node) return `No existe el episodio ${i.node_code}.`;
  const shots = (await ctx.repo.listShots(sid)).filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const shot = shots.find((s) => s.order_index === i.shot_order);
  if (!shot) return `${i.node_code} no tiene el plano #${i.shot_order + 1}.`;
  const jobs = await ctx.repo.listJobs(sid);
  if (jobs.some((j) => j.node_id === node.id && isActiveJobStatus(j.status))) {
    return `No parto planos de ${i.node_code} con jobs en marcha en el episodio: espera a que terminen o cancélalos.`;
  }
  const total = shot.duration_seconds;
  const cut = Math.round(i.first_duration_seconds * 10) / 10;
  if (cut >= total) return `El primer plano (${cut}s) debe durar menos que el plano entero (${total}s).`;
  const rest = Math.round((total - cut) * 10) / 10;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const tl = shot.timeline ?? [];
  const firstTl = tl.filter((b) => b.from < cut).map((b) => ({ ...b, to: Math.min(b.to, cut) }));
  const secondTl = tl.filter((b) => b.to > cut).map((b) => ({ ...b, from: r1(Math.max(b.from, cut) - cut), to: r1(b.to - cut) }));
  const lines = (await ctx.repo.listLines(sid)).filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
  const bad = (i.lines_to_second ?? []).filter((k) => k < 0 || k >= lines.length);
  if (bad.length) return `El plano #${i.shot_order + 1} tiene ${lines.length} frase(s): índices fuera de rango ${bad.join(", ")}.`;
  // Renumera de atrás adelante para no pisar órdenes.
  for (const s of [...shots].reverse()) if (s.order_index > shot.order_index) await ctx.repo.updateShot(s.id, { order_index: s.order_index + 1 });
  const {
    id: _id, created_at: _c, updated_at: _u, clip_video_url: _v, last_frame_url: _lf, start_frame_url: _sf, end_frame_url: _ef,
    continuity_check: _cc, scene_review: _sr, take_reviews: _tr, clip_cut_check: _cut, audio_stems: _as, approved_at: _ap, approved_by: _ab,
    keyframe: _kf, continuity_states: _cs, ...base
  } = shot;
  void [_id, _c, _u, _v, _lf, _sf, _ef, _cc, _sr, _tr, _cut, _as, _ap, _ab, _kf, _cs];
  const second = await ctx.repo.createShot({
    ...base,
    order_index: shot.order_index + 1,
    duration_seconds: rest,
    timeline: secondTl.length ? secondTl : null,
    transition: i.second_transition ?? "cut",
    clip_stale: false,
    status: "planned",
    cost_usd: 0,
  });
  await ctx.repo.updateShot(shot.id, {
    duration_seconds: cut,
    timeline: firstTl.length ? firstTl : null,
    clip_stale: !!shot.clip_video_url,
    approved_at: null,
    approved_by: null,
    keyframe: shot.keyframe ? { ...shot.keyframe, approved_at: null, approved_by: null, stale: shot.keyframe.url ? true : null } : shot.keyframe,
    take_reviews: null,
  });
  const toSecond = new Set(i.lines_to_second ?? []);
  let a = 0;
  let b = 0;
  for (const [k, l] of lines.entries()) {
    if (toSecond.has(k)) await ctx.repo.updateLine(l.id, { shot_id: second.id, order_index: b++ });
    else await ctx.repo.updateLine(l.id, { order_index: a++ });
  }
  ctx.emit({ type: "patch", seriesId: sid });
  const n = i.shot_order + 1;
  return (
    `Plano #${n} partido en #${n} (${cut}s, ${lines.length - toSecond.size} frase(s)) y #${n + 1} (${rest}s, ${toSecond.size} frase(s), entra con ${i.second_transition ?? "cut"}); ` +
    `los planos siguientes pasan a #${n + 2} en adelante. Los dos quedan a rehacer y sin fotograma aprobado. ` +
    `AHORA reescribe con update_shot la descripción, la cámara, el estado (state) y el «así termina» (last_frame_context) de #${n} y de #${n + 1}: ` +
    "la descripción copiada sigue contando el plano entero."
  );
}
