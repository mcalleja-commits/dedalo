"use client";
/**
 * Pestaña «Fotogramas» del episodio («fotograma primero», 26-12-2026; antes «Storyboard») (docs/storyboard-visual-y-continuidad.md, «Interfaz: el storyboard»):
 * barra con el interruptor del storyboard visual, el resumen y las generaciones pendientes; después, cada
 * escena con su maestra y su decorado, y la tira de viñetas de sus clips. Llama a las mismas tools que el
 * Director (ver `useStoryboardTool`); si alguna aún no existe, enseña el error del servidor.
 */
import { useCallback, useId, useMemo, useState } from "react";
import { Clapperboard, Sparkles, X } from "lucide-react";
import { useStudio } from "@/lib/store";
import { EmptyState, IconButton } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { Shot, StoryNode } from "@/lib/types";
import { framesAutoApproved, storyboardActive } from "@/lib/storyboard/state";
import type { ToolOutcome } from "@/lib/tools-client";
import { ModalShell } from "../ModalShell";
import { aliasNames } from "../episode/episode-utils";
import { sceneTitle, type SceneActions } from "./SceneBlock";
import { SimpleStoryboard } from "./SimpleStoryboard";
import { SceneSetupDrawer } from "./SceneSetupDrawer";
import { ShotStateDrawer } from "./ShotStateDrawer";
import { NoteDialog } from "./form-parts";
import { imageStatus, needsImage, shotCase, storyboardScenes, type StoryboardScene } from "./storyboard-utils";
import { launchedJobs, useStoryboardTool } from "./useStoryboardTool";

const CONFIRMED = "Aprobado por el usuario desde el storyboard del estudio (botón «Aprobar»).";

type Notice = { scope: string; ok: boolean; text: string };
type NoteTarget = { kind: "master"; scene: StoryboardScene } | { kind: "frame"; shot: Shot };

