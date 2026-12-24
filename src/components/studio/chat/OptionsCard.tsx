"use client";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio, type OptionsPart } from "@/lib/store";

/** Texto que se envía al elegir una opción (y con el que se reconoce después cuál se eligió). */
function messageFor(part: OptionsPart, label: string): string {
  return part.variant === "styles" ? `Me quedo con el estilo «${label}»` : label;
}

/**
 * Navegación con teclado dentro de la tarjeta: flechas para moverse entre opciones y 1–9 para elegir
 * directamente. Solo actúa con el foco dentro de la tarjeta (no roba teclas al cuadro de texto).
 */
function useOptionKeys(count: number, onPick: (i: number) => void, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!enabled || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "AUDIO" || target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("[data-option]:not(:disabled)") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key) && buttons.length) {
      e.preventDefault();
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
    } else if (/^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (i < count) {
        e.preventDefault();
        onPick(i);
      }
    }
  };
  return { ref, onKeyDown };
}

function KeyHint({ n, active }: { n: number; active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-medium tabular-nums transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background/60 text-muted-foreground group-hover:border-primary/50 group-hover:text-foreground",
      )}
    >
      {active ? <Check className="size-3" strokeWidth={3} /> : n}
    </span>
  );
}

/**
 * Tarjeta de opciones (present_options / show_visual_style_picker): la decisión principal del chat.
 *  - variant "styles": cuadrícula de tarjetas verticales con fotograma y nombre (catálogo de estilos).
 *  - con audio: muestras de voz con reproductor y «Elegir».
 *  - con imágenes: cuadrícula con imagen y texto debajo.
 *  - sin imágenes: lista de botones con número (1–9 eligen con el teclado).
 * Las tarjetas de turnos anteriores quedan desactivadas y plegadas en «pregunta · lo que elegiste».
 */
