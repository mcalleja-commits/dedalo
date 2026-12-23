// Reintento automático de fallos pasajeros del proveedor (pexit=1 de Wiro, no se cobran): ver src/lib/jobs/poll.ts.
import { register } from "node:module";
import assert from "node:assert/strict";
register("./_alias-loader.mjs", import.meta.url);

const { isRetryableProviderError, MAX_PROVIDER_ATTEMPTS, RETRY_DELAY_MS } = await import("@/lib/jobs/poll");

assert.ok(isRetryableProviderError('{"model-execution-failed":"Task failed with pexit=1"}'), "pexit=1 se reintenta");
assert.ok(isRetryableProviderError("Vulcano no pudo: Task failed with pexit = 1"), "con espacios");
assert.ok(!isRetryableProviderError("Task failed with pexit=10"), "pexit=10 no");
assert.ok(!isRetryableProviderError("content policy violation"), "un rechazo de contenido no se reintenta");
assert.ok(!isRetryableProviderError(null));
assert.equal(MAX_PROVIDER_ATTEMPTS, 3, "1 intento + 2 reintentos");
assert.ok(RETRY_DELAY_MS >= 30_000, "con pausa entre intentos");
console.log("provider-retry: OK");
