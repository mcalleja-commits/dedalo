"use client";
import { useState } from "react";
import { Plus, Users } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/primitives";
import { CharacterCard } from "./CharacterCard";
import { CharacterDetail } from "./cast/CharacterDetail";
import { AddCharacterPanel } from "./elements/AddCharacterPanel";
import { AskDirectorButton, CardGrid, PageHeader, StudioPage } from "./cast/shared";

/**
 * Sección «Reparto»: rejilla de tarjetas visuales (`CharacterCard`), panel de detalle al pulsar una
 * (`CharacterDetail`) y alta en panel lateral (`AddCharacterPanel`). Todo pasa por las MISMAS tools
 * que el Director (`create_character`/`update_character`/`delete_character`/
 * `generate_character_portrait`/`generate_character_sheet`, vía `useStudio().runTool`).
 * Los personajes van primero; el narrador (voz en off), al final.
 */
export function CharactersView() {
  const characters = useStudio((s) => s.graph?.characters) ?? [];
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = characters.find((c) => c.id === openId) ?? null;
  const sorted = [...characters].sort((a, b) => Number(a.kind === "narrator") - Number(b.kind === "narrator"));
  const people = characters.filter((c) => c.kind !== "narrator").length;

  return (
    <StudioPage>
      <PageHeader
        title="Reparto"
        description={
          characters.length
            ? `${people === 1 ? "1 personaje" : `${people} personajes`}${people !== characters.length ? " y el narrador" : ""}. Pulsa una tarjeta para ver sus imágenes, su voz y su ficha.`
            : "Los personajes de tu serie: su aspecto, su voz y su forma de ser."
        }
        action={
          <Button className="h-9" onClick={() => setAdding(true)}>
            <Plus /> Añadir personaje
          </Button>
        }
      />

      {characters.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title="Todavía no hay reparto"
          description="Pídele al Director que cree el reparto a partir de tu historia, o añade tú el primer personaje."
          action={<AskDirectorButton text="Crea el reparto de la serie a partir de la historia." />}
          className="py-16"
        />
      ) : (
        <CardGrid min={184}>
          {sorted.map((c) => (
            <CharacterCard key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
          ))}
        </CardGrid>
      )}

      {open && <CharacterDetail key={open.id} c={open} onClose={() => setOpenId(null)} />}
      {adding && <AddCharacterPanel onClose={() => setAdding(false)} />}
    </StudioPage>
  );
}
