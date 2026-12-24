"use client";
import { Package } from "lucide-react";
import { useStudio } from "@/lib/store";
import type { Prop } from "@/lib/types";
import { elementAnyBusy, elementSlotState } from "./elements/elementJobs";
import { ElementCard } from "./world/ElementCard";

/** Tarjeta visual de un objeto (1:1) en «Mundo»; al pulsarla se abre `PropDetail`. */
export function PropCard({ p, onOpen }: { p: Prop; onOpen: () => void }) {
  const jobs = useStudio((s) => s.jobs);
  const image = p.image_url ?? p.sheet_url ?? null;
  const busy = elementAnyBusy(jobs, "prop", p.id);
  const failed = !image && elementSlotState(jobs, "prop", p.id, "image_url").failed;
  return (
    <ElementCard
      name={p.name}
      line={p.plot_role ?? p.description}
      image={image}
      ratio="1/1"
      icon={<Package />}
      busy={busy}
      failed={failed}
      onOpen={onOpen}
    />
  );
}
