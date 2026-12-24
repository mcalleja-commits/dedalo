// Subtítulos largos en tarjetas de 2 renglones (overlays.ts): el overlay solo dibuja 2 y un tercero se perdía.
// Ejecutar: node --no-warnings scripts/r2v-tests/subtitle-cards.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";

register("./_alias-loader.mjs", import.meta.url);
const { subtitleCards } = await import("@/lib/montage/overlays");

{
  const text = "Mi anomalía ha sido transmitida. No he podido impedirlo. Viene mi superior: el Arconte VOSS.";
  const cards = subtitleCards(text, 109.4, 117.35);
  assert.ok(cards.length >= 2, JSON.stringify(cards));
  assert.equal(cards.map((c) => c.text).join(" "), text, "no se pierde ninguna palabra");
  assert.deepEqual(cards.map((c) => c.text), ["Mi anomalía ha sido transmitida. No he podido impedirlo.", "Viene mi superior: el Arconte VOSS."], "corta en final de frase");
  assert.equal(cards[0].from, 109.4);
  assert.equal(cards[cards.length - 1].to, 117.35);
  for (let k = 1; k < cards.length; k++) assert.equal(cards[k].from, cards[k - 1].to, "seguidas, sin huecos");
  for (const c of cards) assert.ok(c.text.length <= 76, c.text);
}
{
  const short = subtitleCards("Eternamente.", 5, 6);
  assert.deepEqual(short, [{ text: "Eternamente.", from: 5, to: 6 }], "un subtítulo corto no se toca");
}
{
  // Una sola frase larguísima, sin puntos: se parte por renglones.
  const long = "palabra ".repeat(30).trim();
  const cards = subtitleCards(long, 0, 10);
  assert.equal(cards.map((c) => c.text).join(" "), long);
  assert.ok(cards.length >= 3);
}
console.log("subtitle-cards.test.ts OK");
