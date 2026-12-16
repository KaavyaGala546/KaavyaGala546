// Draws every profile card twice (light + dark) into profile/cards/ and writes README.md.
// Input: profile/config.json and, if present, profile/data/github.json (from fetch.mjs).
// With no fetched data, cards that show numbers use sample data and say so.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const CARDS = join(here, "cards");
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const dataFile = join(here, "data", "github.json");
const fetched = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, "utf8")) : null;
const SAMPLE = !fetched;

const FONT_DIR = join(ROOT, "node_modules/@fontsource/jetbrains-mono/files");
const FONTS = {
  400: readFileSync(join(FONT_DIR, "jetbrains-mono-latin-400-normal.woff2")),
  700: readFileSync(join(FONT_DIR, "jetbrains-mono-latin-700-normal.woff2")),
};
const ADV = 0.6; // JetBrains Mono advance width, in em

// ---------------------------------------------------------------- helpers

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => Number(n).toLocaleString("en-US");

function rng(seedText) {
  let a = createHash("sha1").update(seedText).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function theme(mode) {
  const c = config.colors[mode];
  const s = c.squares;
  // 7 shades of the accent, weak -> strong (light: pale -> deep, dark: deep -> bright).
  const ramp = [s[1], mix(s[1], s[2], 0.5), s[2], mix(s[2], s[3], 0.5), s[3], mix(s[3], s[4], 0.5), s[4]];
  return { mode, ...c, sq: s, ramp, accent: mode === "light" ? s[3] : s[4], strong: s[4] };
}

function wrap(text, maxChars, maxLines = 99) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars && line) {
      lines.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, maxChars - 3).trimEnd() + "...";
    return kept;
  }
  return lines;
}

const shortHash = (s) => createHash("sha1").update(s).digest("hex").slice(0, 7);

// ---------------------------------------------------------------- icons

const ICONS = new Map(Object.values(simpleIcons).filter((i) => i && i.slug).map((i) => [i.slug, i]));
const LINE_ICONS = {
  mail: "M3 6h18v12H3z M3 6l9 7 9-7",
  linkedin: "M4 4h16v16H4z M8.5 10.5v6 M8.5 7.6v.2 M12 16.5v-6 M12 13.2c0-1.7 1.1-2.7 2.5-2.7s2.5 1 2.5 2.7v3.3",
  spark: "M12 3v5 M12 16v5 M3 12h5 M16 12h5 M6 6l3 3 M15 15l3 3 M6 18l3-3 M15 9l3-3",
  code: "M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16",
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  link: "M10 14l4-4 M9 7l2-2a4 4 0 016 6l-2 2 M15 17l-2 2a4 4 0 01-6-6l2-2",
};

