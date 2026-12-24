"use client";
import { useState } from "react";
import { MapPin } from "lucide-react";
import { useStudio } from "@/lib/store";
import { EmptyState } from "@/components/ui/primitives";
import { LocationCard } from "./LocationCard";
import { LocationDetail } from "./world/LocationDetail";
import { AddLocationPanel } from "./elements/AddLocationPanel";
import { AskDirectorButton, CardGrid } from "./cast/shared";

/**
 * Localizaciones de «Mundo»: rejilla de tarjetas (`LocationCard`), panel de detalle (`LocationDetail`)
 * y alta (`AddLocationPanel`). Todo pasa por las MISMAS tools que el Director (`create_location`/
 * `update_location`/`delete_location`/`generate_location_image`/`generate_location_sheet`).
 * La cabecera y la acción «Añadir» las pone `WorldView`; aquí llega `adding`/`onAddClose`.
 */
export function LocationsView({ adding, onAddClose }: { adding: boolean; onAddClose: () => void }) {
  const locations = useStudio((s) => s.graph?.locations) ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const open = locations.find((l) => l.id === openId) ?? null;

  return (
    <>
      {locations.length === 0 ? (
        <EmptyState
          icon={<MapPin />}
          title="Todavía no hay localizaciones"
          description="Pídele al Director que cree los sitios donde pasa la historia, o añade tú el primero."
          action={<AskDirectorButton text="Crea las localizaciones de la serie a partir de la historia." />}
          className="py-16"
        />
      ) : (
        <CardGrid min={264}>
          {locations.map((l) => (
            <LocationCard key={l.id} l={l} onOpen={() => setOpenId(l.id)} />
          ))}
        </CardGrid>
      )}
      {open && <LocationDetail key={open.id} l={open} onClose={() => setOpenId(null)} />}
      {adding && <AddLocationPanel onClose={onAddClose} />}
    </>
  );
}
