"use client";
import Link from "next/link";
import { Film, Clock } from "lucide-react";
import type { Series } from "@/lib/types";
import { formatLabel } from "@/lib/seasons";

const STATUS_LABELS = {
  draft: "Borrador",
  writing: "Escribiendo",
  producing: "Produciendo",
  ready: "Lista",
  published: "Publicada",
} as const;

export function ProjectCard({ series }: { series: Series }) {
  return (
    <Link
      href={`/studio/${series.id}`}
      className="group block rounded-xl border border-border bg-card/50 p-5 backdrop-blur transition-all hover:border-primary/40 hover:bg-card"
    >
      {/* Cover */}
      <div className="mb-4 aspect-[9/16] w-full overflow-hidden rounded-lg bg-muted">
        {series.cover_url ? (
          <img src={series.cover_url} alt={series.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Film className="size-12 text-muted-foreground/40" />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="space-y-2">
        <h3 className="font-semibold leading-tight group-hover:text-primary">{series.title}</h3>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Film className="size-3.5" />
          <span>{formatLabel(series.format)}</span>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            <Clock className="size-3.5" />
            <span>{STATUS_LABELS[series.status] ?? series.status}</span>
          </div>
          {series.age_rating && (
            <div className="rounded bg-muted px-1.5 py-0.5 font-medium">
              {series.age_rating}
            </div>
          )}
        </div>
      </div>
    </Link>
  );
}