// Returns SVG for an icon drawn in a size x size box at (x, y).
function icon(slug, fallback, x, y, size, color) {
  const k = size / 24;
  const si = ICONS.get(slug);
  if (si) return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${r2(k)})"><path d="${si.path}" fill="${color}"/></g>`;
  const d = LINE_ICONS[fallback] ?? LINE_ICONS[slug] ?? LINE_ICONS.code;
  return `<g transform="translate(${r2(x)} ${r2(y)}) scale(${r2(k)})"><path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}

// ---------------------------------------------------------------- card builder

const STATES = {
  pop: { hide: "opacity:0;transform:scale(.2)", over: "opacity:1;transform:scale(1.18)", show: "opacity:1;transform:scale(1)" },
  fade: { hide: "opacity:0", show: "opacity:1" },
  rise: { hide: "opacity:0;transform:translateY(12px)", show: "opacity:1;transform:translateY(0)" },
  drop: { hide: "opacity:0;transform:translateY(-150px)", over: "opacity:1;transform:translateY(4px)", show: "opacity:1;transform:translateY(0)" },
  flip: { hide: "opacity:0;transform:scaleX(0)", over: "opacity:1;transform:scaleX(1.08)", show: "opacity:1;transform:scaleX(1)" },
  draw: { hide: "stroke-dashoffset:1", show: "stroke-dashoffset:0" },
};

class Card {
  constructor({ id, w, h, th, T = 13, alt, sample = false }) {
    Object.assign(this, { id, w, h, th, T, alt, sample });
    this.chars = { 400: new Set(), 700: new Set() };
    this.frames = new Map();
    this.css = [];
    this.defs = [];
    this.body = [];
  }

  add(...parts) {
    this.body.push(...parts);
  }

  // A keyframe that keeps the element hidden until `delay`, builds it over `dur`,
  // holds it, and clears it near the end of the loop. Without animation (or with
  // reduced motion) the element just shows its normal, finished state.
  anim(type, delay, dur = 0.35) {
    delay = Math.round(delay / 0.04) * 0.04;
    dur = Math.round(dur / 0.05) * 0.05;
    const key = `${type}:${delay.toFixed(2)}:${dur.toFixed(2)}`;
    if (!this.frames.has(key)) {
      const name = `k${this.frames.size.toString(36)}`;
      const T = this.T;
      const pct = (s) => `${r2(Math.min(100, (s / T) * 100))}%`;
      const st = STATES[type];
      const clear = T * 0.86 + delay * 0.12;
      const f = [`0%,${pct(delay)}{${st.hide}}`];
      if (st.over) f.push(`${pct(delay + dur * 0.65)}{${st.over}}`);
      f.push(`${pct(delay + dur)},${pct(clear)}{${st.show}}`);
      f.push(`${pct(clear + 0.4)},100%{${st.hide}}`);
      this.css.push(`.${name}{animation-name:${name}}@keyframes ${name}{${f.join("")}}`);
      this.frames.set(key, name);
    }
    return `a ${this.frames.get(key)}`;
  }

  text(x, y, str, { size = 18, weight = 400, fill = this.th.text, anchor = "start", cls = "", extra = "" } = {}) {
    for (const ch of String(str)) this.chars[weight].add(ch);
    const a = anchor === "start" ? "" : ` text-anchor="${anchor}"`;
    const w = weight === 400 ? "" : ` font-weight="${weight}"`;
    return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}"${w}${a} fill="${fill}" class="t ${cls}"${extra}>${esc(str)}</text>`;
  }

  title(str, x = 40, y = 54) {
    const th = this.th;
    return [
      `<rect x="${x}" y="${y - 15}" width="14" height="14" rx="3" fill="${th.accent}" class="${this.anim("pop", 0)}"/>`,
      this.text(x + 26, y, str, { size: 22, weight: 700, cls: this.anim("rise", 0.1) }),
    ].join("");
  }

  sampleTag() {
    if (!this.sample) return "";
    const th = this.th;
    const label = "Sample data";
    const w = label.length * 13 * ADV + 20;
    return `<g><rect x="${r2(this.w - 24 - w)}" y="20" width="${r2(w)}" height="24" rx="6" fill="${th.sq[0]}" stroke="${th.border}"/>${this.text(
      this.w - 24 - w / 2, 36.5, label, { size: 13, fill: th.muted, anchor: "middle" })}</g>`;
  }

  async svg() {
    const th = this.th;
    const faces = [];
    for (const weight of [400, 700]) {
      const chars = [...this.chars[weight]].join("");
      if (!chars) continue;
      const buf = await subsetFont(FONTS[weight], chars + " ", { targetFormat: "woff2" });
      faces.push(`@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString("base64")}) format("woff2")}`);
    }
    const style = [
      ...faces,
      `.t{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,monospace}`,
      `.a{animation-duration:${this.T}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:ease-out;transform-box:fill-box;transform-origin:center}`,
      ...this.css,
      `@media (prefers-reduced-motion:reduce){.a{animation:none!important}.sweep{display:none}}`,
    ].join("\n");
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="t-${this.id}">`,
      `<title id="t-${this.id}">${esc(this.alt)}</title>`,
      `<style>\n${style}\n</style>`,
      this.defs.length ? `<defs>${this.defs.join("")}</defs>` : "",
      `<rect x="0.75" y="0.75" width="${this.w - 1.5}" height="${this.h - 1.5}" rx="14" fill="${th.bg}" stroke="${th.border}" stroke-width="1.5"/>`,
      ...this.body,
      this.sampleTag(),
      `</svg>`,
    ].join("\n");
  }
}

// ---------------------------------------------------------------- data

function sampleData() {
  const rand = rng("sample:" + config.username);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (52 * 7 + today.getUTCDay()));
  const days = [];
  let streakBias = 0;
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    streakBias = rand() < 0.08 ? 1 - streakBias : streakBias;
    const active = rand() < (streakBias ? 0.92 : 0.45);
    const count = active ? 1 + Math.floor(rand() ** 2 * 14) : 0;
    days.push({ date: d.toISOString().slice(0, 10), count });
  }
  for (const d of days) {
    d.level = d.count === 0 ? "NONE" : d.count < 3 ? "FIRST_QUARTILE" : d.count < 6 ? "SECOND_QUARTILE" : d.count < 10 ? "THIRD_QUARTILE" : "FOURTH_QUARTILE";
  }
  return {
    stats: { commits: 486, pullRequests: 31, issues: 12, stars: 9, repos: 8 },
    languages: { Python: 412000, TypeScript: 268000, HTML: 96000, CSS: 71000, JavaScript: 38000, Shell: 4000 },
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

const DATA = fetched ?? sampleData();

function streaks(days) {
  let best = { len: 0, start: -1, end: -1 };
  let run = 0;
  days.forEach((d, i) => {
    run = d.count > 0 ? run + 1 : 0;
    if (run > best.len) best = { len: run, start: i - run + 1, end: i };
  });
  // Current streak: counts back from today; a quiet today does not break it yet.
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let end = i;
  while (i >= 0 && days[i].count > 0) i--;
  const current = end >= 0 && days[end]?.count > 0 ? { len: end - i, start: i + 1, end } : { len: 0, start: -1, end: -1 };
  return { best, current };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(iso, withYear = true) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}${withYear ? ", " + y : ""}`;
}
function fmtRange(a, b) {
  if (a === b) return fmtDate(a);
  return `${fmtDate(a, a.slice(0, 4) !== b.slice(0, 4))} - ${fmtDate(b)}`;
}

