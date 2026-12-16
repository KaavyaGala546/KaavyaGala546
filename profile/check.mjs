// Checks every card: parses as SVG (sharp/librsvg rasterises it), keeps to GitHub's
// image rules (no scripts, no outside files), and every README image exists.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dir = join(here, "cards");
let bad = 0;
const fail = (f, msg) => { bad++; console.error(`FAIL ${f}: ${msg}`); };

for (const f of readdirSync(dir).filter((f) => f.endsWith(".svg")).sort()) {
  const svg = readFileSync(join(dir, f), "utf8");
  if (!svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\"")) fail(f, "no SVG root/xmlns");
  if (/<script|on\w+=|:hover/i.test(svg)) fail(f, "script, event handler or hover");
  if (/(href|src)\s*=\s*"(?!#|data:)/i.test(svg) || /url\((?!#|data:)/i.test(svg)) fail(f, "outside reference");
  if (!/@font-face\{font-family:JBM/.test(svg)) fail(f, "font not embedded");
  if (!/<title id=/.test(svg)) fail(f, "no title");
  try {
    const m = await sharp(Buffer.from(svg)).png().toBuffer({ resolveWithObject: true });
    console.log(`ok   ${f.padEnd(24)} ${m.info.width}x${m.info.height}  ${(svg.length / 1024).toFixed(1)} KB`);
  } catch (e) { fail(f, e.message); }
}

const readme = readFileSync(join(root, "README.md"), "utf8");
const refs = [...readme.matchAll(/(?:srcset|src)="([^"]+)"/g)].map((m) => m[1]);
for (const r of refs) if (!existsSync(join(root, r))) fail("README.md", `missing ${r}`);
const imgs = [...readme.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
for (const i of imgs) if (!/alt="[^"]+"/.test(i)) fail("README.md", `img without alt: ${i}`);
console.log(`README: ${imgs.length} images, ${refs.length} references checked.`);
if (bad) { console.error(`${bad} problem(s).`); process.exit(1); }
console.log("All cards valid.");
