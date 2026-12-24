"use client";
import { useState } from "react";
import { Package } from "lucide-react";
import { useStudio } from "@/lib/store";
import { EmptyState } from "@/components/ui/primitives";
import { PropCard } from "./PropCard";
import { PropDetail } from "./world/PropDetail";
import { AddPropPanel } from "./elements/AddPropPanel";
import { AskDirectorButton, CardGrid } from "./cast/shared";

/**
 * Objetos de «Mundo»: rejilla de tarjetas (`PropCard`), panel de detalle (`PropDetail`) y alta
 * (`AddPropPanel`). Mismas tools que el Director (`create_prop`/`update_prop`/`delete_prop`/
 * `generate_prop_image`/`generate_prop_sheet`). La cabecera la pone `WorldView`.
 */
export function PropsView({ adding, onAddClose }: { adding: boolean; onAddClose: () => void }) {
  const props = useStudio((s) => s.graph?.props) ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const open = props.find((p) => p.id === openId) ?? null;

  return (
    <>
      {props.length === 0 ? (
        <EmptyState
          icon={<Package />}
          title="Todavía no hay objetos"
          description="Son opcionales: solo los que son una pista, salen en varios episodios o se ven en primer plano."
          action={<AskDirectorButton text="¿Qué objetos importantes salen en la historia? Créalos." />}
          className="py-16"
        />
      ) : (
        <CardGrid min={184}>
          {props.map((p) => (
            <PropCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} />
          ))}
        </CardGrid>
      )}
      {open && <PropDetail key={open.id} p={open} onClose={() => setOpenId(null)} />}
      {adding && <AddPropPanel onClose={onAddClose} />}
    </>
  );
}