// ---------------------------------------------------------------- photo

async function loadPhoto() {
  const file = [config.photo, "profile/data/avatar.png"].filter(Boolean).map((p) => join(ROOT, p)).find(existsSync);
  const N = 40;
  if (!file) {
    // No photo yet: a simple shaded head-and-shoulders, so the layout still reads.
    const cells = [];
    for (let r = 0; r < N; r++)
      for (let c = 0; c < N; c++) {
        const hx = (c - 19.5) / 8.5, hy = (r - 15) / 10;
        const sx = (c - 19.5) / 17, sy = (r - 41) / 12;
        const head = hx * hx + hy * hy, body = sx * sx + sy * sy;
        if (head <= 1) cells.push(0.85 - 0.55 * Math.sqrt(head) + 0.15 * (-hx - hy) / 2);
        else if (body <= 1 && r > 26) cells.push(0.55 - 0.35 * Math.sqrt(body) - 0.1 * sx);
        else cells.push(null);
      }
    return { cells: cells.map((v) => (v == null ? null : Math.max(0, Math.min(1, v)))), placeholder: true };
  }

  let img = sharp(file).rotate();
  const crop = config.photoCrop;
  if (crop) img = img.extract({ left: crop.left, top: crop.top, width: crop.size, height: crop.size });
  const { data } = await img
    .resize(N, N, { fit: "cover", position: crop ? "centre" : sharp.strategy.attention })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = (i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  // Background: transparent pixels, or a flat colour flood-filled in from the edges.
  const bg = new Array(N * N).fill(false);
  const border = [];
  for (let k = 0; k < N; k++) border.push(k, (N - 1) * N + k, k * N, k * N + N - 1);
  for (let i = 0; i < N * N; i++) if (px(i)[3] < 128) bg[i] = true;
  const ref = [0, 1, 2].map((ch) => {
    const v = border.map((i) => px(i)[ch]).sort((a, b) => a - b);
    return v[v.length >> 1];
  });
  const near = (i) => dist(px(i), ref) < 40;
  if (border.filter(near).length / border.length > 0.55) {
    const q = border.filter(near);
    q.forEach((i) => (bg[i] = true));
    while (q.length) {
      const i = q.pop();
      const r = Math.floor(i / N), c = i % N;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
        const j = rr * N + cc;
        if (!bg[j] && near(j)) {
          bg[j] = true;
          q.push(j);
        }
      }
    }
  }
  const lum = (i) => {
    const [r, g, b] = px(i);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  const fg = [];
  for (let i = 0; i < N * N; i++) if (!bg[i]) fg.push(lum(i));
  fg.sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.04)] ?? 0, hi = fg[Math.floor(fg.length * 0.96)] ?? 1;
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    if (bg[i]) cells.push(null);
    else cells.push(Math.max(0, Math.min(1, (lum(i) - lo) / Math.max(0.05, hi - lo))) ** 0.9);
  }
  return { cells, placeholder: false };
}

// ---------------------------------------------------------------- 5x7 pixel font

const GLYPHS = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110", D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "01110 00100 00100 00100 00100 00100 01110", J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 10001 11001 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 10101 01010", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  0: "01110 10001 10011 10101 11001 10001 01110", 1: "00100 01100 00100 00100 00100 00100 01110",
  2: "01110 10001 00001 00010 00100 01000 11111", 3: "11111 00010 00100 00010 00001 10001 01110",
  4: "00010 00110 01010 10010 11111 00010 00010", 5: "11111 10000 11110 00001 00001 10001 01110",
  6: "00110 01000 10000 11110 10001 10001 01110", 7: "11111 00001 00010 00100 01000 01000 01000",
  8: "01110 10001 10001 01110 10001 10001 01110", 9: "01110 10001 10001 01111 00001 00010 01100",
  "-": "00000 00000 00000 11111 00000 00000 00000", ".": "00000 00000 00000 00000 00000 01100 01100",
  "!": "00100 00100 00100 00100 00100 00000 00100", " ": "00000 00000 00000 00000 00000 00000 00000",
};

// ---------------------------------------------------------------- cards

