"use client";
/** Piezas del editor de un clip (`ShotEditor`): campos, imágenes de inicio/final, voces y payloads. */
import { useState } from "react";
import { Copy, Loader2, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/primitives";
import type { SceneRef } from "@/lib/production";
import type { VoicePlanItem } from "@/lib/r2v/compiler";
import { findXaiVoice } from "@/lib/voices-xai";

export const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";
export const inputCls =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition hover:border-border focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Campo con etiqueta de sobretítulo y ayuda opcional. */
export function Field({ label, hint, className, children, title }: { label: string; hint?: React.ReactNode; className?: string; children: React.ReactNode; title?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)} title={title}>
      <span className={overline}>{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Color de borde + etiqueta por tipo de imagen de referencia. */
export const REF_KIND_STYLE: Record<SceneRef["kind"], { ring: string; chip: string; label: string }> = {
  character: { ring: "border-info/60", chip: "bg-info text-background", label: "personaje" },
  location: { ring: "border-success/60", chip: "bg-success text-background", label: "lugar" },
  object: { ring: "border-warning/60", chip: "bg-warning text-background", label: "objeto" },
  upload: { ring: "border-primary/60", chip: "bg-primary text-primary-foreground", label: "manual" },
};

/** Respuesta de `POST .../preview-payload` (ver esa ruta): forma compartida por el caso R2V compilado y el fallback "legacy". */
export interface PreviewPayloadResult {
  transport: string;
  /** Petición EXACTA a Vulcano (ruta + cuerpo), la misma que haría el envío. null si no va a Vulcano o es el flujo antiguo. */
  request: { route: string; body: Record<string, unknown> } | null;
  refs: { tag: string | null; alias: string | null; kind: string; label: string; look?: string | null; url: string | null }[];
  /** Avisos para corregir el plano (no frenan el envío). */
  warnings: string[];
  /** Frenos: con alguno, no se envía nada (incluye las voces de referencia que falten). */
  blockers: string[];
  voices: VoicePlanItem[];
  /** Turno de cada frase tal como va en el prompt (solo R2V). */
  line_timings?: { line_id: string; start: number; end: number }[];
  /** QA de la escena: true si la revisión guardada es de otro prompt (el clip cambió); null si no hay revisión. */
  review_stale?: boolean | null;
}

/** Cuerpo exacto de una petición a Vulcano (ruta + JSON), con botón de copiar. */
export function PayloadBlock({
  title,
  request,
  empty,
  note,
}: {
  title: string;
  request: { route: string; body: Record<string, unknown> } | null;
  empty: React.ReactNode;
  note: string | null;
}) {
  const json = request ? JSON.stringify(request.body, null, 2) : "";
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{title}</span>
        {request && <span className="truncate font-mono text-xs text-muted-foreground">POST {request.route}</span>}
        {request && (
          <IconButton label="Copiar el cuerpo" size="sm" className="ml-auto" onClick={() => void navigator.clipboard.writeText(json)}>
            <Copy />
          </IconButton>
        )}
      </div>
      {note && <div className="text-xs text-danger">{note}</div>}
      {request ? (
        <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground/80">{json}</pre>
      ) : (
        <div className="text-xs text-muted-foreground">{empty}</div>
      )}
    </div>
  );
}

/** Sube la imagen de inicio/final de un clip (Start & end frame) y devuelve su URL pública. */
export async function uploadFrame(seriesId: string, shotId: string, which: "start" | "end", file: File): Promise<string> {
  const form = new FormData();
  form.set("which", which);
  form.set("file", file);
  const res = await fetch(`/api/series/${seriesId}/shots/${shotId}/frames`, { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string; warning?: string | null } | null;
  if (!res.ok || !body?.url) throw new Error(body?.error ?? `Error ${res.status} al subir la imagen.`);
  if (body.warning) window.alert(body.warning);
  return body.url;
}

/**
 * Campo de una imagen del modo Start & end frame: miniatura, URL (https) y botón para subir un fichero.
 * Vaciar la URL quita la imagen. El padre lo monta con `key={url}` para que el borrador se reinicie
 * cuando cambia la imagen guardada.
 */
export function FramePicker({
  label,
  url,
  hint,
  onChange,
  upload,
}: {
  label: string;
  url: string | null;
  hint: string;
  onChange: (url: string | null) => void | Promise<unknown>;
  upload: (file: File) => Promise<string>;
}) {
  const [draft, setDraft] = useState(url ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const v = draft.trim();
    if ((v || null) === (url ?? null)) return;
    if (v && !/^https:\/\//.test(v)) {
      setError("Tiene que ser una URL https pública.");
      return;
    }
    setError(null);
    void onChange(v || null);
  };
  return (
    <div className="flex items-start gap-3">
      <div className="flex aspect-[9/16] w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
          <img src={url} alt={label} className="size-full object-cover" />
        ) : (
          <span className="px-1 text-center text-[11px] leading-tight text-muted-foreground">Sin imagen</span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-sm font-medium">{label}</div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            placeholder="URL https de la imagen"
            className={inputCls}
          />
          <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 text-sm text-foreground transition hover:bg-accent">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            Subir
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                setError(null);
                try {
                  await onChange(await upload(file));
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          {url && (
            <IconButton label="Quitar imagen" tone="danger" onClick={() => void onChange(null)}>
              <Trash2 />
            </IconButton>
          )}
        </div>
        <div className={cn("text-xs", error ? "text-danger" : "text-muted-foreground")}>{error ?? hint}</div>
      </div>
    </div>
  );
}

/**
 * Fila de voz de quien habla en el plano: nombre, etiqueta del prompt si se adjunta, y lo que se
 * escucharía (voz de Grok o muestra de ElevenLabs). `wanted` = el plano pide voz por referencia a un
 * modelo que la admite: si entonces falta la voz, se marca en rojo.
 */
export function ShotVoiceRow({ voice: v, language, wanted }: { voice: VoicePlanItem; language: string | null | undefined; wanted: boolean }) {
  const xai = v.xai_voice_id ? findXaiVoice(v.xai_voice_id) : null;
  const listenUrl = v.format === "voice_id" ? xai?.previewUrl(language ?? "es-ES").url ?? null : v.sample_url;
  const missing = wanted && !v.attached;
  const status = v.attached
    ? { text: `Se adjunta · ${v.format === "voice_id" ? `Grok: ${xai?.name ?? v.value}` : "muestra"}`, cls: "text-success" }
    : missing
      ? { text: v.format === "voice_id" ? "Falta elegir su voz de Grok" : "Falta su muestra de voz", cls: "text-danger" }
      : { text: "No se envía", cls: "text-muted-foreground" };
  return (
    <div className={cn("flex flex-wrap items-center gap-3 rounded-lg px-2 py-1.5 text-xs", missing && "bg-danger/10")}>
      <span className="w-28 truncate text-sm text-foreground" title={v.name}>
        {v.name}
      </span>
      {v.tag && (
        <span className="rounded bg-muted px-1.5 font-mono text-[11px] text-foreground/90" title="Etiqueta en el prompt">
          {v.tag}
        </span>
      )}
      {listenUrl ? <audio controls preload="metadata" src={listenUrl} className="h-8 max-w-[240px]" /> : <span className="text-muted-foreground">Sin audio</span>}
      <span className={status.cls}>{status.text}</span>
    </div>
  );
}
