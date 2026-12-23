"use client";
/**
 * Vista del kit musical de la serie (identidad sonora, tema, leitmotivs y cues).
 * Es de la SERIE (todos los episodios comparten el kit). Aquí se escuchan las demos (o se generan: de pago,
 * con el coste en el diálogo) y se aprueba el kit, requisito para «Montar episodio».
 */

import { useState } from "react";
import { useStudio } from "@/lib/store";
import { Music, Check, Sparkles } from "lucide-react";
import { ACTIVE_JOB_STATUSES, type MusicKit, type MusicCue, type Leitmotif } from "@/lib/types";

const INTENSITY_LABELS = ["", "Muy suave", "Suave", "Moderada", "Intensa", "Máxima"];

/** Demo de un cue o del tema: reproductor si la hay; si no, botón para generarla (de pago, ~0,10 $). */
function AudioPlayer({ asset, slot }: { asset: { url: string; duration_seconds: number } | null | undefined; slot: string }) {
  const runTool = useStudio((s) => s.runTool);
  const generating = useStudio((s) =>
    s.jobs.some((j) => j.target?.entity === "music_kit" && j.target.slot === slot && ACTIVE_JOB_STATUSES.includes(j.status)),
  );
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    setBusy(true);
    await runTool("generate_music_demo", { target: slot === "main_theme" ? { kind: "main_theme" } : { kind: "cue", cue_id: slot } });
    setBusy(false);
  };
  const button = (
    <button
      onClick={generate}
      disabled={busy || generating}
      className="flex items-center gap-1 rounded-md border border-amber-500/60 bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
      title="Genera una demo de 15 s (de pago: verás el coste antes)"
    >
      <Sparkles className="size-3" />
      {generating ? "Generando…" : asset?.url ? "Rehacer" : "Generar demo"}
    </button>
  );
  if (!asset?.url) return button;
  return (
    <div className="flex items-center gap-2">
      <audio controls preload="metadata" src={asset.url} className="h-8" style={{ width: "240px" }} />
      <span className="text-xs text-muted-foreground">{asset.duration_seconds.toFixed(1)}s</span>
      {button}
    </div>
  );
}

function MainTheme({ theme }: { theme: MusicKit["main_theme"] }) {
  return (
    <div className="rounded-lg border border-border/40 bg-card/30 p-4">
      <div className="mb-3 flex items-center gap-2">
        <Music className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Tema principal</h3>
      </div>
      <div className="space-y-2 text-sm">
        <div>
          <span className="text-muted-foreground">Descripción:</span>
          <p className="mt-1">{theme.description}</p>
        </div>
        <div>
          <span className="text-muted-foreground">Instrumentos:</span>
          <p className="mt-1 text-xs">{theme.instruments}</p>
        </div>
        <div className="mt-3">
          <span className="text-muted-foreground">Demo:</span>
          <div className="mt-2">
            <AudioPlayer asset={theme.demo} slot="main_theme" />
          </div>
        </div>
      </div>
    </div>
  );
}

