// Aprobación de clips (src/lib/shot-approval.ts) y qué se reproduce al «Ver» (src/lib/playback.ts). Ejecutar:
//   node --no-warnings scripts/r2v-tests/shot-approval-playback.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);

const A = await import("@/lib/shot-approval");
const P = await import("@/lib/playback");
const F = await import("./_fixtures");
type StoryNode = import("@/lib/types").StoryNode;

const ts = "2026-12-23T00:00:00Z";
const node = (o: Partial<StoryNode> = {}): StoryNode => ({
  id: "n1", series_id: F.series.id, code: "E1", is_start: true, is_ending: false, decision_cue: "end",
  pos_x: 0, pos_y: 0, created_at: ts, updated_at: ts, ...o,
});
const montage = (mode: "final" | "animatic", url = "https://cdn/x/episode-E1.mp4") =>
  ({ version: 1, clips: [], titles: [], subtitles: [], narration: [], ambience: [], music: [], updated_at: ts, output: { url, duration_seconds: 60, mode, built_at: ts } }) as unknown as StoryNode["montage"];

// ── Aprobación ──
{
  // Aprobar firma con quien lo hace.
  const p = A.withApprovalRules({ clip_video_url: "a.mp4" }, { approved_at: ts }, "ana");
  assert.equal(p.approved_at, ts);
  assert.equal(p.approved_by, "ana");

  // Quitar la aprobación limpia también la firma.
  const q = A.withApprovalRules({ clip_video_url: "a.mp4" }, { approved_at: null }, "ana");
  assert.equal(q.approved_at, null);
  assert.equal(q.approved_by, null);

  // Cambiar el clip (regenerado) caduca la aprobación…
  const r = A.withApprovalRules({ clip_video_url: "a.mp4" }, { clip_video_url: "b.mp4", status: "done" }, "motor");
  assert.equal(r.approved_at, null);
  assert.equal(r.approved_by, null);
  // …pero reescribir el MISMO clip, o tocar otros campos, no.
  const same = A.withApprovalRules({ clip_video_url: "a.mp4" }, { clip_video_url: "a.mp4" }, "motor");
  assert.equal("approved_at" in same, false);
  const other = A.withApprovalRules({ clip_video_url: "a.mp4" }, { description: "x", clip_stale: true }, "ana");
  assert.equal("approved_at" in other, false);

  // Sin clip no cuenta como aprobado.
  assert.equal(A.isApproved({ approved_at: ts, clip_video_url: null }), false);
  assert.equal(A.isApproved({ approved_at: ts, clip_video_url: "a.mp4" }), true);
  const c = A.approvalCount([
    { approved_at: ts, clip_video_url: "a" },
    { approved_at: null, clip_video_url: "b" },
    { approved_at: ts, clip_video_url: null },
    { approved_at: null, clip_video_url: null },
  ]);
  assert.deepEqual(c, { approved: 1, withClip: 2 });
}

// ── Ver: montaje final o clips ──
{
  const shots = [
    F.makeShot({ id: "s2", node_id: "n1", order_index: 1, clip_video_url: "c2.mp4", start_frame_url: "f2.jpg" }),
    F.makeShot({ id: "s1", node_id: "n1", order_index: 0, clip_video_url: "c1.mp4", start_frame_url: "f1.jpg" }),
    F.makeShot({ id: "x1", node_id: "otro", order_index: 0, clip_video_url: "otro.mp4" }),
  ];

  // Sin montaje: los clips del episodio, en orden.
  const a = P.episodePlayback(node(), shots);
  assert.equal(a.source, "clips");
  assert.deepEqual(a.segments.map((s) => s.clip_video_url), ["c1.mp4", "c2.mp4"]);

  // Con montaje final: un único segmento con el vídeo montado y el póster del primer clip.
  const b = P.episodePlayback(node({ montage: montage("final") }), shots);
  assert.equal(b.source, "montage");
  assert.equal(b.segments.length, 1);
  assert.equal(b.segments[0].clip_video_url, "https://cdn/x/episode-E1.mp4");
  assert.equal(b.segments[0].start_frame_url, "f1.jpg");

  // El animático no cuenta como montaje final.
  const c = P.episodePlayback(node({ montage: montage("animatic") }), shots);
  assert.equal(c.source, "clips");
  assert.equal(P.finalMontageUrl(node({ montage: montage("final", "  ") })), null);
}

console.log("shot-approval-playback: OK");
