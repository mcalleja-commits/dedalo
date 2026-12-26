"use client";
/**
 * «Ficha y portada» de un doblaje: lo que verá el espectador del portal en ese idioma.
 *  - Publicación en el portal (`set_language_published`).
 *  - Portada del idioma junto a la original (`generate_dub_cover`, de pago: confirma el coste).
 *  - Textos traducidos de la serie, de cada temporada o acto y de cada episodio, junto al original,
 *    editables (`update_dub_text`; vacío = borrar la traducción). Marca las que faltan y las viejas.
 */
import { useMemo, useState } from "react";
import { ChevronRight, ImageIcon, Loader2, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { isActiveJobStatus, type SeriesGraph, type SeriesLanguage, type TranslationEntity, type TranslationField } from "@/lib/types";
import type { ToolOutcome } from "@/lib/tools-client";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { readingOrder, seasonNoun } from "@/lib/seasons";
import { coverIsStale } from "@/lib/i18n/languages";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, MediaThumb } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";
import { episodeOptionLabel } from "../episode/episode-utils";
import { LangTag, TranslationEditor } from "./DubLinesTable";
import { findTranslation, languageName, textTranslationState, toolErrorText, type TextTranslationState } from "./dub-utils";
import { useDubTool } from "./useDubTool";

const FIELD_LABEL: Record<TranslationField, string> = {
  title: "Título",
  logline: "Resumen en una frase",
  synopsis: "Sinopsis",
  genre: "Género",
  summary: "Resumen",
  decision_prompt: "Pregunta de la decisión",
  ending_label: "Nombre del final",
  label: "Opción",
};

interface TextField {
  entity: TranslationEntity;
  entityId: string;
  field: TranslationField;
  original: string;
  /** Etiqueta propia (las opciones: «Opción A»); si falta, la del campo. */
  title?: string;
}

interface TextGroup {
  id: string;
  title: string;
  fields: TextField[];
}

const has = (v: string | null | undefined): v is string => !!v && v.trim().length > 0;

/** Campos con texto original, agrupados como los ve el espectador: la serie, sus temporadas y sus episodios. */
function buildGroups(graph: SeriesGraph, advanced: boolean): { series: TextGroup; seasons: TextGroup[]; episodes: TextGroup[] } {
  const s = graph.series;
  const f = (entity: TranslationEntity, entityId: string, field: TranslationField, original: string | null | undefined): TextField[] =>
    has(original) ? [{ entity, entityId, field, original }] : [];
  const series: TextGroup = {
    id: "series",
    title: "La serie",
    fields: [...f("series", s.id, "title", s.title), ...f("series", s.id, "logline", s.logline), ...f("series", s.id, "synopsis", s.synopsis), ...f("series", s.id, "genre", s.genre)],
  };
  const seasons = [...(graph.seasons ?? [])]
    .sort((a, b) => a.number - b.number)
    .map((se) => ({ id: se.id, title: `${seasonNoun(se.kind)} ${se.number}`, fields: [...f("season", se.id, "title", se.title), ...f("season", se.id, "logline", se.logline)] }))
    .filter((g) => g.fields.length > 0);
  const interactive = s.format === "interactive";
  const episodes = readingOrder(graph.nodes, graph.choices)
    .map((n) => ({
      id: n.id,
      title: episodeOptionLabel(n, graph, advanced),
      fields: [
        ...f("episode", n.id, "title", n.title),
        ...f("episode", n.id, "summary", n.summary),
        ...(interactive ? f("episode", n.id, "decision_prompt", n.decision_prompt) : []),
        ...(n.is_ending ? f("episode", n.id, "ending_label", n.ending_label) : []),
        // Opciones que el espectador elige al final del episodio (solo en film interactivo).
        ...(interactive
          ? graph.choices
              .filter((c) => c.from_node_id === n.id)
              .sort((a, b) => a.order_index - b.order_index)
              .flatMap((c, k) => f("choice", c.id, "label", c.label).map((x) => ({ ...x, title: `Opción ${String.fromCharCode(65 + k)}` })))
          : []),
      ],
    }))
    .filter((g) => g.fields.length > 0);
  return { series, seasons, episodes };
}

