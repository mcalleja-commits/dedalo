"use client";
import { useCallback, useEffect } from "react";
import { useStudio } from "@/lib/store";
import { NodeEditor } from "./NodeEditor";

/**
 * Página del episodio a pantalla completa (capa sobre el estudio, con cabecera propia). Se abre desde
 * el mapa de episodios (`selectedNodeId` + `setNodeModal(true)`) y se cierra con «Episodios» o Esc.
 * Esc no la cierra si hay algo encima (el panel de un clip, un diálogo, la imagen ampliada) ni si
 * estás escribiendo en un campo.
 */
export function NodeModal() {
  const graph = useStudio((s) => s.graph);
  const selectedNodeId = useStudio((s) => s.selectedNodeId);
  const open = useStudio((s) => s.nodeModalOpen);
  const setNodeModal = useStudio((s) => s.setNodeModal);

  const node = graph?.nodes.find((n) => n.id === selectedNodeId) ?? null;
  const close = useCallback(() => setNodeModal(false), [setNodeModal]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const st = useStudio.getState();
      if (st.confirmState || st.toolConfirmState || st.lightbox) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      // Otro panel por encima de la página (p. ej. el detalle de un clip): Esc es suyo.
      if (document.querySelector('[aria-modal="true"]:not([data-episode-page])')) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Sin scroll del estudio por debajo mientras la página está abierta.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open || !node) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={node.title || "Episodio"}
      data-episode-page
      className="fixed inset-0 z-40 flex flex-col bg-background animate-in fade-in duration-150"
    >
      <NodeEditor key={node.id} node={node} onClose={close} />
    </div>
  );
}
