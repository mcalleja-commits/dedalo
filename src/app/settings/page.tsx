import { BuzzyPanel } from "@/components/providers/buzzy-panel";
import { AppHeader } from "@/components/studio/Dashboard";
import { InterfaceModeSetting } from "./InterfaceModeSetting";

export const metadata = { title: "Ajustes · Dedalo" };

export default function SettingsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader current="Ajustes" />
      <main className="mx-auto w-full max-w-3xl flex-1 px-8 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">Ajustes</h1>
        <p className="mt-1 text-sm text-muted-foreground">Cómo ves el estudio y con qué servicios se conecta.</p>

        <section className="mt-8">
          <h2 className="mb-3 text-base font-semibold">Interfaz</h2>
          <InterfaceModeSetting />
        </section>

        <section className="mt-8">
          <h2 className="mb-3 text-base font-semibold">Servicios conectados</h2>
          <div className="space-y-4">
            <BuzzyPanel />
          </div>
        </section>
      </main>
    </div>
  );
}
