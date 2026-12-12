"use client";
import { useEffect, useRef, useState } from "react";
import { Send, Sparkles, ChevronDown, ChevronRight, Wrench, CircleAlert, Clapperboard, FileText, Mic, Film, Loader2, Shuffle } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { getSkill } from "@/lib/director/skills";
import type { SeriesType } from "@/lib/types";
import type { ChatLine, ToolCall } from "@/lib/store";

/**
 * Formatea la duración de una herramienta. La mayoría de tools solo escriben en BD o
 * encolan un job (ms reales), por eso mostramos ms cuando es <1s en vez de "0.0s".
 * El tiempo de generación real (imagen/vídeo) no es esto: ocurre en el job asíncrono.
 */
function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

// Banco de ideas para el estado inicial. Se muestran 3 al azar; el botón "Otras ideas" las reemplaza.
const SUGGESTION_POOL = [
  "Quiero un thriller romántico vertical con 2 finales",
  "Crea una historia de terror en un hotel abandonado",
  "Una comedia romántica con un giro inesperado",
  "Un drama familiar con un secreto que lo cambia todo",
  "Ciencia ficción: la última transmisión de una estación espacial",
  "Terror rural en un pueblo que esconde algo bajo tierra",
  "Un atraco que sale mal contado desde tres puntos de vista",
  "Una historia de fantasmas en un faro aislado",
  "Suspense: un mensaje de voz que no debería existir",
  "Romance de verano con una decisión imposible al final",
  "Un true crime ficticio sobre una desaparición en la montaña",
  "Fantasía oscura: una niña que habla con las sombras",
];

/** Elige `n` ideas al azar del banco, sin repetir. */
function pickSuggestions(n: number): string[] {
  return [...SUGGESTION_POOL].sort(() => Math.random() - 0.5).slice(0, n);
}

const TYPE_ICONS = {
  serie: Film,
  cuento: FileText,
  audiolibro: Mic,
} as const;