export function OptionsCard({ part, disabled: notLastTurn, answer }: { part: OptionsPart; disabled: boolean; answer?: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const characters = useStudio((s) => s.graph?.characters);
  const streaming = useStudio((s) => s.streaming);

  // Muestras de voz: el Director suele enseñar las de VARIOS personajes en un mismo turno y, al
  // elegir la primera, ese turno deja de ser el último. Por eso estas tarjetas siguen activas aunque
  // no sean del último turno, mientras sus muestras sigan siendo las vigentes del personaje (si se
  // pidieron «otras 3», el número ya apuntaría a otra muestra y la tarjeta queda desactivada).
  const audioUrls = part.options.flatMap((o) => (o.audio_url ? [o.audio_url] : []));
  const isAudio = audioUrls.length > 0;
  const current = new Set((characters ?? []).flatMap((c) => c.voice?.design?.previews?.map((p) => p.url) ?? []));
  const audioStillValid = isAudio && audioUrls.every((u) => current.has(u));
  const stale = isAudio && notLastTurn && !audioStillValid;
  const disabled = isAudio ? stale : notLastTurn;
  // Muestra ya elegida (chosen_index es 1|2|3), para marcarla al volver a la tarjeta.
  const chosenUrls = new Set(
    (characters ?? []).flatMap((c) => {
      const d = c.voice?.design;
      const url = d?.chosen_index ? d.previews[d.chosen_index - 1]?.url : undefined;
      return url ? [url] : [];
    }),
  );

  // Opción elegida: la que se acaba de pulsar o, en tarjetas antiguas, la que coincide con la respuesta.
  const chosen = picked ?? part.options.find((o) => answer != null && messageFor(part, o.label).trim() === answer.trim())?.label ?? null;

  const pick = (label: string) => {
    if (disabled) return;
    const s = useStudio.getState();
    if (s.streaming) return;
    setPicked(label);
    void s.send(messageFor(part, label));
  };

  const keys = useOptionKeys(part.options.length, (i) => pick(part.options[i].label), !disabled && !streaming);
  const busy = streaming && !disabled;

  // ── Tarjeta antigua: plegada en una línea con la respuesta ──
  if (disabled && !showPast) {
    return (
      <div className="rounded-xl border border-border/70 bg-card/30">
        <button
          onClick={() => setShowPast(true)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl"
          aria-expanded={false}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs text-muted-foreground">{part.question}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-foreground">
              {chosen ? (
                <>
                  <Check className="size-3.5 shrink-0 text-success" />
                  <span className="truncate">{chosen}</span>
                </>
              ) : (
                <span className="truncate text-muted-foreground">
                  {answer ? "Respondiste con tus palabras" : `${part.options.length} opciones`}
                </span>
              )}
            </span>
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </div>
    );
  }

  const frame = (children: ReactNode, footer?: ReactNode) => (
    <div
      ref={keys.ref}
      onKeyDown={keys.onKeyDown}
      role="group"
      aria-label={part.question}
      className={cn("rounded-xl border bg-card p-3", disabled ? "border-border/70" : "border-primary/30 shadow-sm shadow-black/20")}
    >
      <div className="mb-2.5 flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold leading-snug">{part.question}</p>
        {disabled && (
          <button
            onClick={() => setShowPast(false)}
            className="shrink-0 rounded-md px-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Plegar
          </button>
        )}
      </div>
      {children}
      {footer && <p className="mt-2.5 text-xs leading-snug text-muted-foreground">{footer}</p>}
    </div>
  );

  if (part.variant === "styles") {
    return frame(
      <div className="grid max-h-[26rem] grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2 overflow-y-auto pr-0.5">
        {part.options.map((o, i) => {
          const recommended = o.description?.startsWith("Recomendado");
          const isChosen = chosen === o.label;
          return (
            <button
              key={o.label}
              data-option
              onClick={() => pick(o.label)}
              disabled={disabled || busy}
              aria-label={`${i < 9 ? `${i + 1}. ` : ""}${o.label}`}
              aria-pressed={isChosen}
              title={o.description}
              className={cn(
                "group relative aspect-[3/4] overflow-hidden rounded-lg border border-border bg-surface-2 text-left transition",
                "hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "disabled:cursor-default disabled:hover:border-border",
                disabled && !isChosen && "opacity-50",
                isChosen && "border-primary ring-2 ring-primary",
              )}
            >
              {o.image_url && (
                // eslint-disable-next-line @next/next/no-img-element -- miniaturas remotas del catálogo (S3/CDN)
                <img
                  src={o.image_url}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105 group-disabled:scale-100"
                />
              )}
              <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/40 to-transparent px-2 pb-1.5 pt-6">
                <div className="truncate text-xs font-semibold text-white drop-shadow">{o.label}</div>
              </div>
              {recommended && (
                <span className="absolute left-1.5 top-1.5 inline-flex h-5 items-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                  Recomendado
                </span>
              )}
              {isChosen && (
                <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3" strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>,
      "¿Ninguno te encaja? Pega una imagen de referencia o descríbeme el estilo con palabras.",
    );
  }

  // Opciones con audio (muestras de voz, `design_character_voice`): reproductor + botón «Elegir» por
  // fila. El <audio> va FUERA del botón (no se puede anidar un control interactivo dentro de un
  // <button>, y darle a play no debe elegir la muestra).
  if (isAudio) {
    return frame(
      <div className="flex flex-col gap-2">
        {part.options.map((o, i) => {
          const isChosen = picked === o.label || (!!o.audio_url && chosenUrls.has(o.audio_url));
          return o.audio_url ? (
            <div
              key={o.label}
              className={cn("flex flex-col gap-2 rounded-lg border bg-background/40 px-3 py-2.5", isChosen ? "border-primary bg-primary/5" : "border-border")}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-sm font-medium">{o.label}</div>
                <button
                  data-option
                  onClick={() => pick(o.label)}
                  disabled={disabled || busy}
                  aria-label={`Elegir ${o.label}`}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
                    isChosen ? "border-primary bg-primary text-primary-foreground" : "border-primary/40 text-primary hover:bg-primary/10",
                  )}
                >
                  {isChosen ? (
                    <>
                      <Check className="size-3.5" /> Elegida
                    </>
                  ) : (
                    `Elegir${i < 9 ? ` · ${i + 1}` : ""}`
                  )}
                </button>
              </div>
              {/* Línea propia a todo el ancho: en un panel estrecho, junto al texto y el botón, el
                  navegador encoge los controles y desaparece el play. */}
              <audio controls preload="metadata" src={o.audio_url} className="h-9 w-full" />
            </div>
          ) : (
            <ListOption key={o.label} n={i + 1} label={o.label} description={o.description} chosen={chosen === o.label} disabled={disabled || busy} onPick={() => pick(o.label)} />
          );
        })}
      </div>,
      stale
        ? "Estas muestras ya no son las vigentes (se generaron otras): elige entre las más recientes."
        : "Las muestras son temporales: la que elijas se guarda de forma permanente.",
    );
  }

  const hasImages = part.options.some((o) => o.image_url);
  if (hasImages) {
    return frame(
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
        {part.options.map((o, i) => {
          const isChosen = chosen === o.label;
          return (
            <button
              key={o.label}
              data-option
              onClick={() => pick(o.label)}
              disabled={disabled || busy}
              aria-pressed={isChosen}
              className={cn(
                "group overflow-hidden rounded-lg border bg-background/40 text-left transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:border-border",
                isChosen ? "border-primary ring-1 ring-primary" : "border-border",
                disabled && !isChosen && "opacity-50",
              )}
            >
              {o.image_url && (
                // eslint-disable-next-line @next/next/no-img-element -- URLs remotas arbitrarias (catálogo de estilos/portadas)
                <img src={o.image_url} alt="" loading="lazy" className="aspect-video w-full bg-surface-2 object-cover" />
              )}
              <div className="flex items-start gap-2 px-2.5 py-2">
                <KeyHint n={i + 1} active={isChosen} />
                <div className="min-w-0">
                  <div className="text-sm font-medium leading-snug">{o.label}</div>
                  {o.description && <div className="mt-0.5 line-clamp-3 text-xs text-muted-foreground">{o.description}</div>}
                </div>
              </div>
            </button>
          );
        })}
      </div>,
    );
  }

  return frame(
    <div className="flex flex-col gap-1.5">
      {part.options.map((o, i) => (
        <ListOption key={o.label} n={i + 1} label={o.label} description={o.description} chosen={chosen === o.label} disabled={disabled || busy} onPick={() => pick(o.label)} />
      ))}
    </div>,
    !disabled ? "También puedes responder con tus palabras." : undefined,
  );
}

function ListOption({
  n,
  label,
  description,
  chosen,
  disabled,
  onPick,
}: {
  n: number;
  label: string;
  description?: string;
  chosen: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      data-option
      onClick={onPick}
      disabled={disabled}
      aria-pressed={chosen}
      className={cn(
        "group flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
        "hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-default disabled:hover:border-border disabled:hover:bg-background/40",
        chosen ? "border-primary bg-primary/10" : "border-border bg-background/40",
        disabled && !chosen && "opacity-60",
      )}
    >
      {n <= 9 ? <KeyHint n={n} active={chosen} /> : <span className="size-5 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium leading-5">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{description}</span>}
      </span>
      {!disabled && <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
    </button>
  );
}