export function DubListingPanel({ graph, language, readOnly }: { graph: SeriesGraph; language: SeriesLanguage; readOnly: boolean }) {
  const advanced = useAdvanced();
  const lang = language.lang;
  const lower = languageName(lang).toLowerCase();
  const groups = useMemo(() => buildGroups(graph, advanced), [graph, advanced]);
  const all = [groups.series, ...groups.seasons, ...groups.episodes];
  const states = all.flatMap((g) => g.fields.map((x) => textTranslationState(findTranslation(graph, lang, x.entity, x.entityId, x.field), x.original)));
  const missing = states.filter((x) => x === "missing").length;
  const stale = states.filter((x) => x === "stale").length;

  return (
    <div className="space-y-8 px-5 pb-6 pt-5">
      <PublishRow language={language} readOnly={readOnly} description={`Si lo publicas, quien vea la serie en el portal podrá elegir ${lower}. Los episodios sin montar en ${lower} se verán en el idioma original.`} />

      <CoverSection graph={graph} language={language} readOnly={readOnly} />

      <section>
        <div className="mb-3 flex flex-wrap items-end gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-foreground">Textos de la ficha</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Títulos y resúmenes que verá el espectador en {lower}. Pulsa uno para corregirlo; si lo vacías, se mostrará el original.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {missing > 0 && <Badge tone="neutral">{missing === 1 ? "1 falta" : `${missing} faltan`}</Badge>}
            {stale > 0 && <Badge tone="warning">{stale === 1 ? "1 desactualizada" : `${stale} desactualizadas`}</Badge>}
            {missing === 0 && stale === 0 && <Badge tone="success">Todo traducido</Badge>}
          </div>
        </div>
        <div className="overflow-hidden rounded-lg border border-border">
          <TextGroupBlock graph={graph} lang={lang} group={groups.series} readOnly={readOnly} defaultOpen />
          {groups.seasons.map((g) => (
            <TextGroupBlock key={g.id} graph={graph} lang={lang} group={g} readOnly={readOnly} />
          ))}
          {groups.episodes.map((g) => (
            <TextGroupBlock key={g.id} graph={graph} lang={lang} group={g} readOnly={readOnly} />
          ))}
        </div>
      </section>
    </div>
  );
}

// ───────────────────────── Publicación ─────────────────────────

/** Interruptor «Publicado en el portal» de un idioma (también el original). */
export function PublishRow({ language, readOnly, description, compact }: { language: Pick<SeriesLanguage, "lang" | "published">; readOnly: boolean; description?: string; compact?: boolean }) {
  const advanced = useAdvanced();
  const { direct } = useDubTool();
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const published = pending ?? !!language.published;

  const toggle = async (next: boolean) => {
    setPending(next);
    setError(null);
    const out = await direct("set_language_published", { language: language.lang, published: next });
    setPending(null);
    if (out.status !== "ok") setError(toolErrorText(out, next ? "No se ha podido publicar." : "No se ha podido retirar del portal.", advanced));
  };

  return (
    <div className={cn("flex items-start gap-3", !compact && "rounded-lg border border-border bg-surface-2/40 px-4 py-3")}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          Publicado en el portal
          <Badge tone={published ? "success" : "neutral"}>{published ? "Visible" : "Oculto"}</Badge>
        </div>
        {description && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>}
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
      <Switch
        checked={published}
        onChange={(v) => void toggle(v)}
        busy={pending !== null}
        disabled={readOnly}
        label={`Publicar en el portal en ${languageName(language.lang).toLowerCase()}`}
        className="mt-0.5"
      />
    </div>
  );
}

// ───────────────────────── Portada ─────────────────────────

