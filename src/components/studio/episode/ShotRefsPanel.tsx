"use client";
/**
 * Avanzado · Referencias del clip: imágenes (personajes, lugar, objetos, subidas a mano), vestuario,
 * voces de quien habla y el camino que sigue el modelo, con sus avisos. Lo que se usa de verdad para
 * el plano con los ajustes actuales (vista previa del compilador, nunca cobra).
 */
import { AlertTriangle, Loader2, Plus, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { DEFAULT_LOOK, isDefaultLook, shotLooksFor, characterLookSheet, type ClipMode, type SceneRef } from "@/lib/production";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/primitives";
import type { Character, Shot } from "@/lib/types";
import { inputCls, overline, REF_KIND_STYLE, ShotVoiceRow, type PreviewPayloadResult } from "./shot-parts";

function RefTile({ url, label, tag, kind, title, onRemove }: { url: string | null; label: string; tag: string | null; kind: SceneRef["kind"]; title: string; onRemove?: () => void }) {
  const ks = REF_KIND_STYLE[kind];
  return (
    <div className="group w-24">
      {url ? (
        <div className={`relative aspect-square overflow-hidden rounded-lg border-2 ${ks.ring} bg-surface-2`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN */}
          <img src={url} alt={label} className="size-full object-cover" />
          <span className="absolute left-1 top-1 rounded bg-background/85 px-1 font-mono text-[11px] leading-4 text-foreground" title="Etiqueta en el prompt">
            {tag ?? "—"}
          </span>
          <span className={`absolute bottom-1 left-1 rounded px-1 text-[11px] font-medium leading-4 ${ks.chip}`}>{ks.label}</span>
          {onRemove && (
            <IconButton label="Quitar referencia" tone="danger" size="sm" onClick={onRemove} className="absolute right-0.5 top-0.5 bg-background/85 opacity-0 group-hover:opacity-100">
              <Trash2 />
            </IconButton>
          )}
        </div>
      ) : (
        <div className="flex aspect-square w-full items-center justify-center rounded-lg border-2 border-dashed border-warning/50 text-center text-[11px] text-warning">Sin hoja</div>
      )}
      <div className="mt-1 truncate text-center text-xs text-muted-foreground" title={title}>
        {label}
      </div>
    </div>
  );
}

export function ShotRefsPanel({
  shot,
  preview,
  previewLoading,
  previewError,
  refs,
  setUploads,
  wardrobeChars,
  setLooks,
  audioMode,
  effectiveMode,
}: {
  shot: Shot;
  preview: PreviewPayloadResult | null;
  previewLoading: boolean;
  previewError: string | null;
  refs: SceneRef[];
  setUploads: (fn: (u: SceneRef[]) => SceneRef[]) => void;
  wardrobeChars: Character[];
  setLooks: (characterId: string, looks: string[]) => Promise<void>;
  audioMode: "model" | "references";
  effectiveMode: ClipMode;
}) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  // Con un modelo de referencias (R2V), lo que enseña el compilador: lo que se envía de verdad.
  const compiledRefs = preview && preview.transport !== "legacy" ? preview.refs : null;

  return (
    <div className="space-y-6">
      {/* Imágenes */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <span className={overline}>Imágenes</span>
          {previewLoading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          {!compiledRefs && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              title="Añadir una imagen de referencia por URL"
              onClick={() => {
                const url = window.prompt("URL de la imagen de referencia (https://…)")?.trim();
                if (url) setUploads((u) => [...u, { label: "referencia", url, kind: "upload" }]);
              }}
            >
              <Plus /> Referencia
            </Button>
          )}
        </div>
        {compiledRefs ? (
          // Modelo con referencias: EXACTAMENTE lo que se envía, que sale solo de los @alias de la
          // descripción (ver compiler.ts). Nada de fichas de la escena que el clip no nombra.
          compiledRefs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin imágenes: la descripción no nombra ningún elemento con @alias.</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {compiledRefs.map((r, i) => (
                <RefTile
                  key={`${r.alias ?? r.label}-${i}`}
                  url={r.url}
                  label={r.label}
                  tag={r.tag}
                  kind={(r.kind as SceneRef["kind"]) in REF_KIND_STYLE ? (r.kind as SceneRef["kind"]) : "upload"}
                  title={r.alias ? `@${r.alias} · ${r.label}` : r.label}
                />
              ))}
            </div>
          )
        ) : refs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin imágenes. Se toman de los personajes y la localización del plano.</p>
        ) : (
          <div className="flex flex-wrap gap-3">
            {refs.map((r, i) => (
              <RefTile
                key={r.url}
                url={r.url}
                label={r.label}
                tag={String(i + 1)}
                kind={r.kind}
                title={`${r.label} · ${r.kind}`}
                onRemove={r.kind === "upload" ? () => setUploads((u) => u.filter((x) => x.url !== r.url)) : undefined}
              />
            ))}
          </div>
        )}
      </section>

      {/* Vestuario */}
      {wardrobeChars.length > 0 && (
        <section className="space-y-3 border-t border-border pt-5">
          <span className={overline}>Vestuario</span>
          {wardrobeChars.map((c) => {
            const looks = shotLooksFor(shot, c.id);
            const start = isDefaultLook(looks[0]) ? DEFAULT_LOOK : looks[0];
            const end = looks[1] ? (isDefaultLook(looks[1]) ? DEFAULT_LOOK : looks[1]) : "";
            const options = [DEFAULT_LOOK, ...(c.wardrobe_variants ?? []).map((v) => v.name)];
            const label = (o: string) => (o === DEFAULT_LOOK ? "Por defecto" : o) + (characterLookSheet(c, o) ? "" : " (sin hoja)");
            return (
              <div key={c.id} className="grid grid-cols-[112px_minmax(0,1fr)_16px_minmax(0,1fr)] items-center gap-2">
                <span className="truncate text-sm" title={c.name}>
                  {c.name}
                </span>
                <select
                  value={start}
                  onChange={(e) => void setLooks(c.id, end && end !== e.target.value ? [e.target.value, end] : [e.target.value])}
                  className={inputCls}
                  title="Vestuario que lleva en el plano"
                >
                  {options.map((o) => (
                    <option key={o} value={o}>
                      {label(o)}
                    </option>
                  ))}
                </select>
                <span className="text-center text-muted-foreground">→</span>
                <select
                  value={end}
                  onChange={(e) => void setLooks(c.id, e.target.value ? [start, e.target.value] : [start])}
                  className={inputCls}
                  title="Si se transforma durante el plano: vestuario con el que termina (se adjuntan las dos hojas)"
                >
                  <option value="">Sin cambio</option>
                  {options
                    .filter((o) => o !== start)
                    .map((o) => (
                      <option key={o} value={o}>
                        {label(o)}
                      </option>
                    ))}
                </select>
              </div>
            );
          })}
        </section>
      )}

      {/* Audio */}
      <section className="space-y-2 border-t border-border pt-5">
        <span className={overline}>Voces</span>
        {!preview ? (
          <p className="text-sm text-muted-foreground">{previewLoading ? "Calculando…" : "—"}</p>
        ) : preview.voices.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nadie habla en este plano.</p>
        ) : (
          <div className="-mx-2 space-y-1">
            {preview.voices.map((v) => (
              <ShotVoiceRow key={v.character_id} voice={v} language={graph.series.language} wanted={audioMode === "references" && preview.transport !== "legacy"} />
            ))}
          </div>
        )}
      </section>

      {/* Camino que sigue el modelo + avisos */}
      {preview && (
        <section className="space-y-2 border-t border-border pt-5 text-sm">
          <p className="text-muted-foreground">
            {preview.transport === "legacy"
              ? "Este modelo no admite referencias: las imágenes generan el fotograma inicial y se anima; las voces NO se envían (se describen en el texto)."
              : audioMode === "references"
                ? `Por referencias: las imágenes y las voces se adjuntan al modelo de vídeo con su etiqueta${effectiveMode === "first_last" ? ", más la imagen de inicio y la de final" : ""}.`
                : `Por referencias: se adjuntan las imágenes${effectiveMode === "first_last" ? ", más la imagen de inicio y la de final" : ""}. Voz «del modelo»: las voces se describen en el texto; elige «Voz por referencia» para adjuntarlas.`}
          </p>
          {preview.warnings
            .filter((w) => !w.startsWith("Modelo sin reglas R2V"))
            .map((w, i) => (
              <div key={`w${i}`} className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-foreground">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                {w}
              </div>
            ))}
        </section>
      )}
      {previewError && (
        <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" /> {previewError}
        </div>
      )}

      {/* Referencias manuales por URL (datos antiguos): solo se ven si el plano ya tenía alguna. */}
      {effectiveMode === "r2v" && ((shot.reference_image_urls?.length ?? 0) > 0 || (shot.reference_audio_urls?.length ?? 0) > 0) && (
        <section className="space-y-4 border-t border-border pt-5">
          {(["reference_image_urls", "reference_audio_urls"] as const).map((field) => {
            const list = shot[field] ?? [];
            const isImg = field === "reference_image_urls";
            const set = (next: string[]) => mutate("shot", "update", { id: shot.id, data: { [field]: next } });
            return (
              <div key={field} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className={overline}>{isImg ? "Referencias de imagen (antiguas)" : "Referencias de audio (antiguas)"}</span>
                  <IconButton label={isImg ? "Añadir referencia de imagen" : "Añadir referencia de audio"} size="sm" onClick={() => void set([...list, ""])}>
                    <Plus />
                  </IconButton>
                </div>
                {list.map((url, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={url}
                      onChange={(e) => {
                        const next = [...list];
                        next[idx] = e.target.value;
                        void set(next);
                      }}
                      placeholder={isImg ? "URL de imagen" : "URL de audio"}
                      className={inputCls}
                    />
                    <IconButton label="Quitar" tone="danger" onClick={() => void set(list.filter((_, i) => i !== idx))}>
                      <Trash2 />
                    </IconButton>
                  </div>
                ))}
                {list.length === 0 && <p className="text-xs text-muted-foreground">{isImg ? "Sin referencias de imagen." : "Sin referencias de audio."}</p>}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
