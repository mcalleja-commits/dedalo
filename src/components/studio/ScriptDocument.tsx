"use client";
import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Guion de la escena (`node.script`, markdown que compone el Director desde los clips) maquetado como un
 * guion de verdad, en vez del texto en bruto con `#` y `**`. El formato es siempre el mismo:
 *   `# logline` · `**Campo:** valor` · `## S1. EXT. LUGAR — HORA` · `### S1.B1 (6 s)` + acción ·
 *   `- **Hablante *(acotación)*:** "frase"` · `  *Propósito:* …` · `---` + `Estado: ✅ Aprobado` (pie)
 * Cualquier otra línea se pinta como párrafo, así que un guion con otra forma se sigue leyendo entero.
 * Solo lectura; no interpreta HTML.
 */

type Block =
  | { kind: "logline"; text: string }
  | { kind: "scene"; text: string }
  | { kind: "beat"; code: string; duration: string | null }
  | { kind: "meta"; items: { label: string; value: string }[] }
  | { kind: "dialogue"; speaker: string; notes: string[]; text: string }
  | { kind: "purpose"; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "rule" }
  | { kind: "footer"; items: { label: string; value: string }[] }
  | { kind: "para"; text: string };

const META = /^\*\*([^*]+?):\*\*\s*(.*)$/;
const DIALOGUE = /^-\s+\*\*(.+?):\*\*\s*(.*)$/;
const PURPOSE = /^\*Prop[oó]sito:\*\s*(.*)$/i;

export function parseScript(md: string): Block[] {
  const blocks: Block[] = [];
  let inFooter = false;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpExecArray | null;
    if (/^-{3,}$/.test(line)) {
      blocks.push({ kind: "rule" });
      inFooter = true;
    } else if (inFooter && (m = /^([^:*]{2,40}):\s+(.+)$/.exec(line))) {
      const last = blocks[blocks.length - 1];
      const item = { label: m[1].trim(), value: m[2].trim() };
      if (last?.kind === "footer") last.items.push(item);
      else blocks.push({ kind: "footer", items: [item] });
    } else if (line.startsWith("### ")) {
      const t = line.slice(4).trim();
      const d = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
      blocks.push({ kind: "beat", code: d ? d[1] : t, duration: d ? d[2] : null });
    } else if (line.startsWith("## ")) {
      blocks.push({ kind: "scene", text: line.slice(3).trim() });
    } else if (line.startsWith("# ")) {
      blocks.push({ kind: "logline", text: line.slice(2).trim() });
    } else if ((m = DIALOGUE.exec(line))) {
      const notes = [...m[1].matchAll(/\*\(([^*]*?)\)\*/g)].map((x) => x[1].trim());
      const speaker = m[1].replace(/\*\([^*]*?\)\*/g, "").replace(/\*/g, "").trim();
      blocks.push({ kind: "dialogue", speaker, notes, text: m[2].trim().replace(/^"(.*)"$/, "$1") });
    } else if ((m = PURPOSE.exec(line))) {
      blocks.push({ kind: "purpose", text: m[1] });
    } else if ((m = META.exec(line))) {
      const last = blocks[blocks.length - 1];
      const item = { label: m[1].trim(), value: m[2].trim() };
      if (last?.kind === "meta") last.items.push(item);
      else blocks.push({ kind: "meta", items: [item] });
    } else if (line.startsWith("- ")) {
      blocks.push({ kind: "bullet", text: line.slice(2) });
    } else {
      blocks.push({ kind: "para", text: line });
    }
  }
  return blocks;
}

/** Alias (sin @, en minúsculas) → nombre visible del personaje, lugar u objeto. */
type Names = Record<string, string>;

/** Negrita, cursiva y @alias (personajes, lugares, objetos) dentro de una línea. */
function Inline({ text, names }: { text: string; names?: Names }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|@[\p{L}\p{N}_-]+)/u).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={i} className="font-semibold text-foreground">{p.slice(2, -2)}</strong>;
        if (p.startsWith("*") && p.endsWith("*") && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
        if (p.startsWith("@")) return <span key={i} className="font-medium text-primary">{names?.[p.slice(1).toLowerCase()] ?? p.slice(1)}</span>;
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}

