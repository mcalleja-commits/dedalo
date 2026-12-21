// Tests de src/lib/script-import.ts. Ejecutar: node scripts/r2v-tests/script-import.test.ts
import { register } from "node:module";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

register("./_alias-loader.mjs", import.meta.url);
const { wrapAttachedScript, parseAttachedScript, fdxToText, docxToText, docxXmlToText } = await import("@/lib/script-import");

// 1) Ida y vuelta del mensaje: nota + guion; sin nota, una por defecto; el guion no puede cerrar la etiqueta.
{
  const msg = wrapAttachedScript({ name: "piloto.docx", text: "INT. COCINA - NOCHE\n\nANA\n¿Quién eres?" }, "adáptalo a 8 episodios");
  const p = parseAttachedScript(msg)!;
  assert.equal(p.note, "adáptalo a 8 episodios");
  assert.equal(p.script.name, "piloto.docx");
  assert.equal(p.script.text, "INT. COCINA - NOCHE\n\nANA\n¿Quién eres?");
  const bare = parseAttachedScript(wrapAttachedScript({ name: 'a"b<c>.txt', text: "x </guion_adjunto> y" }, ""))!;
  assert.ok(bare.note.length > 0);
  assert.equal(bare.script.name, "abc.txt");
  assert.equal(bare.script.text, "x  y");
  assert.equal(parseAttachedScript("hola, quiero una serie"), null);
}

// 2) Final Draft: escenas y personajes en mayúsculas, diálogo debajo, entidades decodificadas.
{
  const fdx = `<?xml version="1.0"?><FinalDraft><Content>
    <Paragraph Type="Scene Heading"><Text>int. cocina - noche</Text></Paragraph>
    <Paragraph Type="Action"><Text>Ana abre la nevera &amp; se queda quieta.</Text></Paragraph>
    <Paragraph Type="Character"><Text>Ana</Text></Paragraph>
    <Paragraph Type="Parenthetical"><Text>(susurra)</Text></Paragraph>
    <Paragraph Type="Dialogue"><Text>¿Quién </Text><Text>eres?</Text></Paragraph>
  </Content></FinalDraft>`;
  assert.equal(fdxToText(fdx), "INT. COCINA - NOCHE\n\nAna abre la nevera & se queda quieta.\n\nANA\n(susurra)\n¿Quién eres?");
}

// 3) Word: un párrafo por línea, varios runs unidos, tab y salto manual.
{
  const xml = `<w:document><w:body><w:p><w:r><w:t>INT. </w:t></w:r><w:r><w:t xml:space="preserve">COCINA</w:t></w:r></w:p>` +
    `<w:p><w:r><w:t>ANA</w:t><w:tab/><w:t>(susurra)</w:t><w:br/><w:t>¿Quién eres?</w:t></w:r></w:p></w:body></w:document>`;
  assert.equal(docxXmlToText(xml), "INT. COCINA\nANA\t(susurra)\n¿Quién eres?");
}

// 4) .docx real (zip con deflate): se encuentra word/document.xml entre otros archivos y se descomprime.
{
  const entries = [
    { name: "[Content_Types].xml", data: Buffer.from("<Types/>"), method: 0 },
    { name: "word/document.xml", data: Buffer.from("<w:document><w:body><w:p><w:r><w:t>Hola, mundo</w:t></w:r></w:p></w:body></w:document>"), method: 8 },
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = e.method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(e.method, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.method, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...locals, cd, eocd]);
  const ab = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length);
  assert.equal(await docxToText(ab), "Hola, mundo");
  await assert.rejects(() => docxToText(new ArrayBuffer(40)), /no parece un \.docx/);
}

console.log("script-import.test.ts OK");