function CoverSection({ graph, language, readOnly }: { graph: SeriesGraph; language: SeriesLanguage; readOnly: boolean }) {
  const advanced = useAdvanced();
  const jobs = useStudio((s) => s.jobs);
  const setView = useStudio((s) => s.setView);
  const { confirmed } = useDubTool();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const lang = language.lang;
  const name = languageName(lang);
  const lower = name.toLowerCase();
  const original = graph.series.cover_url ?? null;
  const ratio = (graph.series.aspect_ratio ?? "9:16").replace(":", "/");
  const job = jobs.find((j) => j.target?.entity === "cover" && j.target.slot === lang && isActiveJobStatus(j.status));
  const outdated = coverIsStale(language, original);

  const create = async () => {
    setBusy(true);
    setNotice(null);
    const out: ToolOutcome = await confirmed("generate_dub_cover", { language: lang });
    setBusy(false);
    if (out.code === "cancelled") return;
    setNotice(
      out.status === "ok"
        ? { ok: true, text: advanced && out.message ? out.message : `Creando la portada en ${lower}. Aparecerá aquí en un minuto.` }
        : { ok: false, text: toolErrorText(out, `No se ha podido crear la portada en ${lower}.`, advanced) },
    );
  };

  const creating = busy || !!job;
  return (
    <section>
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-foreground">Portada</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">La misma ilustración, con el título en {lower}.</p>
      </div>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="grid grid-cols-2 gap-4" style={{ width: "min(100%, 392px)" }}>
          <figure className="min-w-0">
            <MediaThumb src={original} ratio={ratio} alt={`Portada original`} fallback={<span>Sin portada todavía</span>} />
            <figcaption className="mt-2 text-xs text-muted-foreground">Original · {languageName(graph.series.language)}</figcaption>
          </figure>
          <figure className="min-w-0">
            <MediaThumb
              src={language.cover_url}
              ratio={ratio}
              alt={`Portada en ${lower}`}
              className={cn(!language.cover_url && "border-dashed")}
              fallback={
                <span className="flex flex-col items-center gap-2">
                  <ImageIcon className="size-5" />
                  Aún sin portada en {lower}
                </span>
              }
              overlay={
                job ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/75 text-center backdrop-blur-[2px]">
                    <Loader2 className="size-5 animate-spin text-primary" />
                    <span className="px-2 text-xs font-medium text-foreground">{job.status === "queued" ? "Esperando turno" : "Creando portada…"}</span>
                  </div>
                ) : undefined
              }
            />
            <figcaption className="mt-2 text-xs text-muted-foreground">{name}</figcaption>
          </figure>
        </div>

        <div className="min-w-0 flex-1 basis-[240px] space-y-3">
          {outdated && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span>
                <span className="font-medium">Portada desactualizada:</span> la original ha cambiado. Vuelve a crearla para que sea la misma ilustración.
              </span>
            </p>
          )}
          {language.cover_title_text && (
            <p className="text-xs text-muted-foreground">
              Título en la portada: <span className="text-foreground/90">«{language.cover_title_text}»</span>
            </p>
          )}
          {original ? (
            <Button variant="outline" size="sm" className="h-9" onClick={() => void create()} disabled={readOnly || creating} title="Te enseña el coste antes de crearla">
              {creating ? <Loader2 className="animate-spin" /> : language.cover_url ? <RefreshCw /> : <Sparkles />}
              {creating ? "Creando portada…" : language.cover_url ? "Volver a crearla" : `Crear portada en ${lower}`}
            </Button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Primero hace falta la portada original de la serie.</p>
              <Button variant="outline" size="sm" className="h-9" onClick={() => setView("story")}>
                Ir a Historia
              </Button>
            </div>
          )}
          {notice && (
            <p className={cn("rounded-lg border px-3 py-2 text-xs leading-relaxed text-foreground", notice.ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10")}>{notice.text}</p>
          )}
        </div>
      </div>
    </section>
  );
}

