// Renderiza quadros soltos de uma composição para conferência visual.
// Uso: node scripts/stills.mjs Full out/stills 2.5 9.5 13.5 ...  (tempos em segundos)
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import path from "node:path";
import fs from "node:fs";

const [comp = "Full", outDir = "out/stills", ...times] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const browserExecutable = process.env.REMOTION_BROWSER ?? null;
const composition = await selectComposition({ serveUrl, id: comp, browserExecutable });
for (const s of times) {
  const frame = Math.round(Number(s) * 30);
  const output = path.join(outDir, `${comp}_${s}.jpg`);
  await renderStill({ serveUrl, composition, frame, output, imageFormat: "jpeg", jpegQuality: 80, browserExecutable, scale: 0.5 });
  console.log(output);
}