export function StoryboardView({ node, shots, onAskDirector }: { node: StoryNode; shots: Shot[]; onAskDirector: (text: string) => void }) {
  const graph = useStudio((s) => s.graph)!;
  const setLightbox = useStudio((s) => s.setLightbox);
  const askConfirm = useStudio((s) => s.askConfirm);
  const { paid, direct } = useStoryboardTool();

  const names = useMemo(() => aliasNames(graph), [graph]);
  const ratio = (graph.series.aspect_ratio || "9:16").replace(":", "/");
  const scenes = useMemo(() => storyboardScenes(node, shots), [node, shots]);
  const on = storyboardActive(graph.series.production_settings);
  const auto = framesAutoApproved(graph.series.production_settings);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noteTarget, setNoteTarget] = useState<NoteTarget | null>(null);
  const [editSetup, setEditSetup] = useState<StoryboardScene | null>(null);
  const [editState, setEditState] = useState<Shot | null>(null);
  const [animatic, setAnimatic] = useState<{ title: string; url: string; from: number; to: number } | null>(null);

  // ── Recuentos ──
  const prevOf = useCallback((s: Shot) => shots.filter((o) => o.order_index < s.order_index).pop() ?? null, [shots]);
  const realScenes = scenes.filter((s) => s.id);
  const framed = shots.filter((s) => shotCase(s, prevOf(s)) !== "A");
  const framesApproved = framed.filter((s) => imageStatus(s.keyframe) === "approved").length;
  const pendingMasters = realScenes.filter((s) => needsImage(s.setup?.master)).map((s) => s.id!);
  const pendingFrames = framed.filter((s) => needsImage(s.keyframe)).map((s) => s.order_index);

  /** Ejecuta una acción con su indicador y deja el resultado en el aviso de su escena (o arriba). */
  const act = useCallback(async (key: string, scope: string, fn: () => Promise<ToolOutcome>, okText?: (o: ToolOutcome) => string | null) => {
    setBusy(key);
    setNotice(null);
    try {
      const out = await fn();
      if (out.code === "cancelled") return out;
      if (out.status !== "ok") setNotice({ scope, ok: false, text: out.message || "No se ha podido hacer." });
      else {
        const t = okText ? okText(out) : null;
        if (t) setNotice({ scope, ok: true, text: t });
      }
      return out;
    } finally {
      setBusy(null);
    }
  }, []);

  const jobsText = (o: ToolOutcome) => (launchedJobs(o) ? "Se está generando: la imagen aparecerá aquí en cuanto esté." : o.message || null);
  const sceneScope = (s: StoryboardScene) => `scene:${s.id ?? "none"}`;
  const shotScene = (shot: Shot) => scenes.find((s) => s.shots.some((x) => x.id === shot.id));
  const shotScope = (shot: Shot) => {
    const sc = shotScene(shot);
    return sc ? sceneScope(sc) : "top";
  };

  // ── Imágenes ──
  const genMasters = (ids: string[], key: string, scope: string) =>
    act(key, scope, () => paid("generate_storyboard_masters", { node_code: node.code, scene_ids: ids }), jobsText);
  const genFrames = (orders: number[], key: string, scope: string) =>
    act(key, scope, () => paid("generate_storyboard_frames", { node_code: node.code, shot_orders: orders }), jobsText);

  const openShotImage = (shot: Shot) => {
    const scene = shotScene(shot);
    const list = (scene?.shots ?? [shot]).filter((s) => s.keyframe?.url);
    const items = list.map((s) => ({ src: s.keyframe!.url!, caption: `Clip ${s.order_index + 1} · fotograma del storyboard` }));
    const index = Math.max(0, list.findIndex((s) => s.id === shot.id));
    if (items.length) setLightbox({ src: items[index].src, caption: items[index].caption, items, index });
  };

  const actions: SceneActions = {
    busy,
    canGenerate: on,
    approve: (shot) =>
      void act(`approve:${shot.id}`, shotScope(shot), () =>
        direct("approve_storyboard_images", { node_code: node.code, shot_orders: [shot.order_index], user_confirmation: CONFIRMED }),
      ),
    generate: (shot) => void genFrames([shot.order_index], `generate:${shot.id}`, shotScope(shot)),
    redo: (shot) => setNoteTarget({ kind: "frame", shot }),
    editState: (shot) => setEditState(shot),
    openImage: openShotImage,
    generateMaster: (scene) => scene.id && void genMasters([scene.id], `generate-master:${scene.id}`, sceneScope(scene)),
    approveMaster: (scene) =>
      scene.id &&
      void act(`approve-master:${scene.id}`, sceneScope(scene), () =>
        direct("approve_storyboard_images", { node_code: node.code, masters: [scene.id!], user_confirmation: CONFIRMED }),
      ),
    redoMaster: (scene) => setNoteTarget({ kind: "master", scene }),
    approveScene: async (scene) => {
      if (!scene.id) return;
      const ok = await askConfirm({
        title: "Aprobar la escena",
        message: `Se aprueban la imagen maestra y todos los fotogramas de la ${sceneTitle(scene, false).toLowerCase()}. Una escena aprobada ya se puede rodar aunque las demás sigan en revisión.`,
        confirmLabel: "Aprobar escena",
      });
      if (!ok) return;
      void act(`scene:${scene.id}`, sceneScope(scene), () =>
        direct("approve_storyboard_images", { node_code: node.code, scene_id: scene.id, user_confirmation: CONFIRMED }),
      );
    },
    editSetup: (scene) => setEditSetup(scene),
    openMaster: (scene) => {
      const url = scene.setup?.master?.url;
      const view = scene.setup?.cameras?.find((c) => c.view_url)?.view_url;
      if (url) setLightbox({ src: url, caption: `${sceneTitle(scene, false)} · imagen maestra` });
      else if (view) setLightbox({ src: view, caption: `${sceneTitle(scene, false)} · decorado de la hoja (cámara A)` });
    },
    openAnimatic: (scene, a) => setAnimatic({ title: `${sceneTitle(scene, false)} · animático`, ...a }),
  };

  /** Guarda la nota (redo_storyboard_image) y, si la tool no ha lanzado ya la imagen, la genera (con su coste). */
  const submitNote = async (target: NoteTarget, notes: string): Promise<string | null> => {
    const input =
      target.kind === "master"
        ? { node_code: node.code, scene_id: target.scene.id, notes }
        : { node_code: node.code, scene_id: target.shot.scene_id ?? undefined, shot_order: target.shot.order_index, notes };
    const out = await direct("redo_storyboard_image", input);
    if (out.status !== "ok") return out.message || "No se ha podido guardar la nota.";
    if (!launchedJobs(out)) {
      // Después de cerrar el diálogo: el de coste se abre encima.
      setTimeout(() => {
        if (target.kind === "master") void genMasters([target.scene.id!], `generate-master:${target.scene.id}`, sceneScope(target.scene));
        // prepare_storyboard rehace la viñeta con nota aunque la maestra de su escena no esté aprobada
        // (aprobar la viñeta la aprueba después); generate_storyboard_frames exigiría la maestra aprobada.
        else
          void act(`generate:${target.shot.id}`, shotScope(target.shot), () =>
            paid("prepare_storyboard", { node_code: node.code, ...(target.shot.scene_id ? { scene_ids: [target.shot.scene_id] } : {}) }),
            jobsText,
          );
      }, 0);
    }
    return null;
  };

  // ── Interruptor y comprobación ──
  const toggle = async (next: boolean) => {
    const ok = await askConfirm({
      title: next ? "Rodar a partir de los fotogramas" : "Dejar de rodar a partir de los fotogramas",
      message: next
        ? "Al rodar, cada escena tendrá su decorado y cada clip de corte su fotograma, que será la primera imagen del vídeo; se dibujan solos, en la misma cadena que el vídeo. Los clips que continúan al anterior esperan a su último fotograma; los demás pueden ir a la vez. Los clips ya hechos no cambian."
        : "Los clips volverán a rodarse solo con las fichas y el texto. Los fotogramas se conservan.",
      confirmLabel: next ? "Activar" : "Desactivar",
    });
    if (!ok) return;
    void act("toggle", "top", () => direct("set_production_settings", { visual_storyboard: next ? "on" : "off" }));
  };

  // ── En un paso: maestras y viñetas que falten (prepare_storyboard), y aprobar todas las generadas ──
  const prepare = () => void act("prepare", "top", () => paid("prepare_storyboard", { node_code: node.code }), jobsText);
  const approvable = framed.filter((s) => imageStatus(s.keyframe) === "pending");
  const approveAll = async () => {
    const ok = await askConfirm({
      title: "Aprobar todas las viñetas",
      message: `Se aprueban ${approvable.length === 1 ? "la viñeta que falta" : `las ${approvable.length} viñetas que faltan`} por aprobar. Una escena con todas sus viñetas aprobadas ya se puede rodar.`,
      confirmLabel: "Aprobar todas",
    });
    if (!ok) return;
    void act("approve-all", "top", () =>
      direct("approve_storyboard_images", { node_code: node.code, shot_orders: approvable.map((s) => s.order_index), user_confirmation: CONFIRMED }),
    );
  };

  if (shots.length === 0) {
    return (
      <EmptyState
        icon={<Clapperboard />}
        title="Aún no hay clips que dibujar"
        description="El storyboard sale de los clips del episodio: cada viñeta es un clip, con su fotograma y su estado."
        action={
          <Button className="h-9" onClick={() => onAskDirector("Prepara los clips de este episodio a partir de su guion.")}>
            <Sparkles /> Pídeselo al Director
          </Button>
        }
        className="py-16"
      />
    );
  }

  const dialogs = (
    <>
      {noteTarget && (
        <NoteDialog
          title={
            noteTarget.kind === "master"
              ? `Rehacer la maestra · ${sceneTitle(noteTarget.scene, false)}`
              : `Cambiar la viñeta ${noteTarget.shot.order_index + 1}`
          }
          description="Di qué hay que cambiar: la nota entra en la descripción de la nueva imagen. Después te enseña el coste antes de generarla."
          initial={noteTarget.kind === "master" ? noteTarget.scene.setup?.master?.notes : noteTarget.shot.keyframe?.notes}
          confirmLabel="Guardar y cambiar"
          onSubmit={(notes) => submitNote(noteTarget, notes)}
          onClose={() => setNoteTarget(null)}
        />
      )}

      {editSetup?.id && (
        <SceneSetupDrawer
          node={node}
          sceneId={editSetup.id}
          title={[sceneTitle(editSetup, false), editSetup.heading].filter(Boolean).join(" · ")}
          setup={editSetup.setup}
          defaultLocationId={editSetup.location_id}
          onClose={() => setEditSetup(null)}
        />
      )}

      {editState && <ShotStateDrawer shot={editState} title={`Clip ${editState.order_index + 1}`} onClose={() => setEditState(null)} />}

      {animatic && <AnimaticDialog {...animatic} onClose={() => setAnimatic(null)} />}
    </>
  );

  // Siempre la hoja de viñetas clásica (25-12-2026: el usuario quiere solo viñetas, sin la vista de
  // maestras y decorado; esa vista avanzada se retiró).
  return (
    <>
      <SimpleStoryboard
        auto={auto}
        scenes={scenes}
        shots={shots}
        ratio={ratio}
        names={names}
        on={on}
        busy={busy}
        notice={notice}
        sceneScope={sceneScope}
        onDismissNotice={() => setNotice(null)}
        approvedCount={framesApproved}
        totalCount={framed.length}
        approvable={approvable}
        pending={pendingMasters.length + pendingFrames.length}
        onPrepare={prepare}
        onApproveAll={() => void approveAll()}
        onToggle={(v) => void toggle(v)}
        onApprove={actions.approve}
        onChange={actions.redo}
        onOpenImage={openShotImage}
        nodeId={node.id}
        onApproveMaster={actions.approveMaster}
        onChangeMaster={actions.redoMaster}
        onOpenMaster={actions.openMaster}
      />
      {dialogs}
    </>
  );
}

/** El tramo de la escena dentro del animático del episodio (fragmento de medios `#t=desde,hasta`). */
function AnimaticDialog({ title, url, from, to, onClose }: { title: string; url: string; from: number; to: number; onClose: () => void }) {
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} size="md" labelledBy={titleId}>
      <header className="flex items-center gap-3 px-5 pb-3 pt-4">
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
          {title}
        </h2>
        <IconButton label="Cerrar" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="px-5 pb-5">
        <video src={`${url}#t=${from.toFixed(2)},${to.toFixed(2)}`} controls autoPlay playsInline className="max-h-[70vh] w-full rounded-lg border border-border bg-black" />
        <p className="mt-2 text-xs text-muted-foreground">Borrador sin clips: los fotogramas con su duración y el audio montado, para juzgar el ritmo.</p>
      </div>
    </ModalShell>
  );
}
