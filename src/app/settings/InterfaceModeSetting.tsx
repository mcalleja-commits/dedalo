"use client";
import { Card, Segmented } from "@/components/ui/primitives";
import { useUiMode, useUiModeHydration, type UiMode } from "@/lib/ui-mode";

/** Preferencia «Sencillo / Avanzado» (la misma que el interruptor de la cabecera del estudio). */
export function InterfaceModeSetting() {
  useUiModeHydration();
  const mode = useUiMode((s) => s.mode);
  const setMode = useUiMode((s) => s.setMode);
  return (
    <Card className="flex flex-wrap items-center gap-4 p-5">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">Modo de la interfaz</div>
        <p className="mt-1 text-sm text-muted-foreground">
          {mode === "simple"
            ? "Sencillo: ves lo importante (imágenes, vídeos, textos y costes) sin detalles técnicos."
            : "Avanzado: además ves las descripciones para la IA, los modelos y los ajustes técnicos."}
        </p>
      </div>
      <Segmented<UiMode>
        value={mode}
        onChange={setMode}
        items={[
          { id: "simple", label: "Sencillo" },
          { id: "advanced", label: "Avanzado" },
        ]}
      />
    </Card>
  );
}
