"use client";
/**
 * Frases de un episodio en un idioma de doblaje: quién habla, el original y la traducción (editable en
 * línea: guarda al salir del campo o con Intro, Esc deshace), el encaje de duración con la frase original,
 * el estado de su voz y la comprobación de la toma, y un botón para escucharla.
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Ear, Loader2, Pause, Play } from "lucide-react";
import type { Character, DialogueLine, Job } from "@/lib/types";
import type { ToolOutcome } from "@/lib/tools-client";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import { DUB_MAX_STRETCH, LINE_DUB_STATE, dubFit, formatDuration, languageName, languageShort, lineDubState, type DubFit } from "./dub-utils";

const GRID =
  "grid gap-x-4 gap-y-2 [grid-template-areas:'who_status_play'_'text_text_text'_'fit_fit_fit'] grid-cols-[minmax(0,1fr)_auto_auto] " +
  "@[50rem]:[grid-template-areas:'who_text_fit_status_play'] @[50rem]:grid-cols-[148px_minmax(0,1fr)_104px_120px_32px]";

export function DubLinesTable({
  lines,
  lang,
  originalLang,
  characters,
  clipNo,
  jobs,
  translating,
  readOnly,
  onSave,
}: {
  lines: DialogueLine[];
  lang: string;
  originalLang: string;
  characters: Character[];
  /** shot_id → número del clip en el episodio. */
  clipNo: Map<string, number>;
  jobs: Job[];
  /** La traducción sigue en marcha: las frases sin texto se ven como esqueleto. */
  translating: boolean;
  readOnly: boolean;
  onSave: (line: DialogueLine, text: string) => Promise<ToolOutcome>;
}) {
  return (
    <div className="@container">
      <div role="table" aria-label={`Frases en ${languageName(lang).toLowerCase()}`}>
        <div role="row" className={cn(GRID, "hidden border-b border-border px-5 pb-2 pt-3 @[50rem]:grid")}>
          {[
            ["who", "Quién"],
            ["text", "Frase"],
            ["fit", "Duración"],
            ["status", "Estado"],
          ].map(([area, label]) => (
            <span key={area} role="columnheader" style={{ gridArea: area }} className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              {label}
            </span>
          ))}
          <span role="columnheader" style={{ gridArea: "play" }} className="sr-only">
            Escuchar
          </span>
        </div>
        <div className="divide-y divide-border">
          {lines.map((l) => (
            <DubLineRow
              key={l.id}
              line={l}
              lang={lang}
              originalLang={originalLang}
              character={l.character_id ? characters.find((c) => c.id === l.character_id) : undefined}
              clip={l.shot_id ? clipNo.get(l.shot_id) : undefined}
              jobs={jobs}
              translating={translating}
              readOnly={readOnly}
              onSave={onSave}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DubLineRow({
  line,
  lang,
  originalLang,
  character,
  clip,
  jobs,
  translating,
  readOnly,
  onSave,
}: {
  line: DialogueLine;
  lang: string;
  originalLang: string;
  character?: Character;
  clip?: number;
  jobs: Job[];
  translating: boolean;
  readOnly: boolean;
  onSave: (line: DialogueLine, text: string) => Promise<ToolOutcome>;
}) {
  const t = line.translations?.[lang] ?? null;
  const state = lineDubState(line, lang, jobs);
  const st = LINE_DUB_STATE[state];
  const fit = dubFit(line, t);
  const narration = line.kind === "narration" || character?.kind === "narrator";
  const name = narration ? "Narrador" : character?.name || line.speaker || "Personaje";
  const heard = t?.qa && t.qa.ok === false ? t.qa.heard?.trim() : null;

  return (
    <div role="row" className={cn(GRID, "items-start px-5 py-3.5 transition-colors hover:bg-surface-2/30")}>
      {/* Quién */}
      <div role="cell" style={{ gridArea: "who" }} className="flex min-w-0 items-center gap-2.5 @[50rem]:pt-0.5">
        <Avatar src={narration ? null : character?.portrait_url} name={name} />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-foreground" title={name}>
            {name}
          </div>
          <div className="truncate text-xs text-muted-foreground">{narration ? "Voz en off" : clip ? `Clip ${clip}` : "Diálogo"}</div>
        </div>
      </div>

      {/* Original y traducción */}
      <div role="cell" style={{ gridArea: "text" }} className="min-w-0">
        <div className="flex items-start gap-2.5">
          <LangTag code={originalLang} title={`Original · ${languageName(originalLang)}`} />
          <p className="min-w-0 flex-1 py-px text-sm leading-relaxed text-muted-foreground">{line.text}</p>
        </div>
        <div className="mt-1.5 flex items-start gap-2.5">
          <TranslationEditor
            key={lang}
            lang={lang}
            value={t?.text ?? ""}
            skeleton={translating && !t?.text}
            readOnly={readOnly || (translating && !t?.text)}
            onSave={(text) => onSave(line, text)}
          />
        </div>
        {heard != null && (
          <p className="ml-[38px] mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-warning">
            <Ear className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
              La toma no dice el texto. Se oye: <span className="text-foreground/90">«{heard || "nada"}»</span>
            </span>
          </p>
        )}
        {t?.edited && <p className="ml-[38px] mt-1 text-xs text-muted-foreground">Corregida por ti</p>}
      </div>

      {/* Encaje de duración */}
      <div role="cell" style={{ gridArea: "fit" }} className="min-w-0 @[50rem]:pt-0.5">
        <FitCell fit={fit} />
      </div>

      {/* Estado */}
      <div role="cell" style={{ gridArea: "status" }} className="flex justify-end @[50rem]:justify-start @[50rem]:pt-0.5">
        <Badge tone={st.tone} title={state === "stale" ? "Has cambiado el texto después de generar su voz: vuelve a generarla." : undefined}>
          {state === "voicing" && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
          {st.label}
        </Badge>
      </div>

      {/* Escuchar */}
      <div role="cell" style={{ gridArea: "play" }} className="flex justify-end">
        {t?.audio_url ? <TakeButton src={t.audio_url} label={`la frase de ${name} en ${languageName(lang).toLowerCase()}`} /> : <span className="size-8" aria-hidden />}
      </div>
    </div>
  );
}

// ───────────────────────── Piezas ─────────────────────────

function Avatar({ src, name }: { src?: string | null; name: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-2 text-xs font-semibold text-muted-foreground">
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- retrato del CDN
        <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="absolute inset-0 size-full object-cover" />
      ) : (
        name.charAt(0).toUpperCase()
      )}
    </span>
  );
}

export function LangTag({ code, title, tone = "muted", children }: { code: string; title: string; tone?: "muted" | "primary"; children?: React.ReactNode }) {
  return (
    <span
      title={title}
      className={cn(
        "mt-0.5 flex h-5 w-7 shrink-0 items-center justify-center rounded text-[11px] font-semibold tabular-nums leading-none [&_svg]:size-3",
        tone === "primary" ? "bg-primary/15 text-primary" : "bg-surface-2 text-muted-foreground",
      )}
    >
      {children ?? languageShort(code)}
    </span>
  );
}

type SaveState = "idle" | "saving" | "saved" | "error";

/** Traducción editable: parece texto hasta que pasas por encima; guarda al salir o con Intro. */
export function TranslationEditor({
  lang,
  value,
  skeleton,
  readOnly,
  allowEmpty,
  placeholder,
  onSave,
}: {
  lang: string;
  value: string;
  skeleton: boolean;
  readOnly: boolean;
  /** Dejarlo vacío guarda "" (borra la traducción) en vez de deshacer. */
  allowEmpty?: boolean;
  placeholder?: string;
  onSave: (text: string) => Promise<ToolOutcome>;
}) {
  const [v, setV] = useState(value);
  const [prev, setPrev] = useState(value);
  const [save, setSave] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  if (value !== prev) {
    setPrev(value);
    setV(value);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [v, skeleton]);

  useEffect(() => {
    if (save !== "saved") return;
    const t = setTimeout(() => setSave("idle"), 1600);
    return () => clearTimeout(t);
  }, [save]);

  const commit = async () => {
    const text = v.trim();
    if (text === value.trim()) {
      if (v !== value) setV(value);
      return;
    }
    if (!text && !allowEmpty) {
      setV(value);
      return;
    }
    setSave("saving");
    setError(null);
    const out = await onSave(text);
    if (out.status === "ok") setSave("saved");
    else {
      setSave("error");
      setError(out.message || "No se ha podido guardar.");
    }
  };

  const tag = (
    <LangTag code={lang} tone="primary" title={save === "saving" ? "Guardando…" : save === "saved" ? "Guardado" : `${languageName(lang)} · pulsa el texto para corregirlo`}>
      {save === "saving" ? <Loader2 className="animate-spin" /> : save === "saved" ? <Check strokeWidth={3} /> : undefined}
    </LangTag>
  );

  if (skeleton) {
    return (
      <>
        {tag}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1" aria-label="Traduciendo">
          <span className="h-3.5 w-4/5 animate-pulse rounded bg-muted/60" />
        </div>
      </>
    );
  }

  return (
    <>
      {tag}
      <div className="min-w-0 flex-1">
        <textarea
          ref={ref}
          value={v}
          rows={1}
          readOnly={readOnly}
          aria-label={`Traducción al ${languageName(lang).toLowerCase()}`}
          placeholder={placeholder ?? (readOnly ? "Sin traducir" : "Escribe la traducción")}
          onChange={(e) => {
            setV(e.target.value);
            if (save === "error") setSave("idle");
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setV(value);
              setSave("idle");
              requestAnimationFrame(() => ref.current?.blur());
            }
          }}
          className={cn(
            "-mx-[9px] -my-px block w-[calc(100%+18px)] resize-none overflow-hidden rounded-md border bg-transparent px-2 py-px text-sm leading-relaxed text-foreground outline-none transition placeholder:text-muted-foreground/60",
            readOnly
              ? "cursor-default border-transparent"
              : "border-transparent hover:border-border focus:border-primary focus:bg-background/60 focus-visible:ring-2 focus-visible:ring-ring/40",
            save === "error" && "border-danger/50",
          )}
        />
        {save === "error" && (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-danger">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="min-w-0">{error || "No se ha guardado el cambio."}</span>
            <button type="button" onClick={() => void commit()} className="shrink-0 rounded font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Reintentar
            </button>
          </p>
        )}
      </div>
    </>
  );
}

function FitCell({ fit }: { fit: DubFit }) {
  if (fit.original == null && fit.dubbed == null) {
    return (
      <span className="text-xs text-muted-foreground" title="La duración de la frase original se mide al montar el episodio.">
        —
      </span>
    );
  }
  const pct = fit.ratio != null ? Math.round((fit.ratio - 1) * 100) : null;
  const title =
    fit.ratio == null
      ? fit.dubbed == null
        ? `La frase original dura ${formatDuration(fit.original)}${fit.estimated ? " (estimada)" : ""}. Cuando tenga voz verás si encaja.`
        : `La toma doblada dura ${formatDuration(fit.dubbed)}.`
      : fit.tooLong
        ? `La toma doblada dura un ${pct} % más que la original. Se acelera hasta ${DUB_MAX_STRETCH.toLocaleString("es-ES")}× y, si aun así no cabe, conviene acortar la traducción.`
        : `La toma doblada encaja con la original (${formatDuration(fit.original)} → ${formatDuration(fit.dubbed)}).`;
  return (
    <div title={title} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 @[50rem]:block">
      <div className="whitespace-nowrap text-xs tabular-nums text-foreground/90">
        <span className={cn(fit.estimated && "text-muted-foreground")}>{formatDuration(fit.original)}</span>
        <span className="mx-1 text-muted-foreground/60">→</span>
        <span className={cn(fit.tooLong && "font-medium text-warning")}>{formatDuration(fit.dubbed)}</span>
      </div>
      <div className={cn("whitespace-nowrap text-xs", fit.tooLong ? "text-warning" : "text-muted-foreground")}>
        {fit.ratio == null ? (fit.dubbed == null ? (fit.estimated ? "Sin toma · estimada" : "Sin toma aún") : "Toma doblada") : fit.tooLong ? `Dura un ${pct} % más` : pct != null && pct > 0 ? `+${pct} % · encaja` : "Encaja"}
      </div>
    </div>
  );
}

let playingTake: HTMLAudioElement | null = null;

/** Botón redondo para escuchar una toma; solo suena una a la vez. */
function TakeButton({ src, label }: { src: string; label: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const a = ref.current;
    return () => {
      if (a && playingTake === a) playingTake = null;
    };
  }, []);
  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      if (playingTake && playingTake !== a) playingTake.pause();
      playingTake = a;
      a.currentTime = 0;
      void a.play().catch(() => setError(true));
    } else a.pause();
  };
  return (
    <>
      <audio ref={ref} src={src} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => setOn(false)} onError={() => setError(true)} className="hidden" />
      <button
        type="button"
        onClick={toggle}
        disabled={error}
        title={error ? "No se puede reproducir esta toma" : on ? "Pausar" : `Escuchar ${label}`}
        aria-label={on ? "Pausar" : `Escuchar ${label}`}
        className={cn(
          "inline-flex size-8 shrink-0 items-center justify-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 [&_svg]:size-3.5",
          on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-primary/10 hover:text-primary",
        )}
      >
        {on ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
      </button>
    </>
  );
}