async function headerCard(th, photo) {
  const name = config.name.toUpperCase().slice(0, 8);
  const card = new Card({
    id: "header", w: 1280, h: 420, th, T: 14,
    alt: `${config.name} - ${config.role} - ${config.location}`,
  });
  const rand = rng("header:" + config.username);

  // Photo: 40 x 40 rounded squares.
  const N = 40, pitch = 9.5, size = 8, ox = 30, oy = 20;
  const cells = [];
  photo.cells.forEach((v, i) => {
    const r = Math.floor(i / N), c = i % N;
    const x = ox + c * pitch, y = oy + r * pitch;
    const delay = (r + c) * 0.022 + rand() * 0.08;
    const fill = v == null ? th.sq[0] : th.ramp[Math.round((th.mode === "light" ? 1 - v : v) * 6)];
    cells.push(`<rect x="${r2(x)}" y="${r2(y)}" width="${size}" height="${size}" rx="2" fill="${fill}" class="${card.anim(v == null ? "fade" : "pop", delay, 0.3)}"/>`);
  });
  card.add(`<g>${cells.join("")}</g>`);

  // Name: 5x7 pixel letters lit on top of a random contribution grid.
  const cols = 49, rows = 9, gp = 16, gs = 13, gx = 456, gy = 74;
  const nameCols = name.length * 6 - 1;
  const off = Math.floor((cols - nameCols) / 2);
  const lit = new Set();
  [...name].forEach((ch, li) => {
    const g = (GLYPHS[ch] ?? GLYPHS[" "]).split(" ");
    g.forEach((row, r) => [...row].forEach((bit, c) => bit === "1" && lit.add(`${r + 1},${off + li * 6 + c}`)));
  });
  card.add(card.text(gx, 50, `github.com/${config.username}`, { size: 18, fill: th.muted, cls: card.anim("fade", 0.2) }));
  const base = [], top = [], clip = [];
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const x = gx + c * gp, y = gy + r * gp;
      const roll = rand();
      // Background stays quiet (empty / lightest) so the lit name reads clearly.
      const lvl = roll < 0.62 ? 0 : roll < 0.94 ? 1 : 2;
      base.push(`<rect x="${x}" y="${y}" width="${gs}" height="${gs}" rx="3" fill="${th.sq[lvl]}" class="${card.anim("pop", c * 0.018 + r * 0.012, 0.3)}"/>`);
      if (lit.has(`${r},${c}`)) {
        top.push(`<rect x="${x}" y="${y}" width="${gs}" height="${gs}" rx="3" fill="${th.accent}" class="${card.anim("pop", 1.3 + (c - off) * 0.055 + r * 0.01, 0.3)}"/>`);
        clip.push(`<rect x="${x}" y="${y}" width="${gs}" height="${gs}" rx="3"/>`);
      }
    }
  card.add(`<g>${base.join("")}</g><g>${top.join("")}</g>`);

  // A soft light that sweeps across the lit letters while the card holds.
  const glow = th.mode === "light" ? "#FFFFFF" : "#FFE3E0";
  card.defs.push(
    `<clipPath id="nameclip">${clip.join("")}</clipPath>`,
    `<linearGradient id="sweepg" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${glow}" stop-opacity="0"/><stop offset=".5" stop-color="${glow}" stop-opacity=".75"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></linearGradient>`,
  );
  const sweepFrom = 4.0 / card.T * 100, sweepTo = 6.2 / card.T * 100;
  card.css.push(
    `.sweep{opacity:0;animation:sweep ${card.T}s linear infinite}` +
      `@keyframes sweep{0%,${r2(sweepFrom)}%{opacity:0;transform:translateX(0)}${r2(sweepFrom + 0.5)}%{opacity:1}${r2(sweepTo - 0.5)}%{opacity:1}${r2(sweepTo)}%,100%{opacity:0;transform:translateX(${cols * gp + 160}px)}}`,
  );
  card.add(`<g clip-path="url(#nameclip)"><rect class="sweep" x="${gx - 160}" y="${gy}" width="140" height="${rows * gp}" fill="url(#sweepg)"/></g>`);

  // Role and location.
  const roleLines = wrap(config.role, Math.floor((cols * gp) / (22 * ADV)), 3);
  let y = gy + rows * gp + 46;
  roleLines.forEach((line, i) => {
    card.add(card.text(gx, y, line, { size: 22, cls: card.anim("rise", 3.2 + i * 0.15) }));
    y += 32;
  });
  y += 12;
  const pin = card.anim("pop", 3.5 + roleLines.length * 0.15);
  card.add(
    `<g class="${pin}"><rect x="${gx}" y="${y - 15}" width="16" height="16" rx="3" fill="${th.accent}"/><rect x="${gx + 5}" y="${y - 10}" width="6" height="6" rx="1" fill="${th.bg}"/></g>`,
    card.text(gx + 28, y, config.location, { size: 20, fill: th.muted, cls: card.anim("rise", 3.6 + roleLines.length * 0.15) }),
  );
  return card;
}

