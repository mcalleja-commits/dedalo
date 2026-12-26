"use client";
/**
 * «Doblajes» (sección Ver → pestaña Doblajes): la serie en otros idiomas sin volver a rodar los clips.
 * Arriba, un idioma por tarjeta con su estado y progreso; debajo, el detalle del idioma elegido con la
 * revisión de las frases por episodio y sus acciones. «Añadir idioma» llama a `create_dub`.
 * Ver docs/doblaje-y-voces.md.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AudioLines, CircleAlert, Clapperboard, Languages, PenLine, Plus, RotateCcw, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { readingOrder } from "@/lib/seasons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/primitives";
import { AddLanguageDialog } from "./AddLanguageDialog";
import { DubDetail } from "./DubDetail";
import { LanguageCard, LanguageChip, PendingLanguageCard } from "./LanguageCard";
import { PublishRow } from "./DubListingPanel";
import { availableLanguages, originalLanguage, seriesDubs, dubCounts, dubOutput, hasOriginalMontage, languageName, sameLanguage, toolErrorText, toolUnavailable } from "./dub-utils";
import { useDubTool } from "./useDubTool";

type Availability = "checking" | "ok" | "unavailable";

export function DubsView({ tabs, onWatch }: { tabs: React.ReactNode; onWatch: (lang: string) => void }) {
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const advanced = useAdvanced();
  const { confirmed, direct } = useDubTool();
  const dubs = useMemo(() => seriesDubs(graph), [graph]);
  const original = graph.series.language;
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<Availability>("checking");

  // ¿Están las herramientas del doblaje? (get_dub_status es gratis y no cambia nada).
  const probe = useCallback(async () => {
    const out = await direct("get_dub_status", {}, { reload: false });
    setAvailability(toolUnavailable(out) ? "unavailable" : "ok");
  }, [direct]);
  const check = () => {
    setAvailability("checking");
    void probe();
  };
  useEffect(() => {
    let alive = true;
    void direct("get_dub_status", {}, { reload: false }).then((out) => alive && setAvailability(toolUnavailable(out) ? "unavailable" : "ok"));
    return () => {
      alive = false;
    };
  }, [direct]);

  const episodes = useMemo(() => {
    const withLines = new Set(graph.lines.map((l) => l.node_id));
    return readingOrder(graph.nodes, graph.choices).filter((n) => withLines.has(n.id));
  }, [graph.nodes, graph.choices, graph.lines]);
  const montageable = graph.nodes.filter(hasOriginalMontage).length;
  const options = availableLanguages(original, dubs);
  const current = dubs.find((d) => d.lang === selected) ?? dubs[0] ?? null;
  const readOnly = availability === "unavailable";

  // Idioma que se está creando y aún no aparece en la serie: tarjeta provisional.
  const pending = creating && !dubs.some((d) => sameLanguage(d.lang, creating)) ? creating : null;

  const create = async (code: string) => {
    setAdding(false);
    setError(null);
    setCreating(code);
    setSelected(code);
    const out = await confirmed("create_dub", { language: code });
    setCreating(null);
    if (out.status !== "ok" && out.code !== "cancelled") {
      setError(toolErrorText(out, `No se ha podido empezar el doblaje al ${languageName(code).toLowerCase()}. Inténtalo de nuevo o pídeselo al Director.`, advanced));
    }
  };

  const addButton = (
    <Button variant={dubs.length ? "outline" : "default"} size={dubs.length ? "sm" : "default"} className="h-9 shrink-0" onClick={() => setAdding(true)} disabled={readOnly || !!pending || options.length === 0}>
      <Plus /> Añadir idioma
    </Button>
  );

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1120px] px-8 py-6">
        <header className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">{graph.series.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Tu serie en otros idiomas, con la voz de cada personaje y sin volver a rodar los clips.</p>
          </div>
          {(dubs.length > 0 || pending) && addButton}
        </header>
        <div className="mt-5">{tabs}</div>

        <div className="mt-6 space-y-6">
          {availability === "unavailable" && (
            <div className="flex items-center gap-3 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm text-foreground">
              <CircleAlert className="size-4 shrink-0 text-warning" />
              <p className="min-w-0 flex-1">El doblaje aún no está disponible en este estudio. Puedes ver lo que ya hay, pero no hacer cambios.</p>
              <Button variant="ghost" size="sm" onClick={() => void check()}>
                <RotateCcw /> Volver a comprobar
              </Button>
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-foreground">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
              <p className="min-w-0 flex-1 whitespace-pre-line">{error}</p>
              <button type="button" onClick={() => setError(null)} aria-label="Cerrar aviso" className="-m-0.5 shrink-0 rounded-md p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="size-4" />
              </button>
            </div>
          )}

          {graph.lines.length === 0 ? (
            <Intro
              title="Aún no hay frases que doblar"
              description="Cuando los episodios tengan guion con diálogos o narración, podrás doblar la serie a otros idiomas desde aquí."
            />
          ) : dubs.length === 0 && !pending ? (
            <Intro
              title="Lleva tu serie a otros idiomas"
              description={`Elige un idioma y traducimos las ${graph.lines.length} frases de la serie. Las revisas, generas las voces con la voz de cada personaje y montas cada episodio en ese idioma.`}
              action={addButton}
              steps
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card/60 px-4 py-3">
                <LanguageChip code={original} />
                <div className="min-w-0 flex-1 basis-[200px]">
                  <div className="text-sm font-semibold text-foreground">{languageName(original)}</div>
                  <div className="text-xs text-muted-foreground">Versión original</div>
                </div>
                <div className="min-w-[260px] flex-1">
                  <PublishRow compact language={originalLanguage(graph)} readOnly={readOnly} />
                </div>
              </div>

              <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }} role="list" aria-label="Idiomas del doblaje">
                {dubs.map((d) => {
                  const counts = dubCounts(graph.lines, d.lang, jobs);
                  const montaged = graph.nodes.filter((n) => !!dubOutput(n, d.lang)).length;
                  return (
                    <div role="listitem" key={d.lang} className="flex">
                      <LanguageCard
                        dub={d}
                        counts={counts}
                        montaged={montaged}
                        montageable={montageable}
                        selected={current?.lang === d.lang}
                        onSelect={() => setSelected(d.lang)}
                      />
                    </div>
                  );
                })}
                {pending && (
                  <div role="listitem" className="flex">
                    <PendingLanguageCard code={pending} />
                  </div>
                )}
              </div>

              {current && (
                <DubDetail
                  key={current.lang}
                  graph={graph}
                  dub={current}
                  counts={dubCounts(graph.lines, current.lang, jobs)}
                  episodes={episodes}
                  montaged={graph.nodes.filter((n) => !!dubOutput(n, current.lang)).length}
                  montageable={montageable}
                  readOnly={readOnly}
                  onWatch={() => onWatch(current.lang)}
                  onRetranslate={() => void create(current.lang)}
                />
              )}
            </>
          )}
        </div>
      </div>

      {adding && <AddLanguageDialog options={options} original={original} lineCount={graph.lines.length} onPick={(code) => void create(code)} onClose={() => setAdding(false)} />}
    </div>
  );
}

const STEPS = [
  { icon: <Languages />, title: "Traduce", text: "Cada frase, ajustada a lo que dura la original y con el contexto de la escena." },
  { icon: <PenLine />, title: "Revisa", text: "Corrige cualquier frase antes de generar las voces." },
  { icon: <AudioLines />, title: "Pon las voces", text: "Cada personaje habla el nuevo idioma con su propia voz." },
  { icon: <Clapperboard />, title: "Monta", text: "El mismo vídeo, los mismos efectos y la misma música, con subtítulos nuevos." },
];

/** Estado vacío del panel: qué es un doblaje y cómo se hace. */
function Intro({ title, description, action, steps }: { title: string; description: string; action?: React.ReactNode; steps?: boolean }) {
  return (
    <Card className="@container border-dashed px-6 py-10">
      <div className="flex flex-col items-center text-center">
        <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary [&_svg]:size-5">
          <Languages />
        </div>
        <div className="text-base font-semibold text-foreground">{title}</div>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">{description}</p>
        {action && <div className="mt-5">{action}</div>}
      </div>
      {steps && (
        <ol className="mx-auto mt-8 grid max-w-[880px] gap-3 @[36rem]:grid-cols-2 @[56rem]:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex items-start gap-3 rounded-xl border border-border bg-card/60 p-4 text-left">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground [&_svg]:size-4">{s.icon}</span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">
                  <span className="mr-1.5 tabular-nums text-muted-foreground">{i + 1}.</span>
                  {s.title}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
