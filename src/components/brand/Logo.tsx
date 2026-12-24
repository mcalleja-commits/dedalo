/**
 * Marca de DEDALO: el rombo-laberinto (homenaje a DEDALO, constructor del laberinto).
 * SVG inline → nítido a cualquier tamaño y theme-aware (hereda el color del texto).
 * El lockup completo (icono + wordmark + tagline) es el PNG `public/brand/dedalo-lockup.png`,
 * pensado para el hero/portada.
 */

/** Morado de marca, tomado del lockup. Úsalo donde quieras fijar el color del icono. */
export const BRAND_PURPLE = "#a78bfa";

interface LogoMarkProps {
  className?: string;
}

/** Solo el icono (rombo-laberinto). Por defecto hereda `currentColor`. */
export function LogoMark({ className }: LogoMarkProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinejoin="round"
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M24 3 L45 24 L24 45 L3 24 Z" />
      <path d="M24 11 L37 24 L24 37 L11 24 Z" />
      <path d="M24 19 L29 24 L24 29 L19 24 Z" />
    </svg>
  );
}

interface WordmarkProps {
  className?: string;
  /** Color del icono; por defecto el morado de marca. */
  markClassName?: string;
}

/** Icono + "DEDALO". Para cabeceras compactas (alto de línea 1: se centra bien en barras de 56 px). */
export function Wordmark({ className, markClassName }: WordmarkProps) {
  return (
    <span className={`flex items-center gap-2 leading-none ${className ?? ""}`}>
      <LogoMark className={markClassName ?? "size-5 shrink-0 text-[#a78bfa]"} />
      <span className="font-semibold tracking-[0.2em]">DEDALO</span>
    </span>
  );
}
