"use client";
/**
 * Sección «Ver»: la serie montada (`PlayerView`) y sus doblajes (`DubsView`), con pestañas internas
 * («Ver la serie · Doblajes»), como «Mundo». El idioma elegido para ver se comparte: «Ver en francés»
 * desde Doblajes abre el reproductor en francés.
 */
import { useState } from "react";
import { Languages, Play } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Segmented } from "@/components/ui/primitives";
import { PlayerView } from "./PlayerView";
import { DubsView } from "./dubs/DubsView";

type WatchTab = "player" | "dubs";

/** Pestaña con la que se abrirá la sección la próxima vez (p. ej. «Revisar las frases» desde el montaje). */
let nextTab: WatchTab | null = null;
export function openWatchTab(tab: WatchTab): void {
  nextTab = tab;
}

export function WatchView() {
  const nDubs = useStudio((s) => (s.graph?.languages ?? []).filter((l) => l.role === "dub").length);
  const [tab, setTab] = useState<WatchTab>(() => {
    const t = nextTab ?? "player";
    nextTab = null;
    return t;
  });
  const [lang, setLang] = useState<string | null>(null);

  const tabs = (
    <Segmented<WatchTab>
      value={tab}
      onChange={setTab}
      items={[
        { id: "player", label: "Ver la serie", icon: <Play /> },
        { id: "dubs", label: "Doblajes", icon: <Languages />, count: nDubs || undefined },
      ]}
    />
  );

  if (tab === "dubs") {
    return (
      <DubsView
        tabs={tabs}
        onWatch={(l) => {
          setLang(l);
          setTab("player");
        }}
      />
    );
  }
  return <PlayerView headerSlot={tabs} lang={lang} onLangChange={setLang} />;
}
