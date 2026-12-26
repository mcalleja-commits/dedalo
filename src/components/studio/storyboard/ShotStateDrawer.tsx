"use client";
/**
 * Editor del estado estructurado de un plano (`Shot.state`): cómo está todo al EMPEZAR (personajes con
 * vestuario, accesorios, heridas, manos, posición y emoción; objetos; entorno), qué puede cambiar, qué no
 * y cómo acaba. Guarda con `update_shot { shot_id, state }`.
 */
import { useId, useMemo, useState } from "react";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Drawer, IconButton } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { CharacterState, Shot, ShotState, ShotStateEnd } from "@/lib/types";
import { LinesField, PairsField, TextField, pairsClean, toLines, type Pair } from "./form-parts";
import { useStoryboardTool } from "./useStoryboardTool";

interface CharDraft {
  ref: string;
  look: string;
  accessories: string;
  injuries: string;
  left: string;
  right: string;
  position: string;
  emotion: string;
}

const EMPTY_CHAR: CharDraft = { ref: "", look: "", accessories: "", injuries: "", left: "", right: "", position: "", emotion: "" };

function draftOf(c: Partial<CharacterState> & { ref: string }): CharDraft {
  return {
    ref: c.ref,
    look: c.look ?? "",
    accessories: (c.accessories ?? []).join("\n"),
    injuries: (c.injuries ?? []).join("\n"),
    left: c.hands?.left ?? "",
    right: c.hands?.right ?? "",
    position: c.position ?? "",
    emotion: c.emotion ?? "",
  };
}

const refOf = (s: string) => {
  const t = s.trim();
  return t && !t.startsWith("@") ? `@${t}` : t;
};

/** Estado inicial de un plano que aún no lo tiene: sus personajes con el vestuario del plano y las manos vacías. */
function initialState(shot: Shot, aliasById: Map<string, string>): ShotState {
  const characters: CharacterState[] = (shot.character_ids ?? [])
    .map((id) => aliasById.get(id))
    .filter((a): a is string => !!a)
    .map((alias) => {
      const id = [...aliasById.entries()].find(([, a]) => a === alias)?.[0];
      const look = shot.wardrobe_looks?.find((w) => w.character_id === id)?.looks[0] ?? "default";
      return { ref: `@${alias}`, look, accessories: [], injuries: [], hands: { left: "vacía", right: "vacía" }, position: "", emotion: null };
    });
  return { characters, props: [], environment: [], allowed_changes: [], forbidden_changes: [], end: null };
}

