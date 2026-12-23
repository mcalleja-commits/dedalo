"use client";
import { useRef, useState, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { rankXaiVoices, type RankedXaiVoice } from "@/lib/voice-xai-match";
import { XAI_VOICES, findXaiVoice, type XaiVoiceEntry } from "@/lib/voices-xai";
import type { XaiCatalogApiResponse, XaiUnclassifiedVoice } from "@/lib/voices-xai-live";
import { resolveCharacterGender } from "@/lib/character-gender";
import { Trash2, Sparkles, Loader2, RefreshCw } from "lucide-react";
import { ElementImageSlot } from "./elements/ElementImageSlot";
import { ImproveWithAiButton } from "./elements/ImproveWithAiButton";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "./elements/WardrobeVariantsEditor";
import { elementJobBusySince, elementJobLastSecs } from "./elements/elementJobs";
import type { Character } from "@/lib/types";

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
      console.error("[CharacterCard] no se pudo cargar el catálogo de voces de Grok:", e);
      xaiCatalogCache = { voices: XAI_VOICES, unclassified: [] };
    }
    xaiCatalogPromise = null;
    return xaiCatalogCache;
  })();
  return xaiCatalogPromise;
}

/**
 * Ficha de un personaje ya creado: campos editables (guardan al salir del campo, `update_character`),
 * imágenes (retrato + hoja por defecto + una hoja por vestuario alternativo, con `runTool` y el
 * diálogo de confirmación de coste), "Mejorar con IA" y la voz: el botón «Generar/Regenerar voz» NO
 * llama a `design_character_voice` directamente — se lo pide al Director por chat (`send`, ver
 * `references/03-personajes.md`), mismo camino que si el usuario lo pidiera escribiendo, para que
 * redacte `voice_prompt`/`sample_text` con criterio en vez de con los valores por defecto de la tool.
 * Elegir una de las 3 previews temporales SÍ es mecánico (copiarla a S3): el botón «Elegir» de cada
 * una llama a `choose_character_voice` directamente con `runTool`. La voz de Grok (catálogo propio)
 * también se elige desde aquí con `set_character_provider_voice` (ver `src/lib/voice-xai-match.ts`),
 * porque es una elección mecánica sin texto que redactar.
 */
