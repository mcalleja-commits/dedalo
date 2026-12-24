"use client";
import { useCallback } from "react";
import { useStudio } from "@/lib/store";
import { nextEpisodeNumber, sortSeasons } from "@/lib/seasons";

/** Abrir la página de un episodio y crear uno nuevo (Avanzado), compartido por la rejilla y el mapa. */
export function useEpisodeActions() {
  const graph = useStudio((s) => s.graph);
  const selectNode = useStudio((s) => s.selectNode);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const mutate = useStudio((s) => s.mutate);

  const openEpisode = useCallback(
    (id: string) => {
      selectNode(id);
      setNodeModal(true);
    },
    [selectNode, setNodeModal],
  );

  /**
   * Crea un episodio vacío. En una serie lineal va a la temporada indicada (o a la última) con el
   * siguiente número; en un film interactivo, suelto (el Director lo conecta con sus decisiones).
   */
  const addEpisode = useCallback(
    async (seasonId?: string | null) => {
      if (!graph) return;
      const linear = graph.series.format === "linear";
      const season = linear
        ? seasonId
          ? graph.seasons.find((s) => s.id === seasonId)
          : sortSeasons(graph.seasons.filter((s) => s.kind === "season")).at(-1)
        : undefined;
      const seasonData = season ? { season_id: season.id, episode_number: nextEpisodeNumber(season.id, graph.nodes) } : {};
      const codes = new Set(graph.nodes.map((n) => n.code));
      let i = graph.nodes.length + 1;
      while (codes.has(`${linear ? "E" : "N"}${i}`)) i++;
      const row = (await mutate("node", "create", {
        data: { code: `${linear ? "E" : "N"}${i}`, title: "Nuevo episodio", pos_x: 0, pos_y: 0, ...seasonData },
      })) as { id: string } | null;
      if (row?.id) openEpisode(row.id);
    },
    [graph, mutate, openEpisode],
  );

  return { openEpisode, addEpisode };
}