function aboutCard(th) {
  const items = config.about;
  const lineH = 58, top = 126;
  const card = new Card({
    id: "about", w: 1280, h: top + items.length * lineH, th, T: 13,
    alt: "About: " + items.map((i) => `${i.message} (${i.when})`).join("; "),
  });
  card.add(card.text(40, 60, "$", { size: 22, weight: 700, fill: th.accent, cls: card.anim("fade", 0) }));
  card.add(card.text(64, 60, "git log --graph --oneline", { size: 22, weight: 700, cls: card.anim("rise", 0.1) }));
  const x = 66, step = 0.55, first = 0.5;
  const y0 = top - 8, y1 = top - 8 + (items.length - 1) * lineH;
  card.add(`<path d="M${x + 8} ${y0} V${y1 + 30}" pathLength="1" stroke-dasharray="1" fill="none" stroke="${th.sq[2]}" stroke-width="3" class="${card.anim("draw", first, items.length * step)}"/>`);
  items.forEach((it, i) => {
    const y = top + i * lineH;
    const d = first + i * step;
    card.add(`<rect x="${x}" y="${y - 16}" width="16" height="16" rx="3" fill="${i === 0 ? th.accent : th.ramp[4 - Math.min(i, 3)]}" class="${card.anim("pop", d)}"/>`);
    let tx = 104;
    const hash = shortHash(it.message + it.when);
    card.add(card.text(tx, y, hash, { size: 20, weight: 700, fill: th.accent, cls: card.anim("rise", d + 0.1) }));
    tx += 8 * 20 * ADV + 4;
    if (i === 0) {
      const head = "(HEAD -> main)";
      card.add(card.text(tx, y, head, { size: 20, weight: 700, fill: th.mode === "light" ? th.strong : th.sq[4], cls: card.anim("rise", d + 0.15) }));
      tx += (head.length + 1) * 20 * ADV;
    }
    const maxChars = Math.floor((1240 - 170 - tx) / (20 * ADV));
    const msg = it.message.length > maxChars ? it.message.slice(0, maxChars - 3) + "..." : it.message;
    card.add(card.text(tx, y, msg, { size: 20, cls: card.anim("rise", d + 0.2) }));
    card.add(card.text(1240, y, it.when, { size: 18, fill: th.muted, anchor: "end", cls: card.anim("fade", d + 0.3) }));
  });
  return card;
}

function stackCard(th) {
  const items = config.stack.slice(0, 16);
  const per = 8, gap = 16, tile = (1200 - (per - 1) * gap) / per, top = 84;
  const rows = Math.ceil(items.length / per);
  const card = new Card({
    id: "stack", w: 1280, h: top + rows * tile + (rows - 1) * gap + 36, th, T: 13,
    alt: "Stack: " + items.map((i) => i.name).join(", "),
  });
  card.add(card.title("Stack"));
  items.forEach((it, i) => {
    const c = i % per, r = Math.floor(i / per);
    const x = 40 + c * (tile + gap), y = top + r * (tile + gap);
    const label = it.name.length > 12 ? it.name.slice(0, 11) + "." : it.name;
    card.add(
      `<g transform="translate(${r2(x)} ${r2(y)})"><g class="${card.anim("flip", 0.3 + i * 0.12, 0.45)}">` +
        `<rect width="${r2(tile)}" height="${r2(tile)}" rx="12" fill="${th.sq[0]}" stroke="${th.border}" stroke-width="1.5"/>` +
        icon(it.icon, it.fallback, tile / 2 - 26, 26, 52, th.accent) +
        card.text(tile / 2, tile - 22, label, { size: 17, weight: 700, anchor: "middle" }) +
        `</g></g>`,
    );
  });
  return card;
}

function statsCard(th) {
  const s = DATA.stats;
  const cols = [
    ["commits", s.commits], ["PRs", s.pullRequests], ["issues", s.issues], ["stars", s.stars], ["repos", s.repos],
  ];
  const card = new Card({
    id: "stats", w: 630, h: 360, th, T: 13, sample: SAMPLE,
    alt: "Stats: " + cols.map(([l, v]) => `${fmt(v)} ${l}`).join(", ") + (SAMPLE ? " (sample data)" : ""),
  });
  card.add(card.title("Stats"));
  const MAXB = 9, bw = 72, bh = 18, bg = 4, base = 296;
  const max = Math.max(1, ...cols.map(([, v]) => v));
  const totalW = cols.length * bw + (cols.length - 1) * 34;
  cols.forEach(([label, v], ci) => {
    const x = (630 - totalW) / 2 + ci * (bw + 34);
    const blocks = v <= 0 ? 0 : Math.max(1, Math.round(1 + ((MAXB - 1) * Math.log10(v + 1)) / Math.log10(max + 1)));
    const out = [];
    if (blocks === 0) out.push(`<rect x="${r2(x)}" y="${base - bh}" width="${bw}" height="${bh}" rx="4" fill="${th.sq[0]}" stroke="${th.border}"/>`);
    for (let j = 0; j < blocks; j++) {
      const y = base - (j + 1) * bh - j * bg;
      const shade = th.ramp[Math.min(6, Math.round((j / (MAXB - 1)) * 6))];
      out.push(`<rect x="${r2(x)}" y="${y}" width="${bw}" height="${bh}" rx="4" fill="${shade}" class="${card.anim("drop", 0.4 + ci * 0.3 + j * 0.1, 0.45)}"/>`);
    }
    const topY = base - Math.max(1, blocks) * (bh + bg) - 10;
    const done = 0.4 + ci * 0.3 + blocks * 0.1 + 0.3;
    out.push(card.text(x + bw / 2, topY, fmt(v), { size: 22, weight: 700, anchor: "middle", cls: card.anim("rise", done) }));
    out.push(card.text(x + bw / 2, base + 30, label, { size: 16, fill: th.muted, anchor: "middle", cls: card.anim("fade", 0.3 + ci * 0.1) }));
    card.add(out.join(""));
  });
  return card;
}

