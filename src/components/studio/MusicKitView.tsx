"use client";
/**
 * Sección «Música»: el kit musical de la SERIE (todos los episodios lo comparten). Tema principal como
 * portada con su reproductor, piezas por momento de la historia (cues) y motivos de los personajes
 * (leitmotivs) en tarjetas. Aquí se escuchan las muestras (o se crean: de pago, con el coste en el
 * diálogo) y se aprueba la música, requisito para «Montar episodio». En Avanzado: descripciones exactas
 * para el modelo, instrumentos, tempo, ids, modelo y coste.
 */
import { useState } from "react";
import { Check, Lightbulb, MapPin, MessageSquarePlus, Music, RotateCcw, Sparkles, User, Users, type LucideIcon } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatUsd } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";
import { ACTIVE_JOB_STATUSES, type AudioAsset, type Leitmotif, type MusicCue, type MusicKit } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, SectionHeader } from "@/components/ui/primitives";
import { AudioPill } from "./montage/AudioPill";
import { INTENSITY_LABELS, episodeLabel, humanDate, mainThemeName, musicFunctionLabel } from "./montage/labels";

const ASK_KIT =
  "Crea el kit musical de la serie: un tema principal, un motivo para cada personaje importante y piezas para cada momento de la historia (calma, tensión, batalla, emoción…).";

function Overline({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground", className)}>{children}</div>;
}

/** Texto técnico (solo Avanzado): etiqueta + valor en monoespaciada, recortado con «ver más». */
function TechField({ label, value, clamp = 3 }: { label: string; value: React.ReactNode; clamp?: number }) {
  const [open, setOpen] = useState(false);
  if (value == null || value === "") return null;
  return (
    <div className="min-w-0">
      <Overline className="mb-1">{label}</Overline>
      <p
        onClick={() => setOpen((o) => !o)}
        title={open ? "Ver menos" : "Ver todo"}
        className={cn("cursor-pointer break-words text-xs leading-relaxed text-muted-foreground", !open && (clamp === 2 ? "line-clamp-2" : "line-clamp-3"))}
      >
        {value}
      </p>
    </div>
  );
}

/** Muestra de un cue o del tema: reproductor si la hay; si no, botón para crearla (de pago). */
function Demo({ asset, slot, size = "md", className }: { asset: AudioAsset | null | undefined; slot: string; size?: "sm" | "md"; className?: string }) {
  const advanced = useAdvanced();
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
  if (generating)
    return (
      <div className={cn("flex h-8 items-center gap-2 text-xs text-muted-foreground", className)}>
        <span className="size-2 animate-pulse rounded-full bg-primary" /> Se está creando la muestra…
      </div>
    );
  if (!asset?.url)
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={generate}
        disabled={busy}
        title="Crea una muestra de unos 15 segundos (de pago: verás el coste antes de confirmar)"
        className={cn("self-start border-primary/40 text-primary hover:bg-primary/10", className)}
      >
        <Sparkles /> {busy ? "Preparando…" : "Crear muestra"}
      </Button>
    );
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <AudioPill src={asset.url} duration={asset.duration_seconds} size={size} className="flex-1" />
      {advanced && (
        <Button variant="ghost" size="sm" onClick={generate} disabled={busy} title="Rehacer la muestra (de pago: verás el coste antes)" className="px-2">
          <RotateCcw />
        </Button>
      )}
    </div>
  );
}

function AssetMeta({ asset }: { asset: AudioAsset | null | undefined }) {
  if (!asset) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {asset.model && <Badge className="font-mono">{asset.model}</Badge>}
      {asset.cost_usd != null && <Badge className="tabular-nums">{formatUsd(asset.cost_usd)}</Badge>}
      <Badge className="tabular-nums">{asset.duration_seconds.toFixed(1)} s</Badge>
    </div>
  );
}

/** Intensidad 1-5 como cinco barras crecientes. */
function Intensity({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-1.5" title={`Intensidad: ${INTENSITY_LABELS[value] ?? value}`}>
      <span className="inline-flex h-3 items-end gap-[2px]" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={cn("w-[3px] rounded-sm", i <= value ? "bg-primary" : "bg-foreground/15")} style={{ height: `${4 + i * 2}px` }} />
        ))}
      </span>
      <span className="text-xs text-muted-foreground">{INTENSITY_LABELS[value] ?? value}</span>
    </span>
  );
}

// ───────────────────────── Tema principal ─────────────────────────

