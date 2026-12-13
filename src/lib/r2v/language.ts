/**
 * Traduce el idioma de la serie (`Series.language`, p. ej. "es-ES") a una frase en inglés que se
 * añade al prompt compilado (los proveedores de R2V esperan instrucciones en inglés, ver
 * `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` §4: "Natural dialogue in Spanish
 * from Spain."). La usa `compiler.ts` para la frase de idioma del diálogo.
 */

/** Fallback cuando no hay idioma: el que trae por defecto el manifest de la skill (`skills/micro-series/manifest.json` → `defaults.language`). */
export const MANIFEST_DEFAULT_LANGUAGE_CODE = "es-ES";

/** Mapa de códigos de idioma conocidos a su frase en inglés para el prompt del modelo. */
const KNOWN_LANGUAGE_PHRASES: Record<string, string> = {
  "es-es": "Spanish from Spain",
  "es-mx": "Mexican Spanish",
  "es-419": "Latin American Spanish",
  "en-us": "American English",
  "en-gb": "British English",
  "pt-br": "Brazilian Portuguese",
  "pt-pt": "European Portuguese",
  "fr-fr": "French",
  "it-it": "Italian",
  "de-de": "German",
};

/**
 * Frase en inglés para el idioma del diálogo, a partir del código de la serie. Sin código, se usa
 * `MANIFEST_DEFAULT_LANGUAGE_CODE` (NO una suposición silenciosa de "Spanish": es el valor por
 * defecto que ya trae el manifest de la skill al crear la serie). Códigos desconocidos: se intenta
 * `Intl.DisplayNames` para obtener el nombre del idioma en inglés; si no está disponible, se
 * devuelve el código tal cual.
 */
export function languagePhraseForCode(code: string | null | undefined): string {
  const effective = (code ?? MANIFEST_DEFAULT_LANGUAGE_CODE).trim();
  const known = KNOWN_LANGUAGE_PHRASES[effective.toLowerCase()];
  if (known) return known;

  const [lang, region] = effective.split("-");
  try {
    const langNames = new Intl.DisplayNames(["en"], { type: "language" });
    const langName = lang ? langNames.of(lang.toLowerCase()) : null;
    if (langName && region) {
      const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
      const regionName = regionNames.of(region.toUpperCase());
      if (regionName) return `${langName} (${regionName})`;
    }
    if (langName) return langName;
  } catch {
    // Intl.DisplayNames no disponible o código irreconocible: cae al código tal cual.
  }
  return effective;
}
