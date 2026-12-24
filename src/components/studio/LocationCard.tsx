"use client";
import { MapPin } from "lucide-react";
import { useStudio } from "@/lib/store";
import type { SeriesLocation } from "@/lib/types";
import { elementAnyBusy, elementSlotState } from "./elements/elementJobs";
import { ElementCard, ImageChip } from "./world/ElementCard";

export const LOCATION_KIND_LABEL: Record<"interior" | "exterior", string> = { interior: "Interior", exterior: "Exterior" };

/** Tarjeta visual de una localización (16:9) en «Mundo»; al pulsarla se abre `LocationDetail`. */
export function LocationCard({ l, onOpen }: { l: SeriesLocation; onOpen: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const image = l.image_url ?? l.sheet_url ?? l.ref_image_urls?.[0] ?? null;
  const busy = elementAnyBusy(jobs, "location", l.id);
  const failed = !image && elementSlotState(jobs, "location", l.id, "image_url").failed;
  return (
    <ElementCard
      name={l.name}
      line={l.description}
      image={image}
      ratio="16/9"
      icon={<MapPin />}
      badges={l.kind ? <ImageChip>{LOCATION_KIND_LABEL[l.kind]}</ImageChip> : undefined}
      busy={busy}
      failed={failed}
      onOpen={onOpen}
    />
  );
}
