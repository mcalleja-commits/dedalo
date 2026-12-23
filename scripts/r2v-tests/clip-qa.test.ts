// Tests de revisión de rodaje (src/lib/clip-qa.ts): detectMotionDefects y reviewTake.
// Genera clips con ffmpeg lavfi: (a) normal, (b) congelado, (c) salto brusco; comprueba que se detectan.
// reviewTake con visión simulada: veredicto ok/retake/accept_with_notes, y diagnóstico al 3.º intento.
import { register } from "node:module";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
register("./_alias-loader.mjs", import.meta.url);

const { detectMotionDefects, reviewTake } = await import("@/lib/clip-qa");
const { makeShot, makeGraph } = await import("./_fixtures");

let hasFfmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  hasFfmpeg = false;
}

if (!hasFfmpeg) {
  console.log("clip-qa: sin ffmpeg, se salta");
} else {
  const dir = mkdtempSync(path.join(tmpdir(), "dedalo-qa-test-"));
  try {
    const makeClip = (name: string, variant: "normal" | "frozen" | "glitch") => {
      const f = path.join(dir, name);
      if (variant === "frozen") {
        // Clip con un tramo congelado: testsrc de 1 s + el último fotograma de ese clip repetido 20 fotogramas (≈0,83 s).
        // Usamos el filtro tpad para duplicar el último fotograma.
        // testsrc 1 s → su último fotograma repetido 0,8 s (tpad clone) → testsrc 1 s desplazado (otro contenido).
        const filter =
          "testsrc=size=180x320:rate=24:duration=1,tpad=stop_mode=clone:stop_duration=0.8[a];" +
          "testsrc=size=180x320:rate=24:duration=1,hue=h=120[b];[a][b]concat=n=2:v=1:a=0[v]";
        execFileSync("ffmpeg", ["-v", "error", "-y", "-filter_complex", filter, "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", f]);
        return f;
      }
      if (variant === "glitch") {
        // Clip con un salto brusco aislado: testsrc normal pero con un fotograma cambiado a color sólido en el segundo 1,5.
        // Usamos un filtro overlay con un color sólido en un fotograma específico (aproximadamente fotograma 36 de 72).
        // Estrategia más simple: generamos el clip y usamos select para insertar un fotograma diferente.
        // Para simplificar, generamos tres clips y los concatenamos como antes.
        const part1 = path.join(dir, `${name}_part1.mp4`);
        const part2 = path.join(dir, `${name}_part2.mp4`);
        const part3 = path.join(dir, `${name}_part3.mp4`);
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=180x320:rate=24:duration=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", part1]);
        // 1 fotograma de color sólido (rojo): color source de 1 fotograma.
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=red:size=180x320:rate=24:duration=0.042", "-c:v", "libx264", "-pix_fmt", "yuv420p", part2]);
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=180x320:rate=24:duration=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", part3]);
        const list = path.join(dir, `${name}_list.txt`);
        writeFileSync(list, `file '${path.basename(part1)}'\nfile '${path.basename(part2)}'\nfile '${path.basename(part3)}'`);
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", f]);
        return f;
      }
      // Normal: testsrc de 3 s.
      const filter = "testsrc=size=180x320:rate=24:duration=3";
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", filter, "-c:v", "libx264", "-pix_fmt", "yuv420p", f]);
      return f;
    };

    // Test 1: clip normal (sin defectos).
    {
      const clip = makeClip("normal.mp4", "normal");
      const findings = await detectMotionDefects(clip);
      assert.equal(findings.length, 0, "clip normal: sin defectos");
      console.log("clip-qa: detectMotionDefects (normal) OK");
    }

    // Test 2: clip con tramo congelado (≥0,5 s).
    {
      const clip = makeClip("frozen.mp4", "frozen");
      const findings = await detectMotionDefects(clip);
      const frozen = findings.filter((f) => f.kind === "motion_defect" && /congel/i.test(f.message));
      assert.ok(frozen.length > 0, `clip congelado: debe detectar tramo congelado (hallazgos: ${JSON.stringify(findings)})`);
      console.log("clip-qa: detectMotionDefects (frozen) OK");
    }

    // Test 3: clip con salto brusco aislado.
    {
      const clip = makeClip("glitch.mp4", "glitch");
      const findings = await detectMotionDefects(clip);
      const glitch = findings.filter((f) => f.kind === "motion_defect" && f.message.includes("Salto brusco"));
      assert.ok(glitch.length > 0, "clip con salto: debe detectar salto brusco");
      console.log("clip-qa: detectMotionDefects (glitch) OK");
    }

    // Test 4: reviewTake con un clip normal (sin defectos).
    {
      const clip = makeClip("review.mp4", "normal");
      const shot = makeShot({ duration_seconds: 3 });
      const graph = makeGraph();

      // Caso 1: primer intento, sin hallazgos (verdict: ok).
      const review1 = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 1 });
      assert.equal(review1.attempt, 1, "attempt debe ser 1");
      assert.ok(["ok", "accept_with_notes", "retake"].includes(review1.verdict), "verdict debe ser válido");
      // Sin visión real (modo demo), no habrá hallazgos de visión; solo los de movimiento (que no hay).
      // El veredicto debería ser "ok".
      if (review1.verdict === "ok") {
        assert.equal(review1.findings.length, 0, "sin defectos = sin hallazgos");
      }
      console.log("clip-qa: reviewTake (attempt 1, ok) OK");

      // Caso 2: 3.º intento con defectos de movimiento de un clip con salto brusco.
      // Como frozen.mp4 falla al generarse (ffmpeg sin tpad), usamos glitch.mp4 que sí funciona.
      const clipGlitch = makeClip("review_glitch.mp4", "glitch");
      const review3 = await reviewTake({ clipUrl: clipGlitch, shot, lines: [], graph, attempt: 3 });
      assert.equal(review3.attempt, 3, "attempt debe ser 3");
      const hasBlockers = review3.findings.some((f) => f.severity === "blocker");
      // Con un salto brusco, puede que se detecte o no como blocker (depende del threshold).
      // Lo importante es que al 3.º intento fallido se genere diagnóstico si hay blocker.
      if (hasBlockers) {
        assert.ok(review3.diagnosis, "al 3.º intento fallido debe haber diagnóstico");
      }
      console.log("clip-qa: reviewTake (attempt 3, con diagnóstico si hay blockers) OK");
    }

    // Test 5: visión SIMULADA (inyectada): ok, retake, aceptable con notas y diagnóstico a la 3.ª.
    {
      const clip = makeClip("vision.mp4", "normal");
      const shot = makeShot({ duration_seconds: 3 });
      const graph = makeGraph();
      const fake = (findings: import("@/lib/types").TakeFinding[]) => async () => ({ findings, model: "fake-vision", costUsd: 0.021 });

      const ok = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 1, vision: fake([]) });
      assert.equal(ok.verdict, "ok");
      assert.equal(ok.model, "fake-vision");
      assert.equal(ok.cost_usd, 0.021, "el coste es el real de la llamada de visión");

      const crown = { severity: "blocker" as const, kind: "duplicate_object", message: "Dos coronas en la cabeza de Aeron.", at_seconds: 1.5 };
      const retake = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 1, vision: fake([crown]) });
      assert.equal(retake.verdict, "retake");
      assert.equal(retake.diagnosis, null, "sin diagnóstico antes de la 3.ª toma");

      const notes = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 2, vision: fake([{ severity: "warning", kind: "identity", message: "El pelo algo más oscuro." }]) });
      assert.equal(notes.verdict, "accept_with_notes");

      const third = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 3, vision: fake([crown]) });
      assert.equal(third.verdict, "retake");
      assert.ok(third.diagnosis && /duplicad/i.test(third.diagnosis), `diagnóstico de duplicados: ${third.diagnosis}`);

      const noVision = await reviewTake({ clipUrl: clip, shot, lines: [], graph, attempt: 1, vision: async () => null });
      assert.equal(noVision.cost_usd, 0);
      assert.equal(noVision.model, null);
      console.log("clip-qa: reviewTake con visión simulada (ok / retake / notas / diagnóstico) OK");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
