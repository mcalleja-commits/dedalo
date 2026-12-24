"use client";
import { AlertTriangle, Loader2, Mic, Shirt, User } from "lucide-react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import type { Character } from "@/lib/types";
import { elementAnyBusy, elementSlotState } from "./elements/elementJobs";
import { characterCover, lookCount, roleTone, splitRole } from "./cast/characterInfo";
import { NoImage, PlayVoiceButton, RemoteImage } from "./cast/shared";

/**
 * Tarjeta visual de un personaje en la rejilla de «Reparto»: retrato grande, nombre, papel en una
 * línea, insignias (papel, narrador, vestuarios), botón de escuchar su voz y estado si se está
 * generando alguna imagen. Al pulsarla se abre su panel de detalle (`CharacterDetail`).
 */
export function CharacterCard({ c, onOpen }: { c: Character; onOpen: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const refs = useStudio((s) => s.graph?.character_refs?.[c.id]);
  const isNarrator = c.kind === "narrator";
  const cover = isNarrator ? null : characterCover(c, refs ?? []);
  const { label, detail } = splitRole(c.role);
  const busy = elementAnyBusy(jobs, "character", c.id);
  const failed = !busy && !cover && elementSlotState(jobs, "character", c.id, "portrait_url").failed;
  const voiceUrl = c.voice?.sample_url ?? null;
  const looks = lookCount(c);
  const line = isNarrator ? "Voz en off de la serie" : detail ?? (c.age != null ? `${c.age} años` : "Sin papel definido todavía");

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      aria-label={`Abrir la ficha de ${c.name}`}
      className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-card/60 text-left transition hover:border-primary/40 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[3/4] overflow-hidden bg-surface-2">
        {cover ? (
          <RemoteImage key={cover} src={cover} alt={c.name} icon={<User />} className="object-top transition duration-500 group-hover:scale-[1.03]" />
        ) : isNarrator ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-b from-surface-2 to-card">
            <div className="flex size-16 items-center justify-center rounded-full bg-primary/10 text-primary ring-8 ring-primary/5">
              <Mic className="size-7" />
            </div>
            <span className="text-xs text-muted-foreground">Voz en off</span>
          </div>
        ) : (
          <NoImage icon={<User />} />
        )}

        {/* Degradado inferior para que los controles se lean sobre cualquier imagen. */}
        {cover && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent" />}

        <div className="absolute left-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap gap-1">
          {isNarrator ? (
            <ImageChip tone="primary">Narrador</ImageChip>
          ) : (
            label && <ImageChip tone={roleTone(label) === "primary" ? "primary" : "neutral"}>{label}</ImageChip>
          )}
        </div>

        {busy && (
          <div className="absolute inset-x-2 bottom-2 flex h-8 items-center gap-2 rounded-lg bg-black/65 px-2.5 text-xs font-medium text-white backdrop-blur">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
            <span className="truncate">Generando imagen…</span>
          </div>
        )}
        {failed && (
          <div className="absolute inset-x-2 bottom-2 flex h-8 items-center gap-2 rounded-lg border border-danger/30 bg-background/90 px-2.5 text-xs text-danger backdrop-blur">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="truncate">Ha fallado · ábrelo para reintentar</span>
          </div>
        )}
        {voiceUrl && !busy && !failed && <PlayVoiceButton src={voiceUrl} label={`la voz de ${c.name}`} className="absolute bottom-2 right-2" />}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="truncate text-sm font-semibold text-foreground" title={c.name}>{c.name}</div>
        <div className="line-clamp-1 text-xs text-muted-foreground" title={c.role ?? undefined}>{line}</div>
        <div className="mt-1.5 flex h-5 items-center gap-1.5">
          {!isNarrator && looks > 1 && (
            <Badge>
              <Shirt /> {looks} vestuarios
            </Badge>
          )}
          {!isNarrator && c.age != null && detail && <Badge className="tabular-nums">{c.age} años</Badge>}
          {isNarrator && !voiceUrl && <Badge tone="warning">Sin voz</Badge>}
        </div>
      </div>
    </div>
  );
}

/** Etiqueta legible sobre una imagen (fondo sólido translúcido). */
function ImageChip({ tone, children }: { tone: "primary" | "neutral"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-full items-center truncate rounded-full px-2 text-[11px] font-medium leading-none backdrop-blur",
        tone === "primary" ? "bg-primary text-primary-foreground" : "border border-white/10 bg-black/55 text-white",
      )}
    >
      {children}
    </span>
  );
}
