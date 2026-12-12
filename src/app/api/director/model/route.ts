/**
 * GET /api/director/model
 * Devuelve el modelo LLM real que usa el Director (según DEDALO_LLM / DEDALO_LLM_MODEL),
 * para que la UI muestre la etiqueta correcta en vez de un texto fijo.
 */
import { getLlmInfo } from "@/lib/director/llm";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(getLlmInfo());
}
