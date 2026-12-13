import { getRepo } from "@/lib/repo";
import { getLlm } from "@/lib/director/llm";
import { completeElement, CompleteElementError, type CompleteBody } from "@/lib/director/elements-complete";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Completar con IA" de las pantallas manuales de personajes/localizaciones/objetos: a partir de una
 * descripción libre (y, si se quiere mejorar una ficha existente, su `element_id`), propone una ficha
 * completa con el mismo LLM del Director (ver `lib/director/elements-complete.ts`). NO la guarda: la
 * UI revisa la propuesta y decide aplicarla (`runTool("create_character"/"update_character", …)`) o
 * descartarla.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: seriesId } = await params;

  let body: CompleteBody;
  try {
    body = (await req.json()) as CompleteBody;
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }

  try {
    const result = await completeElement(getRepo(), getLlm(), seriesId, body);
    return Response.json(result);
  } catch (e) {
    if (e instanceof CompleteElementError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
