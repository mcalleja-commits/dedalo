"use client";
import { useRef } from "react";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, FieldLabel } from "./fields";
import { voiceLabel } from "@/lib/voices";
import { rankXaiVoices, type RankedXaiVoice } from "@/lib/voice-xai-match";
import { findXaiVoice } from "@/lib/voices-xai";
import { resolveCharacterGender } from "@/lib/character-gender";
import { Trash2, Sparkles, Loader2, RefreshCw } from "lucide-react";
import { ElementImageSlot } from "./elements/ElementImageSlot";
import { ImproveWithAiButton } from "./elements/ImproveWithAiButton";
import { WardrobeVariantsEditor, type WardrobeVariantInput } from "./elements/WardrobeVariantsEditor";
import { elementJobBusySince, elementJobLastSecs } from "./elements/elementJobs";
import type { Character } from "@/lib/types";

/**
 * Ficha de un personaje ya creado: campos editables (guardan al salir del campo, `update_character`),
 * imágenes (retrato + hoja por defecto + una hoja por vestuario alternativo, con `runTool` y el
 * diálogo de confirmación de coste), "Mejorar con IA" y la voz: el botón «Generar/Regenerar voz» NO
 * llama a `generate_character_voice` directamente — se lo pide al Director por chat (`send`, ver
 * `references/03-personajes.md`), mismo camino que si el usuario lo pidiera escribiendo, para que
 * elija sexo/voz/texto con criterio en vez de con los valores por defecto de la tool. La voz de Grok
 * (catálogo propio) sí se elige desde aquí con `set_character_provider_voice`
 * (ver `src/lib/voice-xai-match.ts`), porque es una elección mecánica sin texto que redactar.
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

  // Voz de Grok (xai): catálogo propio (src/lib/voices-xai.ts), nunca audio del personaje. `gender`
  // (o, si falta, el inferido de toda la ficha) filtra SIEMPRE las candidatas por sexo: nunca se
  // mezclan voces de hombre y mujer en una sola lista salvo que el sexo sea desconocido de verdad.
  const voiceDescription = voice?.description ?? c.description ?? null;
  const xaiVoiceId = voice?.voice_ids?.xai ?? null;
  const xaiCurrent = xaiVoiceId ? findXaiVoice(xaiVoiceId) : null;
  const resolvedGender = resolveCharacterGender(c);
  const xaiCandidates = resolvedGender
    ? rankXaiVoices({ gender: resolvedGender, description: voiceDescription, language: seriesLanguage, topN: 5 })
    : null;
  const xaiFemaleCandidates = !resolvedGender ? rankXaiVoices({ gender: "female", description: voiceDescription, language: seriesLanguage, topN: 3 }) : null;
  const xaiMaleCandidates = !resolvedGender ? rankXaiVoices({ gender: "male", description: voiceDescription, language: seriesLanguage, topN: 3 }) : null;
  const chooseXaiVoice = (voiceId: string) => runTool("set_character_provider_voice", { character_id: c.id, provider: "xai", voice_id: voiceId });
  const xaiPreviewsRef = useRef<HTMLDivElement>(null);
  // Un solo audio sonando a la vez dentro de este bloque: al reproducir uno, se pausan los demás.
  const pauseOtherPreviews = (playing: HTMLAudioElement) => {
    xaiPreviewsRef.current?.querySelectorAll("audio").forEach((a) => { if (a !== playing) a.pause(); });
  };
  const renderXaiCandidate = ({ voice: v, reason }: RankedXaiVoice) => {
    const preview = v.previewUrl(seriesLanguage);
    const isCurrent = v.voice_id === xaiVoiceId;
    return (
      <div key={v.voice_id} className="flex items-center gap-1.5 rounded border border-border/40 px-1.5 py-1">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[10px] font-medium">{v.name}{isCurrent ? " · actual" : ""}</div>
          <div className="truncate text-[9px] text-muted-foreground">
            {reason}{preview.isSpanishFallback ? " Muestra en español (el idioma de la serie aún no tiene preview propia)." : ""}
          </div>
        </div>
        <audio controls preload="none" className="h-6 w-28 shrink-0" src={preview.url} onPlay={(e) => pauseOtherPreviews(e.currentTarget)} />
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
  const voiceSince = elementJobBusySince(jobs, "character", c.id, "voice_sample_url");
  const voiceBusy = voiceSince != null;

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
            <FieldLabel>Muestra de voz (ElevenLabs eleven_v3)</FieldLabel>
            {voice?.voice_ids?.elevenlabs && <div className="text-[10px] text-muted-foreground">Voz: {voiceLabel(voice.voice_ids.elevenlabs)}</div>}
            {voiceSampleUrl && <audio controls preload="none" src={voiceSampleUrl} className="h-8 w-full" />}
            <button
              onClick={() => void useStudio.getState().send(voiceSampleUrl ? `Regenera la muestra de voz de ${c.name}` : `Genera la muestra de voz de ${c.name}`)}
              disabled={voiceBusy || streaming}
              title="Se lo pide al Director en el chat"
              className="flex w-full items-center justify-center gap-1 rounded-md border border-primary/60 px-1.5 py-1 text-[10px] text-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {voiceBusy ? <Loader2 className="size-3 animate-spin" /> : voiceSampleUrl ? <RefreshCw className="size-3" /> : <Sparkles className="size-3" />}
              {voiceBusy ? "Procesando…" : voiceSampleUrl ? "Regenerar voz" : "Generar voz"}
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
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground">
                  Actual: <strong className="text-foreground">{xaiCurrent.name}</strong> · {xaiCurrent.pitch}, {xaiCurrent.pace}, {xaiCurrent.expressiveness}, {xaiCurrent.energy}
                </span>
                <audio
                  controls preload="none" className="h-6 flex-1"
                  src={xaiCurrent.previewUrl(seriesLanguage).url}
                  onPlay={(e) => pauseOtherPreviews(e.currentTarget)}
                />
              </div>
            ) : (
              <div className="text-[10px] text-muted-foreground">Sin voz de Grok elegida todavía.</div>
            )}
            {xaiCandidates ? (
              <div className="space-y-1">{xaiCandidates.map(renderXaiCandidate)}</div>
            ) : (
              <>
                <div className="text-[9px] text-amber-600 dark:text-amber-400">
                  Indica el sexo arriba para filtrar las voces; de momento se muestran mujeres y hombres por separado.
                </div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Mujeres</div>
                <div className="space-y-1">{xaiFemaleCandidates!.map(renderXaiCandidate)}</div>
                <div className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">Hombres</div>
                <div className="space-y-1">{xaiMaleCandidates!.map(renderXaiCandidate)}</div>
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