function languageShares() {
  const entries = Object.entries(DATA.languages).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  let list = entries.slice(0, 6);
  const rest = entries.slice(6).reduce((s, [, v]) => s + v, 0);
  if (rest > 0) list.push(["Other", rest]);
  // Largest remainder, so the squares add up to exactly 100.
  const raw = list.map(([n, v]) => ({ n, exact: (v / total) * 100 }));
  raw.forEach((r) => (r.pct = Math.floor(r.exact)));
  let left = 100 - raw.reduce((s, r) => s + r.pct, 0);
  [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1)).forEach((r) => left-- > 0 && r.pct++);
  return raw.filter((r) => r.pct > 0 || raw.length === 1);
}

function languagesCard(th) {
  const shares = languageShares();
  const card = new Card({
    id: "languages", w: 630, h: 360, th, T: 13, sample: SAMPLE,
    alt: "Languages: " + shares.map((s) => `${s.n} ${s.pct}%`).join(", ") + (SAMPLE ? " (sample data)" : ""),
  });
  card.add(card.title("Languages"));
  const order = [6, 3, 1, 5, 2, 4];
  const colorOf = (i, n) => (n === "Other" ? th.ramp[0] : th.ramp[order[i % order.length]]);
  const cellsArr = [];
  shares.forEach((s, i) => {
    for (let k = 0; k < s.pct; k++) cellsArr.push(colorOf(i, s.n));
  });
  const ox = 40, oy = 86, p = 24, sz = 20;
  const cells = [];
  for (let k = 0; k < 100; k++) {
    const r = Math.floor(k / 10), c = k % 10;
    const fill = cellsArr[k] ?? th.sq[0];
    cells.push(`<rect x="${ox + c * p}" y="${oy + r * p}" width="${sz}" height="${sz}" rx="4" fill="${fill}" class="${card.anim("pop", 0.3 + k * 0.024, 0.3)}"/>`);
  }
  card.add(`<g>${cells.join("")}</g>`);
  shares.forEach((s, i) => {
    const y = 106 + i * 34;
    const d = 0.5 + i * 0.2;
    card.add(
      `<rect x="318" y="${y - 15}" width="16" height="16" rx="3" fill="${colorOf(i, s.n)}" class="${card.anim("pop", d)}"/>`,
      card.text(346, y, s.n.length > 14 ? s.n.slice(0, 13) + "." : s.n, { size: 17, cls: card.anim("rise", d + 0.05) }),
      card.text(590, y, `${s.pct}%`, { size: 17, weight: 700, anchor: "end", fill: th.muted, cls: card.anim("fade", d + 0.1) }),
    );
  });
  return card;
}

function streakCard(th) {
  const days = DATA.calendar.days;
  const { best, current } = streaks(days);
  const total = DATA.calendar.total;
  const range = (s) => (s.len ? fmtRange(days[s.start].date, days[s.end].date) : "No streak yet");
  const card = new Card({
    id: "streak", w: 1280, h: 330, th, T: 14, sample: SAMPLE,
    alt: `${fmt(total)} contributions in the last year. Current streak ${current.len} days, longest streak ${best.len} days (${range(best)})` + (SAMPLE ? " (sample data)" : ""),
  });
  card.add(card.title("Contributions"));
  const LV = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
  const ox = 40, oy = 110, p = 17, sz = 14;
  const firstDow = new Date(days[0].date + "T00:00:00Z").getUTCDay();
  const pos = (i) => {
    const k = i + firstDow;
    return [Math.floor(k / 7), k % 7];
  };
  const cells = [], months = [];
  let lastMonth = -1;
  days.forEach((d, i) => {
    const [w, dow] = pos(i);
    const m = Number(d.date.slice(5, 7));
    if (dow === 0 || i === 0) {
      if (m !== lastMonth && w < 52) {
        months.push(card.text(ox + w * p, oy - 12, MONTHS[m - 1], { size: 13, fill: th.muted, cls: card.anim("fade", 0.2 + w * 0.03) }));
        lastMonth = m;
      }
    }
    cells.push(`<rect x="${ox + w * p}" y="${oy + dow * p}" width="${sz}" height="${sz}" rx="3" fill="${th.sq[LV[d.level] ?? 0]}" class="${card.anim("pop", 0.2 + w * 0.03 + dow * 0.012, 0.3)}"/>`);
  });
  card.add(months.join(""), `<g>${cells.join("")}</g>`);

  // The longest streak lights up one day at a time.
  if (best.len) {
    const stepT = Math.min(0.12, 2.4 / best.len);
    const hl = [];
    for (let i = best.start; i <= best.end; i++) {
      const [w, dow] = pos(i);
      hl.push(`<rect x="${ox + w * p - 1}" y="${oy + dow * p - 1}" width="${sz + 2}" height="${sz + 2}" rx="3.5" fill="${th.accent}" stroke="${th.text}" stroke-width="1.5" class="${card.anim("pop", 2.0 + (i - best.start) * stepT, 0.25)}"/>`);
    }
    card.add(`<g>${hl.join("")}</g>`);
  }

  // Legend under the graph.
  const ly = oy + 7 * p + 26;
  card.add(card.text(ox, ly, "Less", { size: 13, fill: th.muted }));
  th.sq.forEach((c, i) => card.add(`<rect x="${ox + 44 + i * 18}" y="${ly - 11}" width="13" height="13" rx="3" fill="${c}"/>`));
  card.add(card.text(ox + 44 + 5 * 18 + 6, ly, "More", { size: 13, fill: th.muted }));
  card.add(`<rect x="${ox + 220}" y="${ly - 12}" width="15" height="15" rx="3.5" fill="${th.accent}" stroke="${th.text}" stroke-width="1.5"/>`);
  card.add(card.text(ox + 244, ly, "Longest streak", { size: 13, fill: th.muted }));

  // Numbers on the right.
  const rx = 990;
  const block = (y, value, label, sub, d) =>
    card.text(rx, y, value, { size: 30, weight: 700, cls: card.anim("rise", d) }) +
    card.text(rx, y + 24, label, { size: 15, fill: th.muted, cls: card.anim("fade", d + 0.1) }) +
    (sub ? card.text(rx, y + 44, sub, { size: 14, fill: th.muted, cls: card.anim("fade", d + 0.2) }) : "");
  card.add(`<rect x="${rx - 26}" y="84" width="2" height="216" fill="${th.border}"/>`);
  card.add(block(108, fmt(total), "contributions, last year", "", 1.6));
  card.add(block(184, `${current.len} day${current.len === 1 ? "" : "s"}`, "current streak", range(current), 1.9));
  card.add(block(270, `${best.len} day${best.len === 1 ? "" : "s"}`, "longest streak", range(best), 2.2));
  return card;
}

