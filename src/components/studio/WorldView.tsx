"use client";
/**
 * Sección «Mundo»: localizaciones y objetos clave de la serie, con pestañas internas
 * («Localizaciones · Objetos») y la acción «Añadir» de la pestaña activa.
 */
import { useState } from "react";
import { MapPin, Package, Plus } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/primitives";
import { LocationsView } from "./LocationsView";
import { PropsView } from "./PropsView";
import { PageHeader, StudioPage } from "./cast/shared";

type WorldTab = "locations" | "props";

export function WorldView() {
  const nLocations = useStudio((s) => s.graph?.locations.length ?? 0);
  const nProps = useStudio((s) => s.graph?.props.length ?? 0);
  const [tab, setTab] = useState<WorldTab>("locations");
  const [adding, setAdding] = useState<WorldTab | null>(null);

  return (
    <StudioPage>
      <PageHeader
        title="Mundo"
        description={
          tab === "locations"
            ? `Los sitios donde pasa tu historia.${nLocations ? " Pulsa uno para ver sus imágenes y su ficha." : ""}`
            : `Los objetos que importan en la trama y tienen que verse siempre iguales.${nProps ? " Pulsa uno para ver su ficha." : ""}`
        }
        action={
          <Button className="h-9" onClick={() => setAdding(tab)}>
            <Plus /> {tab === "locations" ? "Añadir localización" : "Añadir objeto"}
          </Button>
        }
      >
        <Segmented<WorldTab>
          value={tab}
          onChange={setTab}
          items={[
            { id: "locations", label: "Localizaciones", icon: <MapPin />, count: nLocations },
            { id: "props", label: "Objetos", icon: <Package />, count: nProps },
          ]}
        />
      </PageHeader>

      {tab === "locations" ? (
        <LocationsView adding={adding === "locations"} onAddClose={() => setAdding(null)} />
      ) : (
        <PropsView adding={adding === "props"} onAddClose={() => setAdding(null)} />
      )}
    </StudioPage>
  );
}