// ───────────────────────── Textos ─────────────────────────

const STATE_BADGE: Record<TextTranslationState, { label: string; tone: "neutral" | "warning" | "success" } | null> = {
  ok: null,
  edited: null,
  stale: { label: "Desactualizada", tone: "warning" },
  missing: { label: "Falta", tone: "neutral" },
};

function TextGroupBlock({ graph, lang, group, readOnly, defaultOpen }: { graph: SeriesGraph; lang: string; group: TextGroup; readOnly: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const states = group.fields.map((x) => textTranslationState(findTranslation(graph, lang, x.entity, x.entityId, x.field), x.original));
  const missing = states.filter((x) => x === "missing").length;
  const stale = states.filter((x) => x === "stale").length;
  return (
    <div className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-full items-center gap-2.5 px-4 text-left transition hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{group.title}</span>
        {stale > 0 && <span className="shrink-0 text-xs tabular-nums text-warning">{stale === 1 ? "1 desactualizada" : `${stale} desactualizadas`}</span>}
        {missing > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{missing === 1 ? "1 falta" : `${missing} faltan`}</span>}
        {missing === 0 && stale === 0 && <span className="shrink-0 text-xs text-muted-foreground">Traducido</span>}
      </button>
      {open && (
        <div className="@container divide-y divide-border border-t border-border bg-background/30">
          {group.fields.map((x, i) => (
            <TextFieldRow key={`${x.entity}-${x.entityId}-${x.field}`} graph={graph} lang={lang} field={x} state={states[i]} readOnly={readOnly} />
          ))}
        </div>
      )}
    </div>
  );
}

function TextFieldRow({ graph, lang, field, state, readOnly }: { graph: SeriesGraph; lang: string; field: TextField; state: TextTranslationState; readOnly: boolean }) {
  const advanced = useAdvanced();
  const { direct } = useDubTool();
  const t = findTranslation(graph, lang, field.entity, field.entityId, field.field);
  const badge = STATE_BADGE[state];
  const save = async (text: string): Promise<ToolOutcome> => {
    const out = await direct("update_dub_text", { language: lang, entity: field.entity, entity_id: field.entityId, field: field.field, text });
    return out.status === "ok" ? out : { ...out, status: "error", message: toolErrorText(out, "No se ha guardado el cambio.", advanced) };
  };
  return (
    <div className="grid gap-x-4 gap-y-2 px-4 py-3 @[44rem]:grid-cols-[148px_minmax(0,1fr)_120px]">
      <div className="text-xs font-medium text-muted-foreground @[44rem]:pt-1">{field.title ?? FIELD_LABEL[field.field]}</div>
      <div className="min-w-0">
        <div className="flex items-start gap-2.5">
          <LangTag code={graph.series.language} title={`Original · ${languageName(graph.series.language)}`} />
          <p className="min-w-0 flex-1 whitespace-pre-line py-px text-sm leading-relaxed text-muted-foreground">{field.original}</p>
        </div>
        <div className="mt-1.5 flex items-start gap-2.5">
          <TranslationEditor
            key={lang}
            lang={lang}
            value={t?.text ?? ""}
            skeleton={false}
            readOnly={readOnly}
            allowEmpty
            placeholder={readOnly ? "Sin traducir" : "Falta: escribe la traducción"}
            onSave={save}
          />
        </div>
        {state === "missing" && <p className="ml-[38px] mt-1 text-xs text-muted-foreground">Mientras falte, se mostrará en el idioma original.</p>}
        {state === "stale" && <p className="ml-[38px] mt-1 text-xs text-warning">El original ha cambiado desde que se tradujo. Revísala.</p>}
        {state === "edited" && <p className="ml-[38px] mt-1 text-xs text-muted-foreground">Corregida por ti</p>}
      </div>
      <div className="@[44rem]:pt-0.5 @[44rem]:text-right">{badge && <Badge tone={badge.tone}>{badge.label}</Badge>}</div>
    </div>
  );
}
