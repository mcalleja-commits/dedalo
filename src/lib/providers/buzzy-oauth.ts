/**
 * OAuthClientProvider para Buzzy: implementa la interfaz del SDK MCP, respaldado por el Repo.
 * Gestiona DCR, PKCE, tokens y refresh automático.
 */

import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth";
import type { OAuthClientMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth";
import { getRepo } from "@/lib/repo";

const BUZZY_MCP_URL = process.env.BUZZY_MCP_URL ?? "https://mcp.buzzy.now/mcp";

/** URL base de la aplicación (para redirect_uri). */
function getBaseUrl(): string {
  return process.env.DEDALO_BASE_URL ?? (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");
}

export class BuzzyOAuthProvider implements OAuthClientProvider {
  private authorizationUrl?: URL;

  get redirectUrl(): string {
    return `${getBaseUrl()}/api/providers/buzzy/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Dedalo Studio",
      client_uri: getBaseUrl(),
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none", // cliente público
      scope: "mcp openid email",
    };
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const repo = getRepo();
    const auth = await repo.getProviderAuth("buzzy");
    if (!auth?.client_information) return undefined;
    return auth.client_information as OAuthClientInformationMixed;
  }

  async saveClientInformation(clientInformation: OAuthClientInformationMixed): Promise<void> {
    const repo = getRepo();
    await repo.saveProviderAuth("buzzy", { client_information: clientInformation as unknown as Record<string, unknown> });
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    const repo = getRepo();
    const auth = await repo.getProviderAuth("buzzy");
    if (!auth?.tokens) return undefined;
    return auth.tokens as OAuthTokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    const repo = getRepo();
    // Extrae account del token (si tiene email o sub)
    let account: string | undefined;
    try {
      if (tokens.access_token) {
        const payload = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64").toString());
        account = payload.email ?? payload.sub;
      }
    } catch {
      // sin account
    }
    await repo.saveProviderAuth("buzzy", { tokens: tokens as unknown as Record<string, unknown>, account, code_verifier: null });
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    const repo = getRepo();
    await repo.saveProviderAuth("buzzy", { code_verifier: codeVerifier });
  }

  async codeVerifier(): Promise<string> {
    const repo = getRepo();
    const auth = await repo.getProviderAuth("buzzy");
    if (!auth?.code_verifier) {
      throw new Error("BuzzyOAuth: code_verifier no encontrado. Reinicia el flujo.");
    }
    return auth.code_verifier;
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    // Guarda la URL para que la ruta /auth la lea y redirija
    this.authorizationUrl = authorizationUrl;
  }

  getAuthorizationUrl(): URL | undefined {
    return this.authorizationUrl;
  }
}