export function CharacterCard({ c }: { c: Character }) {
  const jobs = useStudio((s) => s.jobs);
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setLightbox = useStudio((s) => s.setLightbox);
  const seriesLanguage = useStudio((s) => s.graph?.series.language ?? null);
  const streaming = useStudio((s) => s.streaming);

  const update = (data: Record<string, unknown>) => runTool("update_character", { character_id: c.id, ...data });
  const updateChecked = async (data: Record<string, unknown>) => {
    const outcome = await update(data);
    if (outcome.status === "error") alert(outcome.message);
  };

  const isNarrator = c.kind === "narrator";
  const voice = c.voice ?? null;
  const voiceSampleUrl = voice?.sample_url ?? null;
  const updateVoice = (patch: Partial<NonNullable<Character["voice"]>>) => update({ voice: { ...(voice ?? {}), ...patch } });
  const voiceDesign = voice?.design ?? null;
  // Las muestras de Voice Design son URLs temporales de Vulcano (`Expires=` en segundos): pasado ese
  // momento devuelven 403 y el reproductor se queda mudo. La voz elegida ya está copiada a S3 (arriba).
  const [nowS] = useState(() => Math.floor(Date.now() / 1000));
  const previewExpired = (url: string) => {
    const m = /[?&]Expires=(\d+)/.exec(url);
    return !!m && Number(m[1]) < nowS;
  };
  const [choosingPreview, setChoosingPreview] = useState<number | null>(null);
  const chooseVoicePreview = async (preview: number) => {
    setChoosingPreview(preview);
    try {
      const outcome = await runTool("choose_character_voice", { character_id: c.id, preview });
      if (outcome.status === "error") alert(outcome.message);
    } finally {
      setChoosingPreview(null);
    }
  };

  // Voz de Grok (xai): catálogo vivo desde la API (/api/voices/xai, Vulcano + análisis estático con
  // fallback). `gender` (o, si falta, el inferido de toda la ficha) filtra SIEMPRE las candidatas por
  // sexo: nunca se mezclan voces de hombre y mujer en una sola lista salvo que el sexo sea desconocido
  // de verdad. Lista completa rankeada, con las top 3 marcadas como "Recomendada".
  const [xaiCatalog, setXaiCatalog] = useState<XaiCardCatalog | null>(xaiCatalogCache);
  useEffect(() => {
    void fetchXaiCatalog().then(setXaiCatalog);
  }, []);
  const xaiVoicesCatalog = xaiCatalog?.voices ?? null;

  const voiceDescription = voice?.description ?? c.description ?? null;
  const xaiVoiceId = voice?.voice_ids?.xai ?? null;
  const xaiCurrent = xaiVoiceId ? findXaiVoice(xaiVoiceId) : null;
  const xaiCurrentNew = xaiVoiceId && !xaiCurrent ? xaiCatalog?.unclassified.find((v) => v.voice_id === xaiVoiceId) ?? null : null;
  const resolvedGender = resolveCharacterGender(c);

  // Rankeo completo (sin topN, todas las voces del sexo o todas si no hay sexo resuelto).
  const xaiCandidates = resolvedGender && xaiVoicesCatalog
    ? rankXaiVoices({ gender: resolvedGender, description: voiceDescription, language: seriesLanguage, voices: xaiVoicesCatalog })
    : null;
  const xaiFemaleCandidates = !resolvedGender && xaiVoicesCatalog
    ? rankXaiVoices({ gender: "female", description: voiceDescription, language: seriesLanguage, voices: xaiVoicesCatalog })
    : null;
  const xaiMaleCandidates = !resolvedGender && xaiVoicesCatalog
    ? rankXaiVoices({ gender: "male", description: voiceDescription, language: seriesLanguage, voices: xaiVoicesCatalog })
    : null;

  const chooseXaiVoice = (voiceId: string) => runTool("set_character_provider_voice", { character_id: c.id, provider: "xai", voice_id: voiceId });
  const xaiPreviewsRef = useRef<HTMLDivElement>(null);
  // Un solo audio sonando a la vez dentro de este bloque: al reproducir uno, se pausan los demás.
  const pauseOtherPreviews = (playing: HTMLAudioElement) => {
    xaiPreviewsRef.current?.querySelectorAll("audio").forEach((a) => { if (a !== playing) a.pause(); });
  };
  const renderXaiCandidate = ({ voice: v, reason }: RankedXaiVoice, rank: number) => {
    const preview = v.previewUrl(seriesLanguage);
    const isCurrent = v.voice_id === xaiVoiceId;
    return (
      <div key={v.voice_id} className={`space-y-1 rounded border px-1.5 py-1 ${isCurrent ? "border-primary/70 bg-primary/5" : "border-border/40"}`}>
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 truncate text-[10px] font-medium">
              {v.name}{isCurrent ? " · actual" : ""}
              {rank < 3 && <span className="rounded bg-primary/20 px-1 py-0.5 text-[8px] text-primary">Recomendada</span>}
            </div>
            <div className="truncate text-[9px] text-muted-foreground" title={reason}>
              {reason}
              {preview.isSpanishFallback ? " Muestra en español (el idioma de la serie aún no tiene preview propia)." : ""}
            </div>
          </div>
          <button
            onClick={() => void chooseXaiVoice(v.voice_id)}
            disabled={isCurrent}
            className="shrink-0 rounded border border-primary/60 px-1.5 py-0.5 text-[9px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Elegir
          </button>
        </div>
        {/* Línea propia a todo el ancho: con un ancho fijo pequeño el navegador esconde el play. */}
        <audio controls preload="metadata" className="h-7 w-full" src={preview.url} onPlay={(e) => pauseOtherPreviews(e.currentTarget)} />
      </div>
    );
  };

  // Voces nuevas de xAI que aún no hemos analizado: sin sexo ni muestra, al final y aparte.
  const renderXaiUnclassified = (v: XaiUnclassifiedVoice) => {
    const isCurrent = v.voice_id === xaiVoiceId;
    return (
      <div key={v.voice_id} className="flex items-center gap-1.5 rounded border border-dashed border-border/50 px-1.5 py-1">
        <div className="min-w-0 flex-1 truncate text-[10px]">
          {v.name}{isCurrent ? " · actual" : ""} <span className="text-[9px] text-muted-foreground">· sin analizar, sin muestra</span>
        </div>
        <button
          onClick={() => void chooseXaiVoice(v.voice_id)}
          disabled={isCurrent}
          className="shrink-0 rounded border border-primary/60 px-1.5 py-0.5 text-[9px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Elegir
        </button>
      </div>
    );
  };

  const variants = c.wardrobe_variants ?? [];
  const variantInputs: WardrobeVariantInput[] = variants.map((v) => ({ name: v.name, wardrobe: v.wardrobe }));

  const openImage = (url: string, caption: string) => setLightbox({ src: url, caption: `${c.name} · ${caption}` });

  const portraitSince = elementJobBusySince(jobs, "character", c.id, "portrait_url");
  const portraitSecs = elementJobLastSecs(jobs, "character", c.id, "portrait_url");
  const sheetSince = elementJobBusySince(jobs, "character", c.id, "sheet_url");
  const sheetSecs = elementJobLastSecs(jobs, "character", c.id, "sheet_url");

  return (
    <div className="rounded-xl border border-border bg-card/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <EditableText value={c.name} onSave={(v) => update({ name: v })} className="font-semibold" />
        <div className="flex shrink-0 items-center gap-1.5">
          <label className="flex items-center gap-1 text-[10px] text-muted-foreground" title="Voz en off de la serie, sin retrato ni hoja">
            <input
              type="checkbox"
              checked={isNarrator}
              onChange={(e) => void updateChecked({ kind: e.target.checked ? "narrator" : "character" })}
            />
            Narrador
          </label>
          <ImproveWithAiButton entity="character" elementId={c.id} updateTool="update_character" idField="character_id" context={c.description} />
          <button
            onClick={async () => (await askConfirm({ title: "Borrar personaje", message: `¿Borrar a ${c.name}?`, confirmLabel: "Borrar" })) && runTool("delete_character", { character_id: c.id })}
            className="text-muted-foreground hover:text-red-400"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-2">
        <FieldLabel>Alias (@mención en el guion)</FieldLabel>
        <EditableText value={c.alias ?? ""} onSave={(v) => updateChecked({ alias: v })} placeholder="se genera solo" className="text-xs" />
      </div>

      <div className={`mt-3 grid gap-3 ${isNarrator ? "grid-cols-1" : "grid-cols-[7rem_1fr]"}`}>
        {!isNarrator && (
        <div className="space-y-2">
          <ElementImageSlot
            label="Generar retrato" aspect="aspect-[3/4]" imageUrl={c.portrait_url}
            busy={portraitSince != null} since={portraitSince} genSecs={portraitSecs}
            onGenerate={() => void runTool("generate_character_portrait", { character_id: c.id })}
            onOpen={c.portrait_url ? () => openImage(c.portrait_url!, "retrato") : undefined}
          />
          <ElementImageSlot
            label="Generar hoja" aspect="aspect-video" imageUrl={c.sheet_url}
            busy={sheetSince != null} since={sheetSince} genSecs={sheetSecs}
            disabled={!c.portrait_url} disabledReason="Necesita el retrato primero"
            onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id })}
            onOpen={c.sheet_url ? () => openImage(c.sheet_url!, "hoja") : undefined}
          />
          {variants.map((v) => {
            const since = elementJobBusySince(jobs, "character", c.id, "sheet_url", v.name);
            const secs = elementJobLastSecs(jobs, "character", c.id, "sheet_url", v.name);
            return (
              <ElementImageSlot
                key={v.name}
                label={`Generar hoja «${v.name}»`} aspect="aspect-video" imageUrl={v.sheet_url}
                busy={since != null} since={since} genSecs={secs}
                disabled={!c.portrait_url} disabledReason="Necesita el retrato primero"
                onGenerate={() => void runTool("generate_character_sheet", { character_id: c.id, wardrobe_variant_name: v.name })}
                onOpen={v.sheet_url ? () => openImage(v.sheet_url!, `vestuario: ${v.name}`) : undefined}
              />
            );
          })}
        </div>
        )}

        <div className="min-w-0 space-y-2">
          {!isNarrator && (
          <div className="flex gap-2">
            <div className="w-16"><FieldLabel>Edad</FieldLabel><EditableText value={c.age != null ? String(c.age) : ""} onSave={(v) => update({ age: v ? Number(v) : null })} className="text-xs" /></div>
            <div className="flex-1"><FieldLabel>Rol</FieldLabel><EditableText value={c.role ?? ""} onSave={(v) => update({ role: v })} placeholder="protagonista…" className="text-xs" /></div>
          </div>
          )}
          <div><FieldLabel>Personalidad y deseo{isNarrator ? " (opcional)" : ""}</FieldLabel><EditableArea value={c.personality ?? ""} onSave={(v) => update({ personality: v })} rows={2} /></div>
          {!isNarrator && (
          <>
          <div><FieldLabel>Rostro</FieldLabel><EditableArea value={c.face ?? ""} onSave={(v) => update({ face: v })} rows={2} /></div>
          <div className="flex gap-2">
            <div className="flex-1"><FieldLabel>Pelo</FieldLabel><EditableArea value={c.hair ?? ""} onSave={(v) => update({ hair: v })} rows={2} /></div>
            <div className="flex-1"><FieldLabel>Complexión</FieldLabel><EditableArea value={c.build ?? ""} onSave={(v) => update({ build: v })} rows={2} /></div>
          </div>
          <div><FieldLabel>Vestuario por defecto</FieldLabel><EditableArea value={c.wardrobe ?? ""} onSave={(v) => update({ wardrobe: v })} rows={2} /></div>
          <WardrobeVariantsEditor key={JSON.stringify(variantInputs)} value={variantInputs} onChange={(v) => update({ wardrobe_variants: v })} />
          <div><FieldLabel>Rasgo distintivo</FieldLabel><EditableText value={c.distinctive_trait ?? ""} onSave={(v) => update({ distinctive_trait: v })} className="text-xs" /></div>
          </>
          )}
          <div><FieldLabel>Voz (descripción, para el guion)</FieldLabel><EditableText value={c.voice_description ?? ""} onSave={(v) => update({ voice_description: v })} className="text-xs" /></div>
          <div><FieldLabel>Voz (descripción estructurada, lo más detallada posible, con acento)</FieldLabel><EditableArea value={voice?.description ?? ""} onSave={(v) => updateVoice({ description: v || null })} rows={2} /></div>
          <div className="space-y-1 rounded-md border border-border/60 bg-background/40 p-2">
            <FieldLabel>Muestra de voz (ElevenLabs Voice Design)</FieldLabel>
            {voiceSampleUrl ? (
              <div className="space-y-0.5">
                <div className="text-[10px] text-muted-foreground">Voz elegida</div>
                <audio controls preload="metadata" src={voiceSampleUrl} className="h-8 w-full" />
              </div>
            ) : (
              <div className="text-[10px] text-muted-foreground">Sin muestra de voz todavía.</div>
            )}
            {voiceDesign && voiceDesign.previews.length > 0 && (
              <div className="space-y-1">
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Muestras (temporales)</div>
                {voiceDesign.previews.every((p) => previewExpired(p.url)) && (
                  <div className="text-[10px] text-muted-foreground">
                    Estas muestras ya caducaron{voiceSampleUrl ? "; la voz elegida sigue guardada arriba." : "."} Para escuchar otras, regenera la muestra.
                  </div>
                )}
                {voiceDesign.previews.map((p, idx) => {
                  const n = idx + 1;
                  const isChosen = voiceDesign.chosen_index === n;
                  const expired = previewExpired(p.url);
                  return (
                    <div key={p.generated_voice_id || idx} className="flex items-center gap-1.5 rounded border border-border/40 px-1.5 py-1">
                      {expired ? (
                        <span className="h-6 flex-1 text-[10px] leading-6 text-muted-foreground">Muestra {n}: caducada</span>
                      ) : (
                        <audio controls preload="metadata" className="h-6 flex-1" src={p.url} />
                      )}
                      <button
                        onClick={() => void chooseVoicePreview(n)}
                        disabled={isChosen || expired || choosingPreview != null}
                        className="shrink-0 rounded border border-primary/60 px-1.5 py-0.5 text-[9px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {choosingPreview === n ? <Loader2 className="size-3 animate-spin" /> : isChosen ? "Elegida" : "Elegir"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <button
              onClick={() => void useStudio.getState().send(voiceSampleUrl ? `Regenera la muestra de voz de ${c.name}` : `Genera la muestra de voz de ${c.name}`)}
              disabled={streaming}
              title="Se lo pide al Director en el chat"
              className="flex w-full items-center justify-center gap-1 rounded-md border border-primary/60 px-1.5 py-1 text-[10px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {voiceSampleUrl ? <RefreshCw className="size-3" /> : <Sparkles className="size-3" />}
              {voiceSampleUrl ? "Regenerar voz" : "Generar voz"}
            </button>
          </div>
          <div><FieldLabel>Voz (muestra de audio, URL manual)</FieldLabel><EditableText value={voice?.sample_url ?? ""} onSave={(v) => updateVoice({ sample_url: v || null })} placeholder="https://…" className="text-xs" /></div>
          <div ref={xaiPreviewsRef} className="space-y-1.5 rounded-md border border-border/60 bg-background/40 p-2">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel>Voz en Grok (xai)</FieldLabel>
              <select
                value={c.gender ?? ""}
                onChange={(e) => void update({ gender: e.target.value || null })}
                title="Sexo del personaje: filtra las voces de Grok (y la de ElevenLabs al generarla)"
                className="rounded border border-border bg-card px-1 py-0.5 text-[9px]"
              >
                <option value="">Sexo: —</option>
                <option value="female">Sexo: Mujer</option>
                <option value="male">Sexo: Hombre</option>
              </select>
            </div>
            {xaiCurrent ? (
              <div className="space-y-1">
                <span className="text-[10px] text-muted-foreground">
                  Actual: <strong className="text-foreground">{xaiCurrent.name}</strong> · {xaiCurrent.pitch}, {xaiCurrent.pace}, {xaiCurrent.expressiveness}, {xaiCurrent.energy}
                </span>
                <audio
                  controls preload="metadata" className="h-7 w-full"
                  src={xaiCurrent.previewUrl(seriesLanguage).url}
                  onPlay={(e) => pauseOtherPreviews(e.currentTarget)}
                />
              </div>
            ) : xaiCurrentNew ? (
              <div className="text-[10px] text-muted-foreground">
                Actual: <strong className="text-foreground">{xaiCurrentNew.name}</strong> · voz nueva de xAI, sin muestra
              </div>
            ) : (
              <div className="text-[10px] text-muted-foreground">Sin voz de Grok elegida todavía.</div>
            )}
            {!xaiVoicesCatalog ? (
              <div className="text-[10px] text-muted-foreground">Cargando voces de Grok...</div>
            ) : xaiCandidates ? (
              <div className="max-h-72 space-y-1 overflow-y-auto">{xaiCandidates.map((c, i) => renderXaiCandidate(c, i))}</div>
            ) : (
              <>
                <div className="text-[9px] text-amber-600 dark:text-amber-400">
                  Indica el sexo arriba para filtrar las voces; de momento se muestran mujeres y hombres por separado.
                </div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Mujeres</div>
                <div className="max-h-60 space-y-1 overflow-y-auto">{xaiFemaleCandidates!.map((c, i) => renderXaiCandidate(c, i))}</div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Hombres</div>
                <div className="max-h-60 space-y-1 overflow-y-auto">{xaiMaleCandidates!.map((c, i) => renderXaiCandidate(c, i))}</div>
              </>
            )}
            {!!xaiCatalog?.unclassified.length && (
              <>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Sin clasificar</div>
                <div className="space-y-1">{xaiCatalog.unclassified.map(renderXaiUnclassified)}</div>
              </>
            )}
          </div>
          {!isNarrator && !!c.description && (
            <div><FieldLabel>Notas</FieldLabel><EditableArea value={c.description ?? ""} onSave={(v) => update({ description: v })} rows={2} /></div>
          )}
          {!isNarrator && (
          <details>
            <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-muted-foreground">Avanzado: prompt bloqueado</summary>
            <EditableArea value={c.locked_prompt ?? ""} onSave={(v) => update({ locked_prompt: v })} rows={4} className="mt-1 font-mono text-[11px]" />
          </details>
          )}
        </div>
      </div>
    </div>
  );
}
