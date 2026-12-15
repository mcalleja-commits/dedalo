"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useStudio, type OptionsPart } from "@/lib/store";

/**
 * Tarjeta de opciones (present_options / show_visual_style_picker).
 *  - variant "styles": cuadrícula de tarjetas verticales con fotograma y nombre (catálogo de estilos).
 *  - con imágenes: grid de tarjetas con imagen y texto debajo.
 *  - sin imágenes: lista.
 */
export function OptionsCard({ part, disabled }: { part: OptionsPart; disabled: boolean }) {
  const [picked, setPicked] = useState<string | null>(null);

  const pick = (label: string) => {
    if (disabled) return;
    const s = useStudio.getState();
    if (s.streaming) return;
    setPicked(label);
    void s.send(part.variant === "styles" ? `Me quedo con el estilo «${label}»` : label);
  };

  if (part.variant === "styles") {
    return (
      <div className="my-2 rounded-xl border border-primary/25 bg-card/60 p-3">
        <p className="mb-2.5 text-[13px] font-medium">{part.question}</p>
        <div className="grid max-h-[26rem] grid-cols-3 gap-2 overflow-y-auto pr-1">
          {part.options.map((o) => {
            const recommended = o.description?.startsWith("Recomendado");
            return (
              <button
                key={o.label}
                onClick={() => pick(o.label)}
                disabled={disabled}
                aria-label={o.label}
                title={o.description}
                className={cn(
                  "group relative aspect-[3/4] overflow-hidden rounded-xl border border-border bg-muted text-left transition",
                  "hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  "disabled:cursor-default disabled:hover:border-border",
                  disabled && picked !== o.label && "opacity-60",
                  picked === o.label && "border-primary ring-2 ring-primary",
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
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2 pb-1.5 pt-6">
                  <div className="truncate text-[12px] font-semibold text-white drop-shadow">{o.label}</div>
                </div>
                {recommended && (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[9.5px] font-semibold text-primary-foreground">
                    Recomendado
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          ¿Ninguno te encaja? Pega una imagen de referencia o descríbeme el estilo con palabras.
        </p>
      </div>
    );
  }

  // Opciones con audio (muestras de voz, `design_character_voice`): reproductor + botón «Elegir» por
  // fila. El <audio> va FUERA del botón (no se puede anidar un control interactivo dentro de un
  // <button>, y darle a play no debe elegir la muestra).
  if (part.options.some((o) => o.audio_url)) {
    return (
      <div className="my-2 rounded-xl border border-primary/25 bg-card/60 p-3">
        <p className="mb-2.5 text-[13px] font-medium">{part.question}</p>
        <div className="flex flex-col gap-1.5">
          {part.options.map((o) =>
            o.audio_url ? (
              <div
                key={o.label}
                className={cn(
                  "flex flex-col gap-1.5 rounded-lg border border-border bg-background/50 px-3 py-2",
                  picked === o.label && "border-primary",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12.5px] font-medium">{o.label}</div>
                  <button
                    onClick={() => pick(o.label)}
                    disabled={disabled}
                    className="shrink-0 rounded-md border border-primary/40 px-2.5 py-1 text-[12px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:cursor-default disabled:opacity-60"
                  >
                    Elegir
                  </button>
                </div>
                {/* Línea propia a todo el ancho: en un panel estrecho, junto al texto y el botón, el
                    navegador encoge los controles y desaparece el play. */}
                <audio controls preload="none" src={o.audio_url} className="h-9 w-full" />
              </div>
            ) : (
              <button
                key={o.label}
                onClick={() => pick(o.label)}
                disabled={disabled}
                aria-label={o.label}
                className={cn(
                  "rounded-lg border border-border bg-background/50 px-3 py-2 text-left transition-colors hover:border-primary disabled:cursor-default disabled:opacity-60 disabled:hover:border-border",
                  picked === o.label && "border-primary",
                )}
              >
                <div className="text-[12.5px] font-medium">{o.label}</div>
                {o.description && <div className="text-[11px] text-muted-foreground">{o.description}</div>}
              </button>
            ),
          )}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">Las muestras son temporales: la que elijas se guarda de forma permanente.</p>
      </div>
    );
  }

  const hasImages = part.options.some((o) => o.image_url);
  return (
    <div className="my-2 rounded-xl border border-primary/25 bg-card/60 p-3">
      <p className="mb-2.5 text-[13px] font-medium">{part.question}</p>
      <div className={cn(hasImages ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "flex flex-col gap-1.5")}>
        {part.options.map((o) => (
          <button
            key={o.label}
            onClick={() => pick(o.label)}
            disabled={disabled}
            aria-label={o.label}
            className={cn(
              "rounded-lg border border-border bg-background/50 text-left transition-colors hover:border-primary disabled:cursor-default disabled:opacity-60 disabled:hover:border-border",
              hasImages ? "overflow-hidden" : "px-3 py-2",
              picked === o.label && "border-primary",
            )}
          >
            {o.image_url && (
              // eslint-disable-next-line @next/next/no-img-element -- URLs remotas arbitrarias (catálogo de estilos/portadas)
              <img src={o.image_url} alt={o.label} className="aspect-video w-full object-cover" />
            )}
            <div className={hasImages ? "px-2 py-1.5" : undefined}>
              <div className="text-[12.5px] font-medium">{o.label}</div>
              {o.description && <div className="text-[11px] text-muted-foreground">{o.description}</div>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
