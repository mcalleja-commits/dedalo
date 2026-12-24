"use client";
import { useEffect, useState } from "react";
import { Check, Loader2, Mic, RefreshCw, Sparkles } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { rankXaiVoices, type RankedXaiVoice } from "@/lib/voice-xai-match";
import { XAI_VOICES, findXaiVoice, type XaiVoiceEntry } from "@/lib/voices-xai";
import type { XaiCatalogApiResponse, XaiUnclassifiedVoice } from "@/lib/voices-xai-live";
import { resolveCharacterGender } from "@/lib/character-gender";
import type { Character } from "@/lib/types";
import { AudioPlayer, DetailSection, Field, InlineArea, InlineInput, Label, ReadOnlyValue } from "./shared";

/** Catálogo de voces de Grok tal como lo usa la ficha: clasificadas (con muestra) + nuevas sin analizar. */
interface XaiCardCatalog {
  voices: XaiVoiceEntry[];
  unclassified: XaiUnclassifiedVoice[];
}

/** Caché del catálogo (`/api/voices/xai`, Vulcano + análisis), compartida por todas las fichas: una
 * sola petición por página. */
let xaiCatalogCache: XaiCardCatalog | null = null;
let xaiCatalogPromise: Promise<XaiCardCatalog> | null = null;

function fetchXaiCatalog(): Promise<XaiCardCatalog> {
  if (xaiCatalogCache) return Promise.resolve(xaiCatalogCache);
  xaiCatalogPromise ??= (async () => {
    try {
      const res = await fetch("/api/voices/xai");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as XaiCatalogApiResponse;
      // Las clasificadas llegan por id: se rehidratan con el catálogo estático (trae `previewUrl`).
      const voices = data.voice_ids.map((id) => findXaiVoice(id)).filter((v): v is XaiVoiceEntry => !!v);
      xaiCatalogCache = { voices, unclassified: data.unclassified ?? [] };
    } catch (e) {
      console.error("[CharacterVoice] no se pudo cargar el catálogo de voces de Grok:", e);
      xaiCatalogCache = { voices: XAI_VOICES, unclassified: [] };
    }
    xaiCatalogPromise = null;
    return xaiCatalogCache;
  })();
  return xaiCatalogPromise;
}

/**
 * Voz de un personaje (o del narrador) en el panel de detalle.
 * - Sencillo: la voz elegida (reproductor), lo que dice la muestra, las propuestas para elegir y
 *   «cómo habla». El botón «Crear su voz / Pedir otra voz» NO llama a `design_character_voice`: se lo
 *   pide al Director por chat (`send`, ver `references/03-personajes.md`), para que redacte
 *   `voice_prompt`/`sample_text` con criterio. Elegir una de las 3 propuestas temporales SÍ es mecánico
 *   (copiarla a S3): `choose_character_voice` con `runTool`.
 * - Avanzado: descripción estructurada, URL manual, voz de catálogo de Grok
 *   (`set_character_provider_voice`, ver `src/lib/voice-xai-match.ts`) e ids técnicos.
 */
