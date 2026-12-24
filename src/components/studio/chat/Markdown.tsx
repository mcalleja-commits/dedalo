"use client";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Element } from "hast";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { dedupeAudioUrls, isAudioUrl } from "@/lib/audio-links";

/** `className` que llega del hast (remark-gfm): string, array de clases, o nada. */
function hasClass(className: unknown, name: string): boolean {
  if (typeof className === "string") return className.split(/\s+/).includes(name);
  if (Array.isArray(className)) return className.includes(name);
  return false;
}

/**
 * Busca el `<input type="checkbox">` que remark-gfm mete al principio de un `<li>` de tarea: directo
 * (lista "tight", lo habitual en un checklist de una línea por tarea) o dentro de un `<p>` (lista
 * "loose", párrafos con línea en blanco entre tareas).
 */
function findTaskCheckbox(children: Element["children"]): Element | null {
  for (const c of children) {
    if (c.type === "element" && c.tagName === "input") return c;
    if (c.type === "element" && c.tagName === "p") {
      const nested = c.children.find((cc): cc is Element => cc.type === "element" && cc.tagName === "input");
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Markdown del Director, con tipografía cómoda (Claude-like). react-markdown NO interpreta HTML
 * embebido por defecto (sin rehype-raw) — así nos aseguramos de no pintar nunca HTML en crudo.
 *
 * El Director escribe sus checklists de cambios como listas de tareas GFM (`- [ ] cambio` /
 * `- [x] cambio`). remark-gfm las convierte en un `<ul class="contains-task-list">` cuyos `<li>`
 * (`class="task-list-item"`) empiezan por un `<input type="checkbox" disabled>`. Aquí pintamos ese
 * checkbox como una casilla de solo lectura (sin bullet, marcada en el color primario con un check) y
 * atenuamos/tachamos el texto de las tareas ya hechas, en vez de dejar el checkbox nativo del navegador.
 */
const components: Components = {
  p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
  // Enlaces normales se quedan igual; un enlace a un archivo de audio (muestra de voz, `[Voz de
  // Lucía](url)`) se pinta como un reproductor inline, con una etiqueta pequeña para abrirlo aparte.
  a: ({ children, href, ...props }) => {
    if (isAudioUrl(href)) {
      return (
        <span className="my-2 block max-w-full">
          <audio controls preload="metadata" src={href} className="h-9 w-full max-w-sm" />
          <a href={href} target="_blank" rel="noreferrer" className="mt-1 block text-xs text-primary underline-offset-2 hover:underline">
            {children} · abrir
          </a>
        </span>
      );
    }
    return (
      <a {...props} href={href} target="_blank" rel="noreferrer" className="break-words text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary">
        {children}
      </a>
    );
  },
  ul: ({ children, className }) => (
    <ul className={cn("mb-3 space-y-1 last:mb-0", hasClass(className, "contains-task-list") ? "list-none pl-0" : "ml-5 list-disc marker:text-muted-foreground")}>
      {children}
    </ul>
  ),
  ol: ({ children }) => <ol className="mb-3 ml-5 list-decimal space-y-1 marker:text-muted-foreground marker:tabular-nums last:mb-0">{children}</ol>,
  li: ({ children, className, node }) => {
    if (!hasClass(className, "task-list-item")) return <li className="pl-0.5">{children}</li>;
    // El checkbox nativo que mete remark-gfm está en el hast del `li`; lo sustituimos por nuestro
    // propio chip (componente `input` de abajo), pero necesitamos su `checked` AQUÍ también para
    // atenuar/tachar el texto de la tarea — por eso se lee directo del hast (`node`), no del render.
    const checkbox = node ? findTaskCheckbox(node.children) : null;
    const checked = !!checkbox?.properties?.checked;
    return (
      <li className={cn("flex items-start gap-2", checked && "text-muted-foreground line-through decoration-muted-foreground/40")}>
        {children}
      </li>
    );
  },
  input: ({ type, checked }) => {
    if (type !== "checkbox") return null;
    return (
      <span
        className={cn(
          "mt-[5px] inline-flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-border bg-transparent",
        )}
      >
        {checked && <Check className="size-2.5" strokeWidth={3} />}
      </span>
    );
  },
  // Imágenes que enseña el Director (portadas, hojas, fotogramas…): miniatura que abre la imagen a
  // tamaño completo en una pestaña nueva. Solo http(s): nunca `javascript:` ni `data:`.
  img: ({ src, alt }) => {
    const url = typeof src === "string" && /^https?:\/\//i.test(src) ? src : null;
    if (!url) return null;
    return (
      <a href={url} target="_blank" rel="noreferrer" title="Abrir en una pestaña nueva" className="my-2 inline-block">
        {/* eslint-disable-next-line @next/next/no-img-element -- URL externa del CDN, tamaño libre */}
        <img
          src={url}
          alt={alt ?? ""}
          loading="lazy"
          className="max-h-72 max-w-full rounded-lg border border-border object-contain transition-opacity hover:opacity-90"
        />
        {alt && <span className="mt-1 block text-xs text-muted-foreground">{alt}</span>}
      </a>
    );
  },
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="mb-3 border-l-2 border-primary/40 pl-3 italic text-muted-foreground last:mb-0">{children}</blockquote>
  ),
  code: ({ className, children, ...props }) => {
    const isBlock = /language-/.test(className ?? "");
    if (isBlock) {
      return (
        <code className={cn("block overflow-x-auto p-3 font-mono text-xs leading-5", className)} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code className="break-words rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground" {...props}>
        {children}
      </code>
    );
  },
  pre: ({ children }) => <pre className="mb-3 max-w-full overflow-x-auto rounded-lg border border-border bg-surface-2 last:mb-0">{children}</pre>,
  h1: ({ children }) => <h1 className="mb-2 mt-5 text-base font-semibold first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-5 text-base font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-1.5 mt-4 text-sm font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-1 mt-3 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground first:mt-0">{children}</h4>,
  hr: () => <hr className="my-3 border-border" />,
  table: ({ children }) => (
    <div className="mb-3 max-w-full overflow-x-auto rounded-lg border border-border last:mb-0">
      <table className="w-full border-collapse text-xs tabular-nums">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface-2 text-muted-foreground">{children}</thead>,
  tr: ({ children }) => <tr className="border-b border-border last:border-b-0">{children}</tr>,
  th: ({ children }) => <th className="whitespace-nowrap px-2.5 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="px-2.5 py-1.5 align-top">{children}</td>,
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 break-words text-sm leading-relaxed text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {dedupeAudioUrls(text)}
      </ReactMarkdown>
    </div>
  );
}