function MetaGrid({ items, compact, names }: { items: { label: string; value: string }[]; compact?: boolean; names?: Names }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(0,12.5rem)_1fr] gap-x-3 gap-y-1", compact ? "text-[12px]" : "text-[13px]")}>
      {items.map((it, i) => (
        <Fragment key={i}>
          <dt className="pt-px text-[10px] font-medium uppercase leading-5 tracking-wider text-muted-foreground">{it.label}</dt>
          <dd className="leading-5 text-foreground/85"><Inline text={it.value} names={names} /></dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function ScriptDocument({ markdown, names, className }: { markdown: string; names?: Names; className?: string }) {
  const blocks = parseScript(markdown);
  const out: ReactNode[] = [];
  let sawScene = false;
  blocks.forEach((b, i) => {
    switch (b.kind) {
      case "logline":
        out.push(
          <p key={i} className="border-l-2 border-sky-400/70 pl-3 text-[15px] italic leading-relaxed text-foreground">
            <Inline text={b.text} names={names} />
          </p>,
        );
        break;
      case "scene":
        sawScene = true;
        out.push(
          <h3 key={i} className="mt-7 rounded-md border-l-4 border-sky-500 bg-sky-500/10 px-3 py-1.5 font-mono text-[12px] font-semibold uppercase tracking-wider text-sky-200 first:mt-0">
            {b.text}
          </h3>,
        );
        break;
      case "beat":
        out.push(
          <div key={i} className="mt-5 flex items-center gap-2">
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground/80">{b.code}</span>
            {b.duration && <span className="font-mono text-[10px] text-muted-foreground">{b.duration}</span>}
            <span className="h-px flex-1 bg-border/60" />
          </div>,
        );
        break;
      case "meta":
        out.push(
          <div key={i} className={cn(sawScene ? "mt-2" : "mt-3 rounded-md border border-border/60 bg-card/30 p-3")}>
            <MetaGrid items={b.items} compact={sawScene} names={names} />
          </div>,
        );
        break;
      case "dialogue":
        out.push(
          <div key={i} className="mx-auto mt-3 max-w-[34rem] text-center">
            <div className="text-[11px] font-bold uppercase tracking-widest text-foreground/90">{b.speaker}</div>
            {b.notes.length > 0 && <div className="text-[11px] italic text-muted-foreground">({b.notes.join(") (")})</div>}
            <div className="mt-0.5 text-[14px] leading-relaxed text-foreground"><Inline text={b.text} names={names} /></div>
          </div>,
        );
        break;
      case "purpose":
        out.push(
          <p key={i} className="mt-1.5 text-[11px] italic leading-snug text-muted-foreground/80">
            <span className="not-italic font-medium uppercase tracking-wider text-muted-foreground/70">Propósito · </span>
            <Inline text={b.text} names={names} />
          </p>,
        );
        break;
      case "rule":
        out.push(<hr key={i} className="mt-6 border-border/60" />);
        break;
      case "footer":
        out.push(
          <div key={i} className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {b.items.map((it, k) => (
              <span key={k}>
                <span className="uppercase tracking-wider">{it.label}</span> · <span className="text-foreground/80">{it.value}</span>
              </span>
            ))}
          </div>,
        );
        break;
      case "bullet":
        out.push(
          <p key={i} className="mt-1 pl-4 -indent-3 text-[13px] leading-relaxed text-foreground/85">
            · <Inline text={b.text} names={names} />
          </p>,
        );
        break;
      default:
        out.push(
          <p key={i} className="mt-1.5 text-[13.5px] leading-relaxed text-foreground/90">
            <Inline text={b.text} names={names} />
          </p>,
        );
    }
  });
  return <div className={cn("space-y-0", className)}>{out}</div>;
}