function projectsHeadCard(th) {
  const card = new Card({ id: "projects", w: 1280, h: 120, th, T: 12, alt: "Projects" });
  card.add(card.title("Projects", 40, 58));
  card.add(card.text(66, 90, "Click a card to open the repo", { size: 16, fill: th.muted, cls: card.anim("fade", 0.4) }));
  const strip = [];
  for (let i = 0; i < 28; i++) {
    const lvl = 1 + (i % 4);
    strip.push(`<rect x="${1240 - 28 * 22 + i * 22}" y="52" width="16" height="16" rx="3.5" fill="${th.sq[lvl]}" class="${card.anim("pop", 0.3 + i * 0.05, 0.3)}"/>`);
  }
  card.add(`<g>${strip.join("")}</g>`);
  return card;
}

function projectCard(th, p, idx) {
  const card = new Card({
    id: `project-${idx + 1}`, w: 630, h: 220, th, T: 12,
    alt: `${p.name}: ${p.description} (${p.language}; ${p.tags.join(", ")})`,
  });
  // A 2x2 block of squares as the repo mark.
  const mark = [[0, 0, 4], [1, 0, 3], [0, 1, 2], [1, 1, 4]]
    .map(([c, r, l], k) => `<rect x="${40 + c * 12}" y="${36 + r * 12}" width="10" height="10" rx="2" fill="${th.sq[l]}" class="${card.anim("pop", 0.1 + k * 0.08)}"/>`)
    .join("");
  card.add(mark);
  card.add(card.text(78, 56, p.name, { size: 26, weight: 700, cls: card.anim("rise", 0.3) }));
  card.add(card.text(590, 56, "->", { size: 22, weight: 700, fill: th.accent, anchor: "end", cls: card.anim("fade", 0.5) }));
  wrap(p.description, Math.floor(550 / (17 * ADV)), 3).forEach((line, i) => {
    card.add(card.text(40, 98 + i * 26, line, { size: 17, fill: th.muted, cls: card.anim("rise", 0.5 + i * 0.12) }));
  });
  const y = 186;
  card.add(`<rect x="40" y="${y - 14}" width="16" height="16" rx="4" fill="${th.accent}" class="${card.anim("pop", 1.0)}"/>`);
  card.add(card.text(64, y, p.language, { size: 16, weight: 700, cls: card.anim("fade", 1.05) }));
  let tx = 64 + (p.language.length + 2) * 16 * ADV;
  p.tags.slice(0, 3).forEach((t, i) => {
    const w = t.length * 14 * ADV + 20;
    if (tx + w > 600) return;
    card.add(
      `<g class="${card.anim("pop", 1.2 + i * 0.15)}"><rect x="${r2(tx)}" y="${y - 19}" width="${r2(w)}" height="26" rx="6" fill="${th.sq[0]}" stroke="${th.sq[1]}"/>` +
        card.text(tx + w / 2, y - 1, t, { size: 14, fill: th.text, anchor: "middle" }) + `</g>`,
    );
    tx += w + 10;
  });
  return card;
}

