// Local preview: the README's cards in light and dark, side by side, at GitHub's
// README width (about 830px). Run: node profile/preview.mjs, then open the URL.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT ?? 4321);

async function page() {
  const readme = await readFile(join(root, "README.md"), "utf8");
  const forMode = (mode) =>
    readme.replace(/<source[^>]*>/g, "").replace(/-light\.svg/g, `-${mode}.svg`).replace(/<!--.*?-->/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Profile preview</title>
<style>
  body{margin:0;font:14px system-ui,sans-serif;background:#888}
  .wrap{display:flex;flex-wrap:wrap;gap:24px;justify-content:center;padding:24px}
  .col{width:830px;padding:24px 16px;border-radius:8px}
  .light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
  .col h2{margin:0 0 16px;font-size:14px;opacity:.7}
  .col p{margin:0 0 12px}.col img{max-width:100%;vertical-align:top}
  .col a{text-decoration:none}
</style></head><body><div class="wrap">
<div class="col light"><h2>Light - GitHub README width 830px</h2>${forMode("light")}</div>
<div class="col dark"><h2>Dark - GitHub README width 830px</h2>${forMode("dark")}</div>
</div></body></html>`;
}

createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(await page());
    }
    const file = normalize(join(root, url));
    if (!file.startsWith(join(root, "profile", "cards"))) throw new Error("not found");
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, () => console.log(`preview: http://localhost:${PORT}`));
