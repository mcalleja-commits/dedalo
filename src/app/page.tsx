import Link from "next/link";
import { ArrowRight, Clapperboard, Film, GitBranch, MessageSquareText, Mic, Sparkles, Users, Wand2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { LogoMark, Wordmark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

const NEW_CREATION_HREF = "/studio/serie/new";

const STEPS = [
  { icon: MessageSquareText, title: "Cuéntale tu idea", body: "Escribe de qué va tu historia o pega un guion, aunque esté a medias." },
  { icon: Wand2, title: "El Director la desarrolla", body: "Escribe los episodios, crea a los personajes y te propone el estilo visual." },
  { icon: Clapperboard, title: "Tú decides y se rueda", body: "Apruebas cada paso; el Director genera los clips y monta cada episodio." },
];

const FEATURES = [
  { icon: Film, title: "Formato vertical", body: "Episodios cortos en 9:16, listos para verse en el móvil." },
  { icon: GitBranch, title: "Serie o film interactivo", body: "Una serie con temporadas, o una historia en la que el espectador elige el camino." },
  { icon: Users, title: "Personajes que no cambian", body: "La misma cara, la misma ropa y la misma voz en todos los clips." },
  { icon: Mic, title: "Voces, música y montaje", body: "Diálogos, narración, sonido y música, montados en cada episodio." },
];

/** Composición decorativa: una conversación con el Director y tres clips verticales. */
function HeroVisual() {
  const frames = [
    "from-primary/40 via-primary/10 to-surface-2",
    "from-info/40 via-info/10 to-surface-2",
    "from-danger/30 via-danger/10 to-surface-2",
  ];
  return (
    <div aria-hidden="true" className="relative mx-auto mt-16 w-full max-w-3xl">
      <div className="grid grid-cols-[1.1fr_1fr] items-center gap-6 rounded-2xl border border-border bg-card/60 p-6 shadow-2xl shadow-black/40 backdrop-blur">
        <div className="space-y-3 text-left">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Clapperboard className="size-3.5" />
            </span>
            Director
          </div>
          <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
            Una piloto de 1944 aparece en Madrid en 2026…
          </div>
          <div className="max-w-[92%] text-sm leading-relaxed text-muted-foreground">
            Me encanta. Te propongo 8 episodios de 90 segundos con un giro al final de cada uno. ¿Empezamos por la protagonista?
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">Sí, créala</span>
            <span className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground">Cambiar el tono</span>
          </div>
        </div>
        <div className="flex items-end justify-center gap-3">
          {frames.map((f, i) => (
            <div
              key={f}
              className={cn(
                "relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-border bg-linear-to-b",
                f,
                i === 1 ? "-translate-y-3" : "opacity-90",
              )}
            >
              <LogoMark className="absolute -right-1/4 top-1/4 size-full text-foreground/[0.06]" />
              <div className="absolute inset-x-2 bottom-2 space-y-1">
                <div className="h-1.5 w-3/4 rounded-full bg-foreground/30" />
                <div className="h-1.5 w-1/2 rounded-full bg-foreground/15" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-6">
        <Wordmark className="text-sm" />
        <nav className="flex items-center gap-2">
          <Link href="/studio" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-muted-foreground hover:text-foreground")}>
            Mis creaciones
          </Link>
          <Link href={NEW_CREATION_HREF} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Empezar
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6">
        <section className="flex flex-col items-center pb-20 pt-16 text-center">
          <span className="mb-6 inline-flex h-7 items-center gap-2 rounded-full border border-border bg-card/60 px-3 text-xs text-muted-foreground backdrop-blur">
            <Sparkles className="size-3.5 text-primary" />
            Tu estudio de series verticales
          </span>
          <h1 className="max-w-4xl text-balance text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Crea tu propia serie hablando con un <span className="text-gradient-gold">director de IA</span>
          </h1>
          <p className="mt-6 max-w-2xl text-balance text-lg leading-relaxed text-muted-foreground">
            Cuéntale tu idea. El Director escribe el guion, crea a los personajes, rueda los clips y monta cada episodio.
            Tú solo decides.
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <Link href={NEW_CREATION_HREF} className={buttonVariants({ size: "lg" })}>
              <Wand2 /> Empezar a crear
            </Link>
            <Link href="/studio" className={buttonVariants({ size: "lg", variant: "ghost" })}>
              Ver mis creaciones <ArrowRight />
            </Link>
          </div>
          <HeroVisual />
        </section>

        <section id="como-funciona" className="border-t border-border py-16">
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Cómo funciona</div>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight">De una idea a tu serie, en tres pasos</h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-border bg-card/60 p-5">
                <div className="flex items-center gap-3">
                  <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <s.icon className="size-4" />
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">Paso {i + 1}</span>
                </div>
                <h3 className="mt-4 text-sm font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="grid gap-4 pb-20 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl border border-border bg-card/40 p-5">
              <f.icon className="size-5 text-primary" />
              <h3 className="mt-3 text-sm font-semibold">{f.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-6 text-xs text-muted-foreground">
          <Wordmark className="text-xs" />
          <span>© {new Date().getFullYear()} Dedalo</span>
        </div>
      </footer>
    </div>
  );
}