function LeitmotifsTable({ leitmotifs }: { leitmotifs: Leitmotif[] }) {
  if (leitmotifs.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border/30 bg-muted/10 p-6 text-center text-xs text-muted-foreground">
        Sin leitmotivs. Puedes añadir motivos asociados a personajes, lugares, ideas…
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border/40 bg-card/30">
      <table className="w-full text-sm">
        <thead className="border-b border-border/40 bg-muted/20">
          <tr>
            <th className="px-4 py-2 text-left font-medium">Motivo</th>
            <th className="px-4 py-2 text-left font-medium">Dueño</th>
            <th className="px-4 py-2 text-left font-medium">Descripción</th>
            <th className="px-4 py-2 text-left font-medium">Instrumentos</th>
          </tr>
        </thead>
        <tbody>
          {leitmotifs.map((lm) => (
            <tr key={lm.id} className="border-b border-border/20 last:border-0">
              <td className="px-4 py-3 font-medium">{lm.label}</td>
              <td className="px-4 py-3 text-xs text-muted-foreground">
                {lm.owner.name ?? lm.owner.kind}
              </td>
              <td className="px-4 py-3 text-xs">{lm.description}</td>
              <td className="px-4 py-3 text-xs text-muted-foreground">{lm.instruments}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CuesTable({ cues, usedIn }: { cues: MusicCue[]; usedIn: Map<string, string[]> }) {
  if (cues.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border/30 bg-muted/10 p-6 text-center text-xs text-muted-foreground">
        Sin cues. Los cues son las piezas de la paleta musical, por función dramática.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border/40 bg-card/30">
      <table className="w-full text-sm">
        <thead className="border-b border-border/40 bg-muted/20">
          <tr>
            <th className="px-4 py-2 text-left font-medium">Función</th>
            <th className="px-4 py-2 text-left font-medium">Cue</th>
            <th className="px-4 py-2 text-left font-medium">Intensidad</th>
            <th className="px-4 py-2 text-left font-medium">Instrumentos</th>
            <th className="px-4 py-2 text-left font-medium">Suena en</th>
            <th className="px-4 py-2 text-left font-medium">Demo</th>
          </tr>
        </thead>
        <tbody>
          {cues.map((cue) => (
            <tr key={cue.id} className="border-b border-border/20 last:border-0">
              <td className="px-4 py-3">
                <span className="rounded bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                  {cue.function}
                </span>
              </td>
              <td className="px-4 py-3 font-medium">{cue.label}</td>
              <td className="px-4 py-3 text-xs text-muted-foreground">
                {INTENSITY_LABELS[cue.intensity] ?? cue.intensity}
              </td>
              <td className="px-4 py-3 text-xs text-muted-foreground">{cue.instruments}</td>
              <td className="px-4 py-3 text-xs text-muted-foreground">{usedIn.get(cue.id)?.join(", ") || "—"}</td>
              <td className="px-4 py-3">
                <AudioPlayer asset={cue.demo} slot={cue.id} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MusicKitView() {
  const graph = useStudio((s) => s.graph);
  const runTool = useStudio((s) => s.runTool);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (!graph?.series.music_spec) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md text-center">
          <Music className="mx-auto mb-4 h-12 w-12 text-muted-foreground/40" />
          <p className="mb-2 font-medium">Sin kit musical todavía</p>
          <p className="text-sm text-muted-foreground">
            Pídeselo al Director (paso «Música» del wizard). El kit musical define la identidad sonora de la
            serie: tema principal, leitmotivs y paleta de cues por función dramática.
          </p>
        </div>
      </div>
    );
  }

  const kit = graph.series.music_spec;
  // En qué episodios suena cada cue (tramos de música de sus montajes).
  const usedIn = new Map<string, string[]>();
  for (const n of graph.nodes) {
    for (const m of n.montage?.music ?? []) {
      if (!m.cue_id) continue;
      const list = usedIn.get(m.cue_id) ?? [];
      if (!list.includes(n.code)) list.push(n.code);
      usedIn.set(m.cue_id, list);
    }
  }
  const demos = [kit.main_theme.demo, ...kit.cues.map((c) => c.demo)].filter((d) => d?.url).length;
  const approve = async () => {
    setApproving(true);
    const out = await runTool("approve_music_kit", {});
    setApproving(false);
    setNotice(out.message);
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Identidad */}
        <div className="rounded-lg border border-border/40 bg-card/30 p-4">
          <div className="mb-2 flex items-center gap-2">
            <Music className="h-5 w-5 text-primary" />
            <h3 className="font-semibold">Identidad sonora</h3>
          </div>
          <p className="text-sm">{kit.identity}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {kit.approved_at ? (
              <span className="flex items-center gap-1 text-xs text-emerald-400">
                <Check className="size-3.5" /> Aprobado el {new Date(kit.approved_at).toLocaleDateString()}
              </span>
            ) : (
              <>
                <span className="text-xs text-amber-300">Pendiente de aprobar: hace falta para montar los episodios.</span>
                <button
                  onClick={approve}
                  disabled={approving}
                  className="flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Check className="size-3.5" /> {approving ? "Aprobando…" : "Aprobar kit"}
                </button>
              </>
            )}
            <span className="text-xs text-muted-foreground">
              Demos: {demos}/{kit.cues.length + 1}. Para cambiar algo, pídeselo al Director (al cambiar un cue hay que volver a aprobar).
            </span>
          </div>
          {notice && <p className="mt-2 whitespace-pre-line text-xs text-muted-foreground">{notice}</p>}
        </div>

        {/* Tema principal */}
        <MainTheme theme={kit.main_theme} />

        {/* Leitmotivs */}
        <div>
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Leitmotivs ({kit.leitmotifs.length})
          </h3>
          <LeitmotifsTable leitmotifs={kit.leitmotifs} />
        </div>

        {/* Cues */}
        <div>
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Paleta de cues ({kit.cues.length})
          </h3>
          <CuesTable cues={kit.cues} usedIn={usedIn} />
        </div>

        {/* Música diegética (opcional) */}
        {kit.source_music_notes && (
          <div className="rounded-lg border border-border/40 bg-card/30 p-4">
            <h3 className="mb-2 text-sm font-semibold">Música diegética (dentro de escena)</h3>
            <p className="text-sm text-muted-foreground">{kit.source_music_notes}</p>
          </div>
        )}
      </div>
    </div>
  );
}
