/**
 * GET /api/providers/buzzy/auth
 * Arranca el flujo OAuth: discovery + DCR + PKCE → redirige al navegador a Buzzy.
 */

import { redirect } from "next/navigation";
import { auth } from "@modelcontextprotocol/sdk/client/auth";
import { BuzzyOAuthProvider } from "@/lib/providers/buzzy-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUZZY_MCP_URL = process.env.BUZZY_MCP_URL ?? "https://mcp.buzzy.now/mcp";

export async function GET() {
  const provider = new BuzzyOAuthProvider();

  try {
    // Arranca el flujo (discovery + DCR + PKCE)
    const result = await auth(provider, {
      serverUrl: BUZZY_MCP_URL,
    });

    if (result === "REDIRECT") {
      // El proveedor ha guardado la URL de autorización
      const authUrl = provider.getAuthorizationUrl();
      if (!authUrl) {
        return Response.json({ error: "No se generó la URL de autorización" }, { status: 500 });
      }
      // Redirige al navegador a Buzzy
      redirect(authUrl.toString());
    }

    return Response.json({ error: "Resultado inesperado del flujo OAuth" }, { status: 500 });
  } catch (err) {
    console.error("BuzzyOAuth /auth error:", err);
    return Response.json({ error: (err as Error).message }, { status: 500 });
  }
}