function MainThemeHero({ kit }: { kit: MusicKit }) {
  const advanced = useAdvanced();
  const theme = kit.main_theme;
  const name = mainThemeName(theme.description) ?? "Tema principal";
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center">
        <div className="relative flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-primary/25 bg-gradient-to-br from-primary/25 via-primary/5 to-surface-2">
          <div className="absolute inset-3 rounded-full border border-primary/20" />
          <div className="absolute inset-7 rounded-full border border-primary/15" />
          <Music className="relative size-9 text-primary" />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <Overline>Tema principal</Overline>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-foreground">{name}</h2>
          </div>
          <p className="max-w-2xl text-[15px] leading-relaxed text-foreground/85">{kit.identity}</p>
          <Demo asset={theme.demo} slot="main_theme" className="max-w-md" />
        </div>
      </div>
      {advanced && (
        <div className="grid gap-4 border-t border-border bg-surface-2/40 px-6 py-4 md:grid-cols-2">
          <TechField label="Descripción para el modelo" value={theme.description} />
          <div className="space-y-3">
            <TechField label="Instrumentos" value={theme.instruments} clamp={2} />
            <AssetMeta asset={theme.demo} />
          </div>
        </div>
      )}
    </Card>
  );
}

// ───────────────────────── Piezas (cues) ─────────────────────────

function CueCard({ cue, usedIn, leitmotifs }: { cue: MusicCue; usedIn: string[]; leitmotifs: Leitmotif[] }) {
  const advanced = useAdvanced();
  const motifs = (cue.leitmotif_ids ?? []).map((id) => leitmotifs.find((l) => l.id === id)?.label).filter((x): x is string => !!x);
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <Badge tone="primary">{musicFunctionLabel(cue.function)}</Badge>
        <Intensity value={cue.intensity} />
      </div>
      <div className="min-w-0">
        <h3 className="truncate text-sm font-semibold text-foreground" title={cue.label}>
          {cue.label}
        </h3>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {usedIn.length ? `Suena en ${usedIn.map((c) => episodeLabel(c)).join(", ")}` : "Aún no suena en ningún episodio"}
        </p>
        {motifs.length > 0 && <p className="mt-0.5 truncate text-xs text-muted-foreground">Con {motifs.join(", ")}</p>}
      </div>
      {advanced && (
        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex flex-wrap gap-1">
            <Badge className="font-mono">{cue.id}</Badge>
            <Badge className="font-mono">{cue.function}</Badge>
            {cue.tempo_bpm != null && <Badge className="tabular-nums">{cue.tempo_bpm} bpm</Badge>}
            {(cue.leitmotif_ids ?? []).map((id) => (
              <Badge key={id} className="font-mono">
                {id}
              </Badge>
            ))}
          </div>
          <TechField label="Descripción para el modelo" value={cue.prompt} />
          <TechField label="Instrumentos" value={cue.instruments} clamp={2} />
          <AssetMeta asset={cue.demo} />
        </div>
      )}
      <Demo asset={cue.demo} slot={cue.id} size="sm" className="mt-auto" />
    </Card>
  );
}

// ───────────────────────── Motivos (leitmotivs) ─────────────────────────

const OWNER: Record<Leitmotif["owner"]["kind"], { label: string; icon: LucideIcon }> = {
  character: { label: "Personaje", icon: User },
  location: { label: "Lugar", icon: MapPin },
  people: { label: "Pueblo", icon: Users },
  idea: { label: "Idea", icon: Lightbulb },
};

function LeitmotifCard({ lm }: { lm: Leitmotif }) {
  const advanced = useAdvanced();
  const owner = OWNER[lm.owner.kind] ?? OWNER.idea;
  const Icon = owner.icon;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-sm font-semibold text-foreground" title={lm.label}>
            {lm.label}
          </h3>
          <p className="line-clamp-2 text-xs text-muted-foreground">
            {owner.label}
            {lm.owner.name ? ` · ${lm.owner.name}` : ""}
          </p>
        </div>
      </div>
      {advanced && (
        <div className="space-y-3 border-t border-border pt-3">
          <Badge className="font-mono">{lm.id}</Badge>
          <TechField label="Cómo suena (para el modelo)" value={lm.description} />
          <TechField label="Instrumentos" value={lm.instruments} clamp={2} />
        </div>
      )}
    </Card>
  );
}

// ───────────────────────── Sección ─────────────────────────

