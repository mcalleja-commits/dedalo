/**
 * GET /api/providers/buzzy/callback?code=...&state=...
 * Callback OAuth: intercambia el código por tokens y guarda en el repo.
 */

import { redirect } from "next/navigation";
import { auth } from "@modelcontextprotocol/sdk/client/auth";
import { BuzzyOAuthProvider } from "@/lib/providers/buzzy-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUZZY_MCP_URL = process.env.BUZZY_MCP_URL ?? "https://mcp.buzzy.now/mcp";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");

  if (error) {
    console.error("BuzzyOAuth callback error:", error);
    redirect(`/?buzzy_error=${encodeURIComponent(error)}`);
  }

  if (!code) {
    return Response.json({ error: "Falta el parámetro 'code'" }, { status: 400 });
  }

  const provider = new BuzzyOAuthProvider();

  try {
    // Completa el intercambio (code → tokens)
    const result = await auth(provider, {
      serverUrl: BUZZY_MCP_URL,
      authorizationCode: code,
    });

    if (result === "AUTHORIZED") {
      // Éxito: redirige a la página de ajustes con estado ok
      redirect("/?buzzy_connected=true");
    }

    return Response.json({ error: "Resultado inesperado del intercambio OAuth" }, { status: 500 });
  } catch (err) {
    console.error("BuzzyOAuth /callback error:", err);
    redirect(`/?buzzy_error=${encodeURIComponent((err as Error).message)}`);
  }
}
