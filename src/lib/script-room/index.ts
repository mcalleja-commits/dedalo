/**
 * Sala de guion: validación, normalización, renderizado y revisión de guiones estructurados.
 * Ver docs/estudio-cinematografico.md, departamentos 2-3.
 */
export { validateScript, scriptHash, renderScript, type ValidationResult, type ValidationWarning, type ValidationError } from "./validator";
export { reviewEpisodeScript } from "./editor";
