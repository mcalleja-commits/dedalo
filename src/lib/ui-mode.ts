"use client";
/**
 * Modo de la interfaz: «Sencillo» (por defecto, para el usuario final) o «Avanzado» (todo el detalle
 * técnico: prompts, códigos, alias, modelos, pistas de mezcla, avisos técnicos, costes por plano…).
 * Se guarda en localStorage. Ver docs/ui/design-system.md → «Sencillo y Avanzado».
 */
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type UiMode = "simple" | "advanced";

interface UiModeState {
  mode: UiMode;
  setMode: (m: UiMode) => void;
  toggle: () => void;
}

export const useUiMode = create<UiModeState>()(
  persist(
    (set, get) => ({
      mode: "simple",
      setMode: (mode) => set({ mode }),
      toggle: () => set({ mode: get().mode === "simple" ? "advanced" : "simple" }),
    }),
    // Sin hidratar en la carga del módulo: el servidor y el primer render del cliente pintan
    // siempre «simple»; el modo guardado se aplica después de montar (evita errores de hidratación).
    { name: "dedalo-ui-mode", skipHydration: true },
  ),
);

let rehydrated = false;
/** Aplica el modo guardado en localStorage una sola vez, después del primer montaje. */
export function useUiModeHydration(): void {
  useEffect(() => {
    if (rehydrated) return;
    rehydrated = true;
    void useUiMode.persist.rehydrate();
  }, []);
}

/** true en modo Avanzado. */
export function useAdvanced(): boolean {
  useUiModeHydration();
  return useUiMode((s) => s.mode === "advanced");
}
