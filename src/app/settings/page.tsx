import { BuzzyPanel } from "@/components/providers/buzzy-panel";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Clapperboard } from "lucide-react";

export default function SettingsPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col px-6 py-8">
      <header className="mb-8 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/studio">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="size-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Clapperboard className="text-primary" />
              <h1 className="text-2xl font-bold">Ajustes</h1>
            </div>
            <p className="text-sm text-muted-foreground">Configuración de integraciones y proveedores</p>
          </div>
        </div>
      </header>

      <section>
        <h2 className="mb-4 text-lg font-semibold">Proveedores de IA</h2>
        <div className="space-y-4">
          <BuzzyPanel />
        </div>
      </section>
    </main>
  );
}