export function ChatPanel() {
  const { chat, send, streaming, options, graph, initialType } = useStudio();
  const [text, setText] = useState("");
  const [modelLabel, setModelLabel] = useState("Claude");
  const [suggestions, setSuggestions] = useState<string[]>(() => pickSuggestions(3));
  const scrollRef = useRef<HTMLDivElement>(null);

  // Etiqueta del modelo REAL del Director (no un texto fijo): la da /api/director/model.
  useEffect(() => {
    let alive = true;
    fetch("/api/director/model")
      .then((r) => r.json())
      .then((d: { label?: string }) => { if (alive && d.label) setModelLabel(d.label); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Determinar el tipo de proyecto y la skill activa
  const projectType: SeriesType = graph?.series.type ?? (initialType as SeriesType) ?? "serie";
  const skill = getSkill(projectType);
  const TypeIcon = TYPE_ICONS[projectType];

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [chat, options]);

  const submit = (value?: string) => {
    const v = (value ?? text).trim();
    if (!v || streaming) return;
    setText("");
    void send(v);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Clapperboard className="size-4 text-primary" />
        <span className="text-sm font-semibold">Director</span>

        {/* Chip de skill */}
        <div className="ml-2 flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
          <TypeIcon className="size-3" />
          <span>{skill.label}</span>
        </div>

        <span className="ml-auto text-[11px] text-muted-foreground" title="Modelo configurado en DEDALO_LLM_MODEL">{modelLabel}</span>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {chat.length === 0 && (
          <div className="mt-6 text-center">
            <Sparkles className="mx-auto mb-3 size-7 text-primary" />
            <p className="text-sm text-muted-foreground">
              Cuéntame qué historia quieres crear. Yo escribo el guion, los personajes y ramifico la trama.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  onClick={() => submit(s)}
                  className="rounded-lg border border-border bg-card/50 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                >
                  {s}
                </button>
              ))}
              <button
                onClick={() => setSuggestions(pickSuggestions(3))}
                className="mt-1 flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
              >
                <Shuffle className="size-3.5" /> Otras ideas
              </button>
            </div>
          </div>
        )}

        {chat.map((l) => (
          <ChatBubble key={l.id} line={l} />
        ))}

        {options && (
          <div className="rounded-xl border border-primary/30 bg-card/70 p-3">
            <p className="mb-2 text-sm font-medium">{options.question}</p>
            <div className="flex flex-col gap-2">
              {options.options.map((o) => (
                <button
                  key={o.label}
                  onClick={() => submit(o.label)}
                  className="rounded-lg border border-border bg-background/60 px-3 py-2 text-left transition-colors hover:border-primary"
                >
                  <div className="text-sm font-medium">{o.label}</div>
                  {o.description && <div className="text-xs text-muted-foreground">{o.description}</div>}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-border p-3">
        <div className="flex items-end gap-2 rounded-xl border border-border bg-card/60 p-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={streaming ? "El Director está trabajando…" : skill.chatPlaceholder}
            disabled={streaming}
            className="max-h-32 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60"
          />
          <Button size="icon" onClick={() => submit()} disabled={streaming || !text.trim()} aria-label="Enviar">
            <Send className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function ChatBubble({ line }: { line: ChatLine }) {
  if (line.role === "system") {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span>{line.text}</span>
      </div>
    );
  }

  const isUser = line.role === "user";
  const isAssistant = line.role === "assistant";

  return (
    <div className="space-y-2">
      {/* Burbuja de texto: solo si hay texto. Mientras el Director aún no ha escrito nada,
          el único indicador es el bloque "Trabajando…" de abajo (sin burbuja vacía con "…"). */}
      {line.text && (
        <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
          <div
            className={cn(
              "max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm",
              isUser ? "bg-primary text-primary-foreground" : "bg-card text-foreground",
            )}
          >
            {line.text}
          </div>
        </div>
      )}

      {/* Indicador de trabajo: visible mientras el turno está en curso (aunque no haya tools aún);
          al terminar solo se mantiene si hubo herramientas. */}
      {isAssistant && ((line.tools && line.tools.length > 0) || (!line.toolsEndTime && !!line.toolsStartTime)) && (
        <ToolsBlock tools={line.tools ?? []} startTime={line.toolsStartTime} endTime={line.toolsEndTime} />
      )}
    </div>
  );
}

function ToolsBlock({ tools, startTime, endTime }: { tools: ToolCall[]; startTime?: number; endTime?: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const done = !!endTime;

  // Cronómetro en vivo solo mientras el turno sigue abierto; al terminar se congela en endTime.
  useEffect(() => {
    if (!startTime || endTime) return;
    const interval = setInterval(() => setElapsed(Date.now() - startTime), 100);
    return () => clearInterval(interval);
  }, [startTime, endTime]);

  const liveElapsed = startTime ? (endTime ? endTime - startTime : elapsed) : 0;
  const duration = Math.max(0, Math.round(liveElapsed / 1000));
  const allOk = tools.every((t) => t.ok);
  const hasTools = tools.length > 0;

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="ml-4">
      <CollapsibleTrigger className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60">
        {isOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {!done ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <Wrench className={cn("size-3", hasTools && !allOk && "text-destructive")} />
        )}
        <span className="font-medium">
          {!done ? "Trabajando…" : hasTools ? `Trabajó ${duration}s` : "Listo"}
        </span>
        {hasTools && <span className="text-[10px]">({tools.length} herramienta{tools.length > 1 ? "s" : ""})</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-1 space-y-1 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
        {hasTools ? (
          tools.map((tool) => (
            <div key={tool.id} className="flex items-start gap-2 text-xs">
              <span className={cn("shrink-0", tool.ok ? "text-green-600" : "text-destructive")}>
                {tool.ok ? "✓" : "✕"}
              </span>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{tool.name}</span>
                  {tool.durationMs != null && (
                    <span className="text-[10px] text-muted-foreground">{fmtDuration(tool.durationMs)}</span>
                  )}
                </div>
                <div className="text-muted-foreground">{tool.summary}</div>
              </div>
            </div>
          ))
        ) : (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Sparkles className="size-3" />
            <span>Razonando y decidiendo próximas acciones...</span>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
