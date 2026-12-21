// Montaje del episodio (src/lib/merge.ts): clips sin audio y clips de formatos distintos.
// Genera clips sintéticos con ffmpeg (testsrc + sine); se salta si no hay ffmpeg.
import { register } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
register("./_alias-loader.mjs", import.meta.url);

const { concatLocalClips, probeClip } = await import("@/lib/merge");

let hasFfmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  hasFfmpeg = false;
}

/** Huecos (s) entre paquetes de audio consecutivos mayores de 0,1 s. */
function audioGaps(file: string): number[] {
  const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file]).toString();
  const ts = out.split("\n").map(Number).filter((x) => Number.isFinite(x) && x > 0);
  const gaps: number[] = [];
  for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > 0.1) gaps.push(ts[i] - ts[i - 1]);
  return gaps;
}

if (!hasFfmpeg) {
  console.log("merge: sin ffmpeg, se salta");
} else {
  const dir = mkdtempSync(path.join(tmpdir(), "dedalo-merge-test-"));
  try {
    const clip = (name: string, opts: { seconds: number; audio: boolean; size?: string; fps?: number }) => {
      const f = path.join(dir, name);
      const args = ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=size=${opts.size ?? "180x320"}:rate=${opts.fps ?? 24}:duration=${opts.seconds}`];
      if (opts.audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:sample_rate=32000:duration=${opts.seconds}`, "-ac", "2", "-c:a", "aac");
      args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest", f);
      execFileSync("ffmpeg", args);
      return f;
    };

    // 1) Mismo formato, el del medio sin audio: se une sin recodificar y con silencio en su sitio.
    {
      const files = [clip("a.mp4", { seconds: 2, audio: true }), clip("b.mp4", { seconds: 3, audio: false }), clip("c.mp4", { seconds: 2, audio: true })];
      const out = path.join(dir, "out1.mp4");
      const how = await concatLocalClips(files, out, dir);
      assert.equal(how.mode, "copy");
      assert.deepEqual(how.silentAdded, [1]);
      const p = await probeClip(out);
      assert.ok(p.audio, "el montaje lleva audio");
      assert.ok(Math.abs(p.duration - 7) < 0.3, `dura ~7 s: ${p.duration}`);
      assert.deepEqual(audioGaps(out), [], "sin huecos en la pista de audio");
      console.log("merge 1 (clip sin audio, sin recodificar): OK");
    }

    // 2) Formatos distintos (otro tamaño y otros fps, uno sin audio): se recodifica al del primero.
    {
      const files = [clip("d.mp4", { seconds: 2, audio: true }), clip("e.mp4", { seconds: 2, audio: false, size: "360x640", fps: 30 })];
      const out = path.join(dir, "out2.mp4");
      const how = await concatLocalClips(files, out, dir);
      assert.equal(how.mode, "reencode");
      const p = await probeClip(out);
      assert.equal(p.video?.width, 180);
      assert.equal(p.video?.height, 320);
      assert.equal(p.video?.fps, "24/1");
      assert.ok(p.audio, "el montaje lleva audio");
      assert.ok(Math.abs(p.duration - 4) < 0.3, `dura ~4 s: ${p.duration}`);
      assert.deepEqual(audioGaps(out), [], "sin huecos en la pista de audio");
      console.log("merge 2 (formatos distintos, recodificado): OK");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