function linkCard(th, l, idx) {
  const card = new Card({ id: `link-${idx + 1}`, w: 300, h: 96, th, T: 12, alt: `${l.label}` });
  card.add(`<g transform="translate(28 30)"><g class="${card.anim("pop", 0.2 + idx * 0.15, 0.4)}"><rect x="-6" y="-6" width="48" height="48" rx="10" fill="${th.sq[0]}"/>${icon(l.icon, l.fallback, 0, 0, 36, th.accent)}</g></g>`);
  card.add(card.text(92, 58, l.label, { size: 24, weight: 700, cls: card.anim("rise", 0.4 + idx * 0.15) }));
  card.add(card.text(272, 58, "->", { size: 20, weight: 700, fill: th.accent, anchor: "end", cls: card.anim("fade", 0.6 + idx * 0.15) }));
  return card;
}

function footerCard(th) {
  const card = new Card({ id: "footer", w: 1280, h: 200, th, T: 12, alt: "git push origin main - Everything up-to-date" });
  const cmd = "git push origin main";
  card.add(card.text(40, 62, "$", { size: 22, weight: 700, fill: th.accent, cls: card.anim("fade", 0) }));
  [...cmd].forEach((ch, i) => {
    if (ch !== " ") card.add(card.text(64 + i * 22 * ADV, 62, ch, { size: 22, weight: 700, cls: card.anim("fade", 0.2 + i * 0.05, 0.1) }));
  });
  const n = 50, p = 24, sz = 18, by = 92;
  const bar = [];
  for (let i = 0; i < n; i++) {
    const x = 40 + i * p;
    bar.push(`<rect x="${x}" y="${by}" width="${sz}" height="${sz}" rx="4" fill="${th.sq[0]}"/>`);
    bar.push(`<rect x="${x}" y="${by}" width="${sz}" height="${sz}" rx="4" fill="${th.ramp[2 + Math.floor((i / n) * 5)]}" class="${card.anim("pop", 1.4 + i * 0.04, 0.25)}"/>`);
  }
  card.add(`<g>${bar.join("")}</g>`);
  card.add(card.text(40, 160, "Everything up-to-date", { size: 22, fill: th.muted, cls: card.anim("rise", 3.6) }));
  return card;
}

// ---------------------------------------------------------------- build

const photo = await loadPhoto();
const builders = [
  ["header", (th) => headerCard(th, photo)],
  ["about", aboutCard],
  ["stack", stackCard],
  ["stats", statsCard],
  ["languages", languagesCard],
  ["streak", streakCard],
  ["projects", projectsHeadCard],
  ...config.projects.slice(0, 6).map((p, i) => [`project-${i + 1}`, (th) => projectCard(th, p, i)]),
  ...config.links.slice(0, 4).map((l, i) => [`link-${i + 1}`, (th) => linkCard(th, l, i)]),
  ["footer", footerCard],
];

await mkdir(CARDS, { recursive: true });
for (const f of await readdir(CARDS)) if (f.endsWith(".svg")) await rm(join(CARDS, f));

const alts = {};
let bytes = 0;
for (const [id, build] of builders) {
  for (const mode of ["light", "dark"]) {
    const card = await build(theme(mode));
    const svg = await card.svg();
    bytes += svg.length;
    alts[id] = card.alt;
    await writeFile(join(CARDS, `${id}-${mode}.svg`), svg);
  }
}

// ---------------------------------------------------------------- README

function picture(id, width) {
  const p = `profile/cards/${id}`;
  return (
    `<picture>` +
    `<source media="(prefers-color-scheme: dark)" srcset="${p}-dark.svg">` +
    `<source media="(prefers-color-scheme: light)" srcset="${p}-light.svg">` +
    `<img src="${p}-light.svg" width="${width}" alt="${esc(alts[id])}">` +
    `</picture>`
  );
}
const linked = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;

const readme = [
  `<!-- Generated by profile/render.mjs from profile/config.json. Edit the config, not this file. -->`,
  ``,
  `<p align="center">${picture("header", "100%")}</p>`,
  `<p align="center">${picture("about", "100%")}</p>`,
  `<p align="center">${picture("stack", "100%")}</p>`,
  `<p align="center">${picture("stats", "49%")} ${picture("languages", "49%")}</p>`,
  `<p align="center">${picture("streak", "100%")}</p>`,
  `<p align="center">${picture("projects", "100%")}</p>`,
  `<p align="center">\n` +
    config.projects.slice(0, 6).map((p, i) => linked(p.url, picture(`project-${i + 1}`, "49%"))).join("\n") +
    `\n</p>`,
  `<p align="center">\n` +
    config.links.slice(0, 4).map((l, i) => linked(l.url, picture(`link-${i + 1}`, "23%"))).join("\n") +
    `\n</p>`,
  `<p align="center">${picture("footer", "100%")}</p>`,
  ``,
].join("\n");
await writeFile(join(ROOT, "README.md"), readme);

console.log(
  `render: ${builders.length * 2} cards (${(bytes / 1024).toFixed(0)} KB) -> profile/cards/, README.md written.` +
    (SAMPLE ? " Using SAMPLE data (no profile/data/github.json)." : ` Data from ${fetched.fetchedAt}.`) +
    (photo.placeholder ? " No photo found: add profile/photo.jpg." : ""),
);