export function MusicKitView() {
  const advanced = useAdvanced();
  const graph = useStudio((s) => s.graph);
  const runTool = useStudio((s) => s.runTool);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const kit = graph?.series.music_spec;

  if (!kit) {
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-[1120px] px-8 py-8">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Música</h1>
          <p className="mb-8 mt-1 max-w-2xl text-sm text-muted-foreground">
            La banda sonora de tu serie: un tema principal, motivos para los personajes y piezas para cada momento. Todos los episodios la comparten.
          </p>
          <EmptyState
            icon={<Music />}
            title="Tu serie aún no tiene música"
            description="El Director compone un tema principal, un motivo para cada personaje y piezas para la calma, la tensión o la emoción. Hace falta para montar los episodios."
            action={
              <Button onClick={() => setComposerDraft(ASK_KIT)}>
                <MessageSquarePlus /> Pídele al Director el kit musical
              </Button>
            }
            className="py-16"
          />
        </div>
      </div>
    );
  }

  // En qué episodios suena cada cue: por su id o, si el montaje lo eligió por función, por la función.
  const usedIn = new Map<string, string[]>();
  const add = (cueId: string, code: string) => {
    const list = usedIn.get(cueId) ?? [];
    if (!list.includes(code)) list.push(code);
    usedIn.set(cueId, list);
  };
  for (const n of graph.nodes) {
    for (const m of n.montage?.music ?? []) {
      if (m.cue_id) add(m.cue_id, n.code);
      else {
        const fn = /^\s*([A-Za-zÀ-ſ_-]+) music:/i.exec(m.prompt ?? "")?.[1]?.toLowerCase();
        if (fn) for (const c of kit.cues.filter((c) => c.function.toLowerCase() === fn)) add(c.id, n.code);
      }
    }
  }
  const order = (code: string) => graph.nodes.findIndex((n) => n.code === code);
  for (const [k, v] of usedIn) usedIn.set(k, [...v].sort((a, b) => order(a) - order(b)));

  const demos = [kit.main_theme.demo, ...kit.cues.map((c) => c.demo)].filter((d) => d?.url).length;
  const approve = async () => {
    setApproving(true);
    const out = await runTool("approve_music_kit", {});
    setApproving(false);
    if (out.code === "cancelled") return;
    const ok = out.status === "ok";
    setNotice({ ok, text: advanced || !ok ? out.message : "Música aprobada. Ya puedes montar los episodios." });
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1120px] space-y-8 px-8 py-8">
        {/* Cabecera */}
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">Música</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              La banda sonora de tu serie: un tema principal, motivos para los personajes y piezas para cada momento. Todos los episodios la comparten.
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            {kit.approved_at ? (
              <Badge tone="success">
                <Check /> Aprobada {humanDate(kit.approved_at).replace(/ a las .*$/, "")}
              </Badge>
            ) : (
              <Button onClick={approve} disabled={approving}>
                <Check /> {approving ? "Aprobando…" : "Aprobar la música"}
              </Button>
            )}
            {!kit.approved_at && <span className="text-xs text-muted-foreground">Hace falta para montar los episodios.</span>}
          </div>
        </div>

        {notice && (
          <p
            className={cn(
              "whitespace-pre-line rounded-lg border px-3 py-2 text-sm text-foreground",
              notice.ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10",
            )}
          >
            {notice.text}
          </p>
        )}

        <MainThemeHero kit={kit} />

        {/* Piezas */}
        <section className="space-y-4">
          <SectionHeader
            title={
              <>
                Piezas para cada momento <span className="ml-1 text-sm font-normal tabular-nums text-muted-foreground">{kit.cues.length}</span>
              </>
            }
            description={
              <>
                Cada escena usa la pieza que pide su momento. Escúchalas y, si quieres cambiar alguna, pídeselo al Director.
                {advanced && <span className="tabular-nums"> Muestras creadas: {demos}/{kit.cues.length + 1}.</span>}
              </>
            }
          />
          {kit.cues.length ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {kit.cues.map((c) => (
                <CueCard key={c.id} cue={c} usedIn={usedIn.get(c.id) ?? []} leitmotifs={kit.leitmotifs} />
              ))}
            </div>
          ) : (
            <EmptyState
              title="Aún no hay piezas"
              description="Pídele al Director piezas para la calma, la tensión, la batalla o la emoción."
              action={
                <Button variant="outline" onClick={() => setComposerDraft("Añade al kit musical piezas para cada momento de la historia.")}>
                  <MessageSquarePlus /> Pedírselo al Director
                </Button>
              }
            />
          )}
        </section>

        {/* Motivos */}
        <section className="space-y-4">
          <SectionHeader
            title={
              <>
                Motivos de los personajes <span className="ml-1 text-sm font-normal tabular-nums text-muted-foreground">{kit.leitmotifs.length}</span>
              </>
            }
            description="Melodías que vuelven cada vez que aparece un personaje, un lugar o una idea."
          />
          {kit.leitmotifs.length ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {kit.leitmotifs.map((lm) => (
                <LeitmotifCard key={lm.id} lm={lm} />
              ))}
            </div>
          ) : (
            <EmptyState
              title="Sin motivos"
              description="Puedes pedirle al Director una melodía para cada personaje importante."
              action={
                <Button variant="outline" onClick={() => setComposerDraft("Añade al kit musical un motivo para cada personaje importante.")}>
                  <MessageSquarePlus /> Pedírselo al Director
                </Button>
              }
            />
          )}
        </section>

        {/* Música dentro de la escena (notas para el modelo, en inglés): solo Avanzado */}
        {advanced && kit.source_music_notes && (
          <Card className="space-y-2 p-4">
            <div className="text-sm font-semibold">Música dentro de la escena</div>
            <p className="text-xs text-muted-foreground">La que suena en la propia escena (una radio, un músico…).</p>
            <TechField label="Notas" value={kit.source_music_notes} />
          </Card>
        )}

        {advanced && (
          <p className="text-xs tabular-nums text-muted-foreground">
            Actualizado: {kit.updated_at}
            {kit.approved_at ? ` · aprobado: ${kit.approved_at}` : ""}. Al cambiar una pieza hay que volver a aprobar.
          </p>
        )}
      </div>
    </div>
  );
}
