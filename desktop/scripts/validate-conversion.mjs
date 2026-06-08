// Phase 4 validation: DOC/DOCX → PDF conversion via the backend's real
// convert.ts (libreoffice-convert → soffice). Uses the system `soffice` on the
// dev box; in the packaged app the supervisor puts the bundled LibreOffice on
// the backend child's PATH (see startStack libreOfficeDir).
//
//   node desktop/scripts/validate-conversion.mjs
// Requires: backend built; `soffice` on PATH.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
// Resolve `docx` + the compiled convert.js from the backend's own deps.
const requireBackend = createRequire(path.join(ROOT, "backend", "package.json"));

const log = (...a) => console.log("[conversion-test]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const { Document, Packer, Paragraph, TextRun } = requireBackend("docx");
  const convert = requireBackend(path.join(ROOT, "backend", "dist", "lib", "convert.js"));

  const doc = new Document({
    sections: [{ children: [new Paragraph({ children: [new TextRun("Hello Mike — DOCX to PDF conversion test")] })] }],
  });
  const docxBuf = await Packer.toBuffer(doc);
  assert(docxBuf.length > 0 && docxBuf[0] === 0x50 && docxBuf[1] === 0x4b, "generated a valid .docx (PK zip header)");

  log("converting via LibreOffice (cold start can take ~10s)…");
  const pdf = await convert.docxToPdf(Buffer.from(docxBuf));
  assert(Buffer.isBuffer(pdf) || pdf instanceof Uint8Array, "docxToPdf returned a buffer");
  assert(Buffer.from(pdf.subarray(0, 5)).toString("latin1") === "%PDF-", "output is a real PDF (%PDF- magic)");
  assert(pdf.length > docxBuf.length / 4, `PDF has plausible size (${pdf.length} bytes)`);

  log("");
  log("RESULT: PASS — DOCX→PDF conversion works through the backend's convert.ts");
}

main().then(() => process.exit(0)).catch((e) => { console.error("[conversion-test] FAILED:", e.message); process.exit(1); });
