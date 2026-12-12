import Link from "next/link";
import { Button } from "@/components/ui/button";
import { GitBranch, Sparkles, Users, Wand2, Clapperboard as Film } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";

export default function Home() {
  return (
    <main className="relative mx-auto flex min-h-screen max-w-6xl flex-col px-6">
      {/* Nav */}
      <header className="flex items-center justify-between py-6">
        <div className="flex items-center gap-2">
          <LogoMark className="size-6 text-[#a78bfa]" />
          <span className="text-lg font-semibold tracking-[0.2em]">DEDALO</span>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/settings">
            <Button variant="ghost" size="sm">Ajustes</Button>
          </Link>
          <Link href="/studio">
            <Button variant="outline" size="sm">Mis creaciones</Button>
          </Link>
        </div>
      </header>

      {/* Hero */}
      <section className="flex flex-1 flex-col items-center justify-center py-16 text-center">
        <LogoMark className="mb-8 size-20 text-[#a78bfa]" />
        <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-card/60 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur">
          <Sparkles className="size-3.5 text-primary" />
          Plataforma de Dirección IA · vídeo, ilustración y voz
        </span>
        <h1 className="max-w-3xl text-balance text-5xl font-bold leading-[1.05] sm:text-7xl">
          Dirige cualquier contenido con un <span className="text-gradient-gold">director de IA</span>
        </h1>
        <p className="mt-6 max-w-2xl text-balance text-lg text-muted-foreground">
          Describe lo que imaginas y nuestro director de IA lo produce de principio a fin: escribe el guion,
          crea los personajes, ramifica la trama y genera el vídeo, la ilustración o la voz. Tú solo diriges.
        </p>
        <p className="mt-4 max-w-2xl text-balance text-sm text-muted-foreground/80">
          Crea microdramas verticales interactivos, cuentos ilustrados, audiolibros, anuncios de marketing,
          influencers virtuales y mucho más. Un mismo director, todos los formatos.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link href="/studio/serie/new">
            <Button size="lg" className="gap-2"><Wand2 className="size-4" /> Empezar a crear</Button>
          </Link>
          <a href="#como-funciona">
            <Button size="lg" variant="ghost">Cómo funciona</Button>
          </a>
        </div>
      </section>

      {/* Features */}
      <section id="como-funciona" className="grid gap-4 pb-20 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { icon: Wand2, title: "Habla, no programes", body: "Un director de IA convierte tu prompt en serie, guion y planos. Edítalo todo conversando." },
          { icon: GitBranch, title: "Ramifica la historia", body: "Grafo convergente con variables invisibles: múltiples finales sin que explote el coste." },
          { icon: Users, title: "Personajes consistentes", body: "La misma cara en cada plano, anclada desde una ficha base. Hiperrealismo cinematográfico." },
          { icon: Film, title: "Vídeo, ilustración y voz", body: "Motores intercambiables (Grok, Veo, Wan, ElevenLabs…) para producir vídeo vertical, imágenes o audiolibros." },
        ].map((f) => (
          <div key={f.title} className="rounded-xl border border-border bg-card/50 p-5 backdrop-blur transition-colors hover:border-primary/40">
            <f.icon className="mb-3 size-6 text-primary" />
            <h3 className="font-semibold">{f.title}</h3>
            <p className="mt-1.5 text-sm text-muted-foreground">{f.body}</p>
          </div>
        ))}
      </section>

      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        Dedalo · prototipo interno · {new Date().getFullYear()}
      </footer>
    </main>
  );
}
