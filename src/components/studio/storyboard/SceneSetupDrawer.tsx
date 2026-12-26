"use client";
/** Panel para editar el decorado de una escena (distribución, luz, entorno): guarda con `set_scene_setup`. */
import { useId, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Drawer } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { SceneSetup, StoryNode } from "@/lib/types";
import { selectCls } from "../episode/DecisionsTab";
import { LinesField, PairsField, overline, pairsClean, type Pair } from "./form-parts";
import { useStoryboardTool } from "./useStoryboardTool";

export function SceneSetupDrawer({
  node,
  sceneId,
  title,
  setup,
  defaultLocationId,
  onClose,
}: {
  node: StoryNode;
  sceneId: string;
  title: string;
  setup: SceneSetup | null;
  defaultLocationId: string | null;
  onClose: () => void;
}) {
  const graph = useStudio((s) => s.graph)!;
  const { direct } = useStoryboardTool();
  const locId = useId();
  const [layout, setLayout] = useState(setup?.layout ?? "");
  const [lighting, setLighting] = useState(setup?.lighting ?? "");
  const [env, setEnv] = useState<Pair[]>((setup?.environment ?? []).map((e) => ({ a: e.item, b: e.state })));
  const [continues, setContinues] = useState(!!setup?.continues_previous_scene);
  const [locationId, setLocationId] = useState(setup?.location_id ?? defaultLocationId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    const out = await direct("set_scene_setup", {
      node_code: node.code,
      scene_id: sceneId,
      layout: layout.trim(),
      lighting: lighting.trim(),
      environment: pairsClean(env).map((r) => ({ item: r.a, state: r.b })),
      continues_previous_scene: continues,
      ...(locationId ? { location_id: locationId } : {}),
    });
    setBusy(false);
    if (out.status === "ok") onClose();
    else setError(out.message);
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width={560}
      title="Decorado de la escena"
      subtitle={title}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" className="h-9" onClick={onClose}>
            Cancelar
          </Button>
          <Button className="h-9" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Guardar decorado
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-sm leading-relaxed text-muted-foreground">
          El decorado es fijo en toda la escena: la imagen maestra sale de aquí y los fotogramas de cada clip, de la maestra. Si cambias algo,
          rehaz la maestra.
        </p>
        <LinesField
          label="Distribución"
          value={layout}
          onChange={setLayout}
          rows={3}
          placeholder="Ventana redonda arriba a la derecha; banco de cobre en el centro; estantería a la izquierda…"
          hint="Dónde está cada cosa en el cuadro. No se mueve en toda la escena."
        />
        <LinesField label="Luz" value={lighting} onChange={setLighting} rows={2} placeholder="Neón cian por la ventana, lámpara de cobre encendida sobre el banco" />
        <PairsField
          label="Entorno al empezar"
          rows={env}
          onChange={setEnv}
          placeholderA="Elemento (puerta)"
          placeholderB="Cómo está (abierta)"
          addLabel="Añadir elemento"
          hint="Puertas, lámparas, pantallas… y cómo están al empezar la escena."
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={locId} className={overline}>
            Localización
          </label>
          <select id={locId} value={locationId} onChange={(e) => setLocationId(e.target.value)} className={selectCls}>
            <option value="">La del episodio</option>
            {graph.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface-2/60 px-4 py-3">
          <Switch checked={continues} onChange={setContinues} label="Sigue a la escena anterior" className="mt-0.5" />
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">Sigue a la escena anterior</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              En el mismo sitio y sin salto de tiempo: empieza como acabó la anterior (vestuario, objetos, heridas).
            </p>
          </div>
        </div>
        {error && <p className="whitespace-pre-line rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-foreground">{error}</p>}
      </div>
    </Drawer>
  );
}