export function CharacterVoice({ c }: { c: Character }) {
  const runTool = useStudio((s) => s.runTool);
  const seriesLanguage = useStudio((s) => s.graph?.series.language ?? null);
  const streaming = useStudio((s) => s.streaming);
  const advanced = useAdvanced();

  const update = (data: Record<string, unknown>) => runTool("update_character", { character_id: c.id, ...data });
  const voice = c.voice ?? null;
  const sampleUrl = voice?.sample_url ?? null;
  const updateVoice = (patch: Partial<NonNullable<Character["voice"]>>) => update({ voice: { ...(voice ?? {}), ...patch } });
  const design = voice?.design ?? null;

  // Las muestras de Voice Design son URLs temporales de Vulcano (`Expires=` en segundos): pasado ese
  // momento devuelven 403. La voz elegida ya está copiada a S3 (`sample_url`).
  const [nowS] = useState(() => Math.floor(Date.now() / 1000));
  const previewExpired = (url: string) => {
    const m = /[?&]Expires=(\d+)/.exec(url);
    return !!m && Number(m[1]) < nowS;
  };
  const previews = design?.previews ?? [];
  const allExpired = previews.length > 0 && previews.every((p) => previewExpired(p.url));
  const showPreviews = previews.length > 0 && (advanced || !allExpired);

  const [choosing, setChoosing] = useState<number | null>(null);
  const choosePreview = async (n: number) => {
    setChoosing(n);
    try {
      const outcome = await runTool("choose_character_voice", { character_id: c.id, preview: n });
      if (outcome.status === "error") alert(outcome.message);
    } finally {
      setChoosing(null);
    }
  };

  const askDirector = () => void useStudio.getState().send(sampleUrl ? `Regenera la muestra de voz de ${c.name}` : `Genera la muestra de voz de ${c.name}`);

  return (
    <DetailSection
      title="Voz"
      description={c.kind === "narrator" ? "La voz en off que cuenta la historia." : "Así suena en los episodios."}
      action={
        <Button variant="outline" size="sm" className="h-8 px-2.5" onClick={askDirector} disabled={streaming} title="Se lo pide al Director en el chat">
          {sampleUrl ? <RefreshCw /> : <Sparkles />}
          {sampleUrl ? "Pedir otra voz" : "Crear su voz"}
        </Button>
      }
    >
      <div className="space-y-4">
        {sampleUrl ? (
          <div>
            <AudioPlayer src={sampleUrl} title="Voz elegida" />
            {voice?.sample_text && (
              <p className="mt-2 line-clamp-2 px-1 text-xs italic leading-relaxed text-muted-foreground" title={voice.sample_text}>
                «{voice.sample_text}»
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-border px-4 py-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
              <Mic className="size-4" />
            </div>
            <div className="min-w-0 text-sm">
              <div className="font-medium text-foreground">Todavía no tiene voz</div>
              <div className="text-xs text-muted-foreground">Pulsa «Crear su voz» y el Director te propondrá tres para elegir.</div>
            </div>
          </div>
        )}

        {showPreviews && (
          <div>
            <Label>Propuestas de voz</Label>
            {allExpired ? (
              <p className="text-xs text-muted-foreground">
                Estas propuestas ya caducaron{sampleUrl ? "; la voz elegida sigue guardada." : "."} Para escuchar otras, pide otra voz.
              </p>
            ) : (
              <div className="space-y-2">
                {previews.map((p, idx) => {
                  const n = idx + 1;
                  const chosen = design?.chosen_index === n;
                  if (previewExpired(p.url)) {
                    return (
                      <div key={p.generated_voice_id || idx} className="flex h-12 items-center rounded-lg border border-border px-3 text-xs text-muted-foreground">
                        Propuesta {n} · caducada
                      </div>
                    );
                  }
                  return (
                    <AudioPlayer
                      key={p.generated_voice_id || idx}
                      src={p.url}
                      title={`Propuesta ${n}`}
                      className={chosen ? "border-primary/50 bg-primary/5" : undefined}
                      action={
                        chosen ? (
                          <Badge tone="primary"><Check /> Elegida</Badge>
                        ) : (
                          <Button variant="outline" size="sm" className="h-8 px-2.5" onClick={() => void choosePreview(n)} disabled={choosing != null}>
                            {choosing === n && <Loader2 className="animate-spin" />}
                            Elegir
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* En Sencillo, si solo hay descripción estructurada (p. ej. el narrador), se edita esa. */}
        {!advanced && !c.voice_description && voice?.description ? (
          <Field label="Cómo habla" hint="Tono, ritmo y acento.">
            <InlineArea value={voice.description} onSave={(v) => updateVoice({ description: v || null })} />
          </Field>
        ) : (
          <Field label="Cómo habla" hint="Tono, ritmo y acento. El Director lo usa al escribir sus diálogos.">
            <InlineArea value={c.voice_description ?? ""} onSave={(v) => update({ voice_description: v })} placeholder="Voz grave y pausada, con humor seco…" />
          </Field>
        )}

        {advanced && (
          <>
            <Field label="Descripción detallada de la voz (con acento)">
              <InlineArea value={voice?.description ?? ""} onSave={(v) => updateVoice({ description: v || null })} />
            </Field>
            <Field label="Muestra de audio (URL manual)">
              <InlineInput value={voice?.sample_url ?? ""} onSave={(v) => updateVoice({ sample_url: v || null })} placeholder="https://…" mono />
            </Field>
            <GrokVoicePicker c={c} seriesLanguage={seriesLanguage} onGender={(g) => void update({ gender: g })} />
            <VoiceTechnical c={c} />
          </>
        )}
      </div>
    </DetailSection>
  );
}

/** Ids y recortes técnicos de la voz (solo Avanzado, solo lectura). */
function VoiceTechnical({ c }: { c: Character }) {
  const v = c.voice ?? null;
  const ids = Object.entries(v?.voice_ids ?? {});
  if (!ids.length && !v?.reference_url && !v?.design?.prompt && !c.voice_id) return null;
  return (
    <div className="space-y-3">
      {(ids.length > 0 || c.voice_id) && (
        <Field label="Ids de voz por proveedor">
          <ReadOnlyValue>
            {ids.map(([k, id]) => (
              <div key={k}>{k}: {id}</div>
            ))}
            {c.voice_id && <div>voice_id: {c.voice_id}</div>}
          </ReadOnlyValue>
        </Field>
      )}
      {v?.reference_url && (
        <Field label={`Recorte de referencia${v.reference_duration_secs ? ` · ${v.reference_duration_secs.toFixed(1)} s` : ""}`}>
          <AudioPlayer src={v.reference_url} />
        </Field>
      )}
      {v?.design?.prompt && (
        <Field label="Descripción enviada al diseño de voz (inglés)">
          <ReadOnlyValue mono={false}>{v.design.prompt}</ReadOnlyValue>
        </Field>
      )}
    </div>
  );
}

/**
 * Voz de catálogo de Grok (xai): catálogo vivo desde la API (/api/voices/xai, Vulcano + análisis
 * estático con fallback). `gender` (o, si falta, el inferido de toda la ficha) filtra SIEMPRE las
 * candidatas por sexo; lista completa rankeada, con las 3 primeras marcadas como «Recomendada».
 */
function GrokVoicePicker({ c, seriesLanguage, onGender }: { c: Character; seriesLanguage: string | null; onGender: (g: string | null) => void }) {
  const runTool = useStudio((s) => s.runTool);
  const [catalog, setCatalog] = useState<XaiCardCatalog | null>(xaiCatalogCache);
  useEffect(() => {
    void fetchXaiCatalog().then(setCatalog);
  }, []);
  const voices = catalog?.voices ?? null;
  const voice = c.voice ?? null;
  const description = voice?.description ?? c.description ?? null;
  const currentId = voice?.voice_ids?.xai ?? null;
  const current = currentId ? findXaiVoice(currentId) : null;
  const currentNew = currentId && !current ? catalog?.unclassified.find((v) => v.voice_id === currentId) ?? null : null;
  const gender = resolveCharacterGender(c);

  const rank = (g: "male" | "female") => (voices ? rankXaiVoices({ gender: g, description, language: seriesLanguage, voices }) : null);
  const candidates = gender ? rank(gender) : null;
  const female = !gender ? rank("female") : null;
  const male = !gender ? rank("male") : null;

  const choose = (id: string) => runTool("set_character_provider_voice", { character_id: c.id, provider: "xai", voice_id: id });

  const renderCandidate = ({ voice: v, reason }: RankedXaiVoice, i: number) => {
    const preview = v.previewUrl(seriesLanguage);
    const isCurrent = v.voice_id === currentId;
    return (
      <AudioPlayer
        key={v.voice_id}
        src={preview.url}
        title={
          <span className="inline-flex items-center gap-1.5">
            {v.name}
            {i < 3 && <Badge tone="primary">Recomendada</Badge>}
          </span>
        }
        subtitle={`${reason}${preview.isSpanishFallback ? " · muestra en español" : ""}`}
        className={isCurrent ? "border-primary/50 bg-primary/5" : undefined}
        action={
          isCurrent ? (
            <Badge tone="primary"><Check /> Actual</Badge>
          ) : (
            <Button variant="outline" size="sm" className="h-8 px-2.5" onClick={() => void choose(v.voice_id)}>
              Elegir
            </Button>
          )
        }
      />
    );
  };

  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      <div className="mb-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">Voz de catálogo (Grok)</div>
          <div className="text-xs text-muted-foreground">
            {current ? (
              <>Actual: <strong className="font-medium text-foreground">{current.name}</strong> · {current.pitch}, {current.pace}, {current.expressiveness}, {current.energy}</>
            ) : currentNew ? (
              <>Actual: <strong className="font-medium text-foreground">{currentNew.name}</strong> · voz nueva, sin muestra</>
            ) : (
              "Sin voz de catálogo elegida todavía."
            )}
          </div>
        </div>
      </div>
      {current && <AudioPlayer src={current.previewUrl(seriesLanguage).url} title={current.name} subtitle="Voz actual" className="mb-3" />}
      {!voices ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Cargando voces…
        </div>
      ) : candidates ? (
        <div className="max-h-80 space-y-2 overflow-y-auto pr-1">{candidates.map(renderCandidate)}</div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
            Indica el sexo del personaje en la ficha para filtrar las voces.
            <select
              value=""
              onChange={(e) => onGender(e.target.value || null)}
              className="ml-auto h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              aria-label="Sexo del personaje"
            >
              <option value="">Elegir…</option>
              <option value="female">Mujer</option>
              <option value="male">Hombre</option>
            </select>
          </div>
          <Label>Mujeres</Label>
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">{female!.map(renderCandidate)}</div>
          <Label>Hombres</Label>
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">{male!.map(renderCandidate)}</div>
        </div>
      )}
      {!!catalog?.unclassified.length && (
        <div className="mt-3">
          <Label>Sin clasificar</Label>
          <div className="space-y-2">
            {catalog.unclassified.map((v) => {
              const isCurrent = v.voice_id === currentId;
              return (
                <div key={v.voice_id} className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2">
                  <div className="min-w-0 flex-1 truncate text-sm">
                    {v.name} <span className="text-xs text-muted-foreground">· sin analizar, sin muestra</span>
                  </div>
                  {isCurrent ? (
                    <Badge tone="primary">Actual</Badge>
                  ) : (
                    <Button variant="outline" size="sm" className="h-8 px-2.5" onClick={() => void choose(v.voice_id)}>
                      Elegir
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