export function ShotStateDrawer({ shot, title, onClose }: { shot: Shot; title: string; onClose: () => void }) {
  const graph = useStudio((s) => s.graph)!;
  const { direct } = useStoryboardTool();
  const charsListId = useId();
  const propsListId = useId();
  const aliasById = useMemo(() => new Map(graph.characters.filter((c) => c.alias).map((c) => [c.id, c.alias!])), [graph.characters]);
  const looks = useMemo(() => {
    const names = new Set<string>(["default"]);
    for (const c of graph.characters) for (const w of c.wardrobe_variants ?? []) if (w.name) names.add(w.name);
    return [...names];
  }, [graph.characters]);
  const looksListId = useId();

  const base = shot.state ?? initialState(shot, aliasById);
  const [chars, setChars] = useState<CharDraft[]>(base.characters.map(draftOf));
  const [props, setProps] = useState<Pair[]>(base.props.map((p) => ({ a: p.ref, b: p.state })));
  const [env, setEnv] = useState<Pair[]>(base.environment.map((e) => ({ a: e.item, b: e.state })));
  const [allowed, setAllowed] = useState(base.allowed_changes.join("\n"));
  const [forbidden, setForbidden] = useState(base.forbidden_changes.join("\n"));
  const [endChars, setEndChars] = useState<CharDraft[]>((base.end?.characters ?? []).map(draftOf));
  const [endProps, setEndProps] = useState<Pair[]>((base.end?.props ?? []).map((p) => ({ a: p.ref, b: p.state })));
  const [endEnv, setEndEnv] = useState<Pair[]>((base.end?.environment ?? []).map((e) => ({ a: e.item, b: e.state })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const build = (): ShotState => {
    const characters: CharacterState[] = chars
      .filter((c) => c.ref.trim())
      .map((c) => ({
        ref: refOf(c.ref),
        look: c.look.trim() || "default",
        accessories: toLines(c.accessories),
        injuries: toLines(c.injuries),
        hands: { left: c.left.trim() || "vacía", right: c.right.trim() || "vacía" },
        position: c.position.trim(),
        emotion: c.emotion.trim() || null,
      }));
    // En el final solo va lo que cambia: un campo vacío = sigue igual.
    const endCharacters: NonNullable<ShotStateEnd["characters"]> = endChars
      .filter((c) => c.ref.trim())
      .map((c) => {
        const out: NonNullable<ShotStateEnd["characters"]>[number] = { ref: refOf(c.ref) };
        if (c.look.trim()) out.look = c.look.trim();
        if (c.accessories.trim()) out.accessories = toLines(c.accessories);
        if (c.injuries.trim()) out.injuries = toLines(c.injuries);
        if (c.left.trim() || c.right.trim()) {
          const prev = characters.find((x) => x.ref === out.ref)?.hands;
          out.hands = { left: c.left.trim() || prev?.left || "vacía", right: c.right.trim() || prev?.right || "vacía" };
        }
        if (c.position.trim()) out.position = c.position.trim();
        if (c.emotion.trim()) out.emotion = c.emotion.trim();
        return out;
      })
      .filter((c) => Object.keys(c).length > 1);
    const endPropsClean = pairsClean(endProps).map((r) => ({ ref: refOf(r.a), state: r.b }));
    const endEnvClean = pairsClean(endEnv).map((r) => ({ item: r.a, state: r.b }));
    const hasEnd = endCharacters.length + endPropsClean.length + endEnvClean.length > 0;
    return {
      characters,
      props: pairsClean(props).map((r) => ({ ref: refOf(r.a), state: r.b })),
      environment: pairsClean(env).map((r) => ({ item: r.a, state: r.b })),
      allowed_changes: toLines(allowed),
      forbidden_changes: toLines(forbidden),
      end: hasEnd
        ? {
            ...(endCharacters.length ? { characters: endCharacters } : {}),
            ...(endPropsClean.length ? { props: endPropsClean } : {}),
            ...(endEnvClean.length ? { environment: endEnvClean } : {}),
          }
        : null,
    };
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const out = await direct("update_shot", { shot_id: shot.id, state: build() });
    setBusy(false);
    if (out.status === "ok") onClose();
    else setError(out.message);
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width={640}
      title="Estado del clip"
      subtitle={title}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" className="h-9" onClick={onClose}>
            Cancelar
          </Button>
          <Button className="h-9" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Guardar estado
          </Button>
        </div>
      }
    >
      <datalist id={charsListId}>
        {graph.characters.filter((c) => c.alias).map((c) => (
          <option key={c.id} value={`@${c.alias}`}>
            {c.name}
          </option>
        ))}
      </datalist>
      <datalist id={propsListId}>
        {graph.props.filter((p) => p.alias).map((p) => (
          <option key={p.id} value={`@${p.alias}`}>
            {p.name}
          </option>
        ))}
      </datalist>
      <datalist id={looksListId}>
        {looks.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>

      <div className="space-y-7">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Cómo está todo al empezar el clip. El final de un clip es el principio del siguiente de su escena: si no cuadran, el storyboard lo marca en naranja.
        </p>

        <section className="space-y-3">
          <div className="text-sm font-semibold">Personajes al empezar</div>
          {chars.map((c, i) => (
            <CharacterFields
              key={i}
              value={c}
              onChange={(v) => setChars(chars.map((x, j) => (j === i ? v : x)))}
              onRemove={() => setChars(chars.filter((_, j) => j !== i))}
              charsList={charsListId}
              looksList={looksListId}
            />
          ))}
          <Button variant="outline" size="sm" onClick={() => setChars([...chars, { ...EMPTY_CHAR, left: "vacía", right: "vacía", look: "default" }])}>
            <Plus /> Añadir personaje
          </Button>
        </section>

        <section className="space-y-4 border-t border-border pt-6">
          <PairsField label="Objetos" rows={props} onChange={setProps} placeholderA="@objeto" placeholderB="Dónde y cómo está" addLabel="Añadir objeto" listA={propsListId} hint="Fuera de las manos (lo que lleva cada uno va en sus manos)." />
          <PairsField label="Entorno" rows={env} onChange={setEnv} placeholderA="Elemento" placeholderB="Cómo está" addLabel="Añadir elemento" hint="Solo lo que difiere del decorado de la escena." />
        </section>

        <section className="space-y-4 border-t border-border pt-6">
          <LinesField label="Lo que pasa (permitido)" value={allowed} onChange={setAllowed} rows={3} placeholder={"Elian se pone de pie\nmira hacia la ventana"} hint="Una frase por línea: es lo único que puede cambiar en el clip." />
          <LinesField label="Lo que no puede cambiar (prohibido)" value={forbidden} onChange={setForbidden} rows={3} placeholder={"quitarse las gafas\ncambiar el guante de mano"} hint="Además de los de siempre: vestuario, accesorios, heridas, muebles y luz." />
        </section>

        <section className="space-y-3 border-t border-border pt-6">
          <div>
            <div className="text-sm font-semibold">Cómo acaba</div>
            <p className="mt-1 text-xs text-muted-foreground">Solo lo que cambia respecto al principio; un campo vacío quiere decir que sigue igual.</p>
          </div>
          {endChars.map((c, i) => (
            <CharacterFields
              key={i}
              end
              value={c}
              onChange={(v) => setEndChars(endChars.map((x, j) => (j === i ? v : x)))}
              onRemove={() => setEndChars(endChars.filter((_, j) => j !== i))}
              charsList={charsListId}
              looksList={looksListId}
            />
          ))}
          <Button variant="outline" size="sm" onClick={() => setEndChars([...endChars, { ...EMPTY_CHAR, ref: chars[endChars.length]?.ref ?? "" }])}>
            <Plus /> Cambio de un personaje
          </Button>
          <PairsField label="Objetos al acabar" rows={endProps} onChange={setEndProps} placeholderA="@objeto" placeholderB="Cómo queda" addLabel="Añadir objeto" listA={propsListId} />
          <PairsField label="Entorno al acabar" rows={endEnv} onChange={setEndEnv} placeholderA="Elemento" placeholderB="Cómo queda" addLabel="Añadir elemento" />
        </section>

        {error && <p className="whitespace-pre-line rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-foreground">{error}</p>}
      </div>
    </Drawer>
  );
}

function CharacterFields({
  value,
  onChange,
  onRemove,
  charsList,
  looksList,
  end,
}: {
  value: CharDraft;
  onChange: (v: CharDraft) => void;
  onRemove: () => void;
  charsList: string;
  looksList: string;
  end?: boolean;
}) {
  const set = (patch: Partial<CharDraft>) => onChange({ ...value, ...patch });
  const same = end ? "Sigue igual" : undefined;
  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface-2/50 p-4">
      <div className="flex items-end gap-2">
        <TextField label="Personaje" value={value.ref} onChange={(v) => set({ ref: v })} placeholder="@alias" list={charsList} className="flex-1" />
        <TextField label="Vestuario" value={value.look} onChange={(v) => set({ look: v })} placeholder={same ?? "default"} list={looksList} className="flex-1" />
        <IconButton label="Quitar personaje" tone="danger" onClick={onRemove} className="mb-0.5">
          <Trash2 />
        </IconButton>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <LinesField label="Accesorios" value={value.accessories} onChange={(v) => set({ accessories: v })} placeholder={same ?? "p. ej. gafas negras, puestas"} hint={end ? undefined : "Uno por línea."} />
        <LinesField label="Heridas y marcas" value={value.injuries} onChange={(v) => set({ injuries: v })} placeholder={same ?? "p. ej. corte en la mejilla"} hint={end ? undefined : "Una por línea."} />
        <TextField label="Mano izquierda" value={value.left} onChange={(v) => set({ left: v })} placeholder={same ?? "vacía"} />
        <TextField label="Mano derecha" value={value.right} onChange={(v) => set({ right: v })} placeholder={same ?? "vacía"} />
        <TextField label="Posición" value={value.position} onChange={(v) => set({ position: v })} placeholder={same ?? "p. ej. sentado, a la izquierda"} />
        <TextField label="Emoción" value={value.emotion} onChange={(v) => set({ emotion: v })} placeholder={same ?? "p. ej. preocupado"} />
      </div>
    </div>
  );
}

