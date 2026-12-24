"use client";
/** Detalle de un clip en un panel lateral grande: el editor del plano y navegación al anterior/siguiente. */
import { useEffect } from "react";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds } from "@/lib/ui-copy";
import { Drawer, StatusDot } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { Shot } from "@/lib/types";
import { ShotEditor } from "../ShotEditor";
import { clipState } from "./episode-utils";

export function ClipDrawer({ shots, shotId, onChange }: { shots: Shot[]; shotId: string | null; onChange: (id: string | null) => void }) {
  const jobs = useStudio((s) => s.jobs);
  const mutate = useStudio((s) => s.mutate);
  const askConfirm = useStudio((s) => s.askConfirm);
  const advanced = useAdvanced();
  const idx = shotId ? shots.findIndex((s) => s.id === shotId) : -1;
  const shot = idx >= 0 ? shots[idx] : null;
  const prev = idx > 0 ? shots[idx - 1] : null;
  const next = idx >= 0 && idx < shots.length - 1 ? shots[idx + 1] : null;

  // Si el clip desaparece (borrado), se cierra el panel.
  useEffect(() => {
    if (shotId && !shot) onChange(null);
  }, [shotId, shot, onChange]);

  // ← / → (con Alt) para pasar de clip sin salir del panel.
  useEffect(() => {
    if (!shot) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === "ArrowLeft" && prev) onChange(prev.id);
      if (e.key === "ArrowRight" && next) onChange(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shot, prev, next, onChange]);

  if (!shot) return null;
  const st = clipState(shot, jobs);

  const remove = async () => {
    const ok = await askConfirm({ title: "Borrar clip", message: `¿Borrar el clip ${idx + 1}? No se puede deshacer.`, confirmLabel: "Borrar" });
    if (ok) {
      onChange(next?.id ?? prev?.id ?? null);
      await mutate("shot", "delete", { id: shot.id });
    }
  };

  return (
    <Drawer
      open
      onClose={() => onChange(null)}
      width={1040}
      title={
        <span className="tabular-nums">
          Clip {idx + 1} <span className="font-normal text-muted-foreground">de {shots.length}</span>
        </span>
      }
      subtitle={
        <span className="inline-flex items-center gap-3 tabular-nums">
          <StatusDot tone={st.tone} pulse={st.pulse} label={st.label} />
          <span>{formatSeconds(shot.duration_seconds)}</span>
        </span>
      }
      footer={
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" disabled={!prev} onClick={() => prev && onChange(prev.id)} title="Clip anterior (Alt ←)">
            <ChevronLeft /> Anterior
          </Button>
          <Button variant="ghost" size="sm" disabled={!next} onClick={() => next && onChange(next.id)} title="Clip siguiente (Alt →)">
            Siguiente <ChevronRight />
          </Button>
          {advanced && (
            <Button variant="ghost" size="sm" onClick={() => void remove()} className="ml-auto text-danger hover:bg-danger/10 hover:text-danger">
              <Trash2 /> Borrar clip
            </Button>
          )}
        </div>
      }
    >
      <ShotEditor key={shot.id} shot={shot} />
    </Drawer>
  );
}
