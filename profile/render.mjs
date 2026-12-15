// Draws every profile card twice (light and dark) into profile/cards/, writes README.md,
// and writes profile/preview.html for checking them locally.
//
// GitHub shows README images as <img>, so the cards can't run JavaScript, react to hover or load
// other files. Each card is a self-contained SVG animated only with CSS keyframes, with its
// font embedded and cut down to the letters it uses. Every card loops: build, hold, clear, build.
// The resting state is always the finished card, which is what reduced-motion visitors see.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));

const CYCLE = 12; // seconds per build, hold, clear loop
const FULL = 1280;
const HALF = 630;

const THEMES = {
  light: { card: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", muted: "#7A5E5A", levels: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"] },
  dark: { card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", muted: "#A98F8B", levels: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"] },
};

/* ---------- data ---------- */

function seeded(seed) {
  let a = createHash("sha1").update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let github = null;
try { github = JSON.parse(await readFile(join(here, "data", "github.json"), "utf8")); } catch { /* sample data below */ }
const sampleGithub = !github;
if (!github) {
  const rnd = seeded("sample-days");
  const days = [];
  const end = new Date();
  for (let i = 370; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 86400000);
    days.push({ date: d.toISOString().slice(0, 10), count: rnd() < 0.55 ? Math.floor(rnd() * 12) : 0 });
  }
  github = { days, totals: { contributions: days.reduce((s, d) => s + d.count, 0), privateContributions: 0, commits: 0, pullRequests: 0, issues: 0, publicRepos: 0, stars: 0, followers: 0 } };
}

let languages = null;
try { languages = JSON.parse(await readFile(join(here, config.languages.snapshot), "utf8")); } catch { /* sample below */ }
const sampleLanguages = !languages;
if (!languages) languages = [{ name: "TypeScript", bytes: 50 }, { name: "Python", bytes: 30 }, { name: "JavaScript", bytes: 20 }];

/* ---------- helpers ---------- */

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => Number(n).toLocaleString("en-US");
const r1 = (n) => Math.round(n * 100) / 100;
const dateLabel = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}
function wrap(text, max) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if ((line + " " + word).trim().length > max) { lines.push(line); line = word; } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  return lines;
}

/* Fonts: JetBrains Mono, cut down per card to only the letters it uses. */
const fontFiles = {
  400: await readFile(require.resolve("@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2")),
  700: await readFile(require.resolve("@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2")),
};
async function fontFaces(chars) {
  const text = [...new Set(chars + " 0123456789")].join("");
  let css = "";
  for (const weight of [400, 700]) {
    const sub = await subsetFont(fontFiles[weight], text, { targetFormat: "woff2" });
    css += `@font-face{font-family:'JB';font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString("base64")}) format('woff2')}`;
  }
  return css;
}

/* A card: collects its text so the font can be cut down, and wraps the body in the frame. */
class Card {
  constructor(name, w, h, title) { Object.assign(this, { name, w, h, title, chars: "", css: "" }); }
  t(s) { this.chars += String(s); return esc(s); }
  text(x, y, s, { size = 16, weight = 400, fill, anchor = "start", cls = "", style = "" } = {}) {
    return `<text x="${r1(x)}" y="${r1(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ""}${style ? ` style="${style}"` : ""}>${this.t(s)}</text>`;
  }
  async svg(theme, body, { sample = false } = {}) {
    const th = THEMES[theme];
    const label = sample ? this.text(this.w - 24, 30, "Sample data", { size: 12, fill: th.muted, anchor: "end" }) : "";
    const fonts = await fontFaces(this.chars + this.title + "Sample data");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="title">
<title id="title">${esc(this.title)}</title>
<style>${fonts}
text{font-family:'JB',ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-ligatures:none;font-feature-settings:'liga' 0,'calt' 0}
.a{transform-box:fill-box;transform-origin:center;animation-duration:${CYCLE}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:ease-out}
.pop{animation-name:pop}.fade{animation-name:fade}.flip{animation-name:flip}.drop{animation-name:drop}.slide{animation-name:slide}
@keyframes pop{0%{opacity:0;transform:scale(.2)}4%{opacity:1;transform:scale(1)}84%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(.5)}}
@keyframes fade{0%{opacity:0}5%{opacity:1}84%{opacity:1}90%,100%{opacity:0}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}5%{opacity:1;transform:scaleX(1)}84%{opacity:1;transform:scaleX(1)}90%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-70px)}5%{opacity:1;transform:translateY(0)}84%{opacity:1;transform:translateY(0)}90%,100%{opacity:0;transform:translateY(0)}}
@keyframes slide{0%{opacity:0;transform:translateX(-14px)}5%{opacity:1;transform:translateX(0)}84%{opacity:1;transform:translateX(0)}90%,100%{opacity:0;transform:translateX(0)}}
${this.css}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="18" fill="${th.card}" stroke="${th.border}"/>
${body}
${label}
</svg>
`;
  }
}
const delay = (s) => `animation-delay:${r1(s)}s`;
const sq = (x, y, s, fill, { cls = "", d = 0, rx = 2.5 } = {}) =>
  `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(s)}" height="${r1(s)}" rx="${rx}" fill="${fill}"${cls ? ` class="a ${cls}" style="${delay(d)}"` : ""}/>`;
const heading = (card, th, label) => card.text(30, 42, label, { size: 15, fill: th.muted });

/* ---------- 1. header ---------- */

const GLYPHS = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110", C: "01110 10001 10000 10000 10000 10001 01110",
  D: "11110 10001 10001 10001 10001 10001 11110", E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001", I: "01110 00100 00100 00100 00100 00100 01110",
  J: "00111 00010 00010 00010 00010 10010 01100", K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 10001 11001 10101 10011 10001 10001", O: "01110 10001 10001 10001 10001 10001 01110",
  P: "11110 10001 10001 11110 10000 10000 10000", Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100", U: "10001 10001 10001 10001 10001 10001 01110",
  V: "10001 10001 10001 10001 10001 01010 00100", W: "10001 10001 10001 10101 10101 10101 01010", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111", " ": "00000 00000 00000 00000 00000 00000 00000",
};

/* The photo as a grid 52 squares tall, as wide as the picture's shape allows. The whole picture
   is used unless config.photo.crop is set. With removeBackground, a plain light background (found
   by flooding in from the edges) stays empty. The rest is ranked by brightness into 7 shades. */
async function photoGrid() {
  const ROWS = 52;
  let img = sharp(join(here, config.photo.file)).rotate();
  const crop = config.photo.crop;
  if (crop) img = img.extract({ left: crop.left, top: crop.top, width: crop.size, height: crop.size });
  const meta = await sharp(await img.clone().png().toBuffer()).metadata();
  const COLS = Math.round((ROWS * meta.width) / meta.height);
  const { data } = await img.greyscale().resize(COLS, ROWS, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const step = data.length / (COLS * ROWS);
  const v = Array.from({ length: COLS * ROWS }, (_, i) => data[i * step]);
  const bg = new Array(COLS * ROWS).fill(false);
  if (config.photo.removeBackground) {
    const stack = [];
    for (let c = 0; c < COLS; c++) stack.push(c, (ROWS - 1) * COLS + c);
    for (let r = 0; r < ROWS; r++) stack.push(r * COLS, r * COLS + COLS - 1);
    while (stack.length) {
      const i = stack.pop();
      if (bg[i] || v[i] < 228) continue;
      bg[i] = true;
      const r = Math.floor(i / COLS), c = i % COLS;
      if (r > 0) stack.push(i - COLS); if (r < ROWS - 1) stack.push(i + COLS); if (c > 0) stack.push(i - 1); if (c < COLS - 1) stack.push(i + 1);
    }
  }
  const ranked = v.map((val, i) => ({ val, i })).filter((p) => !bg[p.i]).sort((a, b) => a.val - b.val);
  const shade = new Array(COLS * ROWS).fill(-1); // -1 empty, 0 darkest .. 6 lightest
  ranked.forEach((p, k) => { shade[p.i] = Math.min(6, Math.floor((k / ranked.length) * 7)); });
  return { cols: COLS, rows: ROWS, shade };
}

async function header(theme, photo) {
  const th = THEMES[theme];
  const card = new Card("header", FULL, 420, `${config.headerName}: ${config.role}`);
  const ramp = Array.from({ length: 7 }, (_, k) => {
    const t = k / 6, lv = th.levels;
    const seg = t * 3, i = Math.min(2, Math.floor(seg));
    return mix(lv[1 + i], lv[2 + i], seg - i);
  }); // 0 = faintest .. 6 = strongest accent
  let body = "";
  // photo: in light mode dark parts get the strongest accent; in dark mode light parts do, so it reads as a face either way
  const cell = 7, x0 = 30, y0 = 28;
  photo.shade.forEach((s, i) => {
    const r = Math.floor(i / photo.cols), c = i % photo.cols;
    const x = x0 + c * cell, y = y0 + r * cell;
    if (s < 0) { body += sq(x, y, cell - 1.4, th.levels[0], { rx: 1.4 }); return; }
    const k = theme === "light" ? 6 - s : s;
    body += sq(x, y, cell - 1.4, ramp[k], { cls: "pop", d: (r + c) * 0.022, rx: 1.4 });
  });
  // name on a contribution grid
  const name = config.headerName.toUpperCase().slice(0, 8);
  const gx = x0 + photo.cols * cell + 50, gs = 18, rows = 9, gy = 46, cols = Math.floor((FULL - 30 - gx + 4) / gs);
  const nameCols = name.length * 6 - 1, start = Math.max(1, Math.floor((cols - nameCols) / 2));
  const on = new Set();
  [...name].forEach((ch, li) => {
    (GLYPHS[ch] ?? GLYPHS[" "]).split(" ").forEach((row, r) => [...row].forEach((bit, c) => { if (bit === "1") on.add(`${r + 1},${start + li * 6 + c}`); }));
  });
  const rnd = seeded(config.username + theme);
  let clip = "";
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const roll = rnd(), lvl = roll < 0.6 ? 0 : roll < 0.88 ? 1 : 2;
    const x = gx + c * gs, y = gy + r * gs;
    body += sq(x, y, gs - 4, th.levels[lvl], { rx: 3 });
    if (on.has(`${r},${c}`)) {
      body += sq(x, y, gs - 4, th.levels[4], { cls: "fade", d: 0.8 + (c - start) * 0.09, rx: 3 });
      clip += `<rect x="${x}" y="${y}" width="${gs - 4}" height="${gs - 4}" rx="3"/>`;
    }
  }
  const sweepW = (nameCols + 4) * gs;
  card.css += `.sweep{animation:sweep ${CYCLE}s infinite linear}@keyframes sweep{0%,22%{transform:translateX(0)}42%,100%{transform:translateX(${sweepW + 260}px)}}`;
  body += `<defs><clipPath id="name">${clip}</clipPath><linearGradient id="glow" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  body += `<g clip-path="url(#name)"><rect class="sweep" x="${gx + start * gs - 200}" y="${gy}" width="140" height="${rows * gs}" fill="url(#glow)"/></g>`;
  const ty = gy + rows * gs + 58;
  // role as a self-closing tag: <Full stack developer />
  const cw = 34 * 0.6; // JetBrains Mono advance width
  body += `<text x="${gx}" y="${ty}" font-size="34" font-weight="700" class="a slide" style="${delay(1.6)}">`
    + `<tspan fill="${th.levels[3]}">${card.t("<")}</tspan><tspan fill="${th.text}">${card.t(config.role)}</tspan><tspan fill="${th.levels[3]}">${card.t(" />")}</tspan></text>`;
  // front to back: the layers joined by a line with squares flowing along it
  const layers = config.layers ?? [];
  let lx = gx, ly = ty + 26;
  const link = 58;
  card.css += `.flow{animation:flow 2.4s linear infinite}@keyframes flow{0%{transform:translateX(0);opacity:0}15%{opacity:1}85%{opacity:1}100%{transform:translateX(${link - 10}px);opacity:0}}`;
  layers.forEach((name, i) => {
    const w = name.length * 9 + 30;
    body += `<g class="a fade" style="${delay(2 + i * 0.25)}"><rect x="${lx}" y="${ly}" width="${w}" height="30" rx="15" fill="${th.levels[0]}" stroke="${th.border}"/>`;
    body += sq(lx + 12, ly + 11, 8, th.levels[3 + (i === layers.length - 1 ? 1 : 0)], { rx: 2 });
    body += card.text(lx + 26, ly + 20, name, { size: 15, fill: th.text }) + "</g>";
    lx += w;
    if (i < layers.length - 1) {
      body += `<line x1="${lx + 4}" y1="${ly + 15}" x2="${lx + link - 4}" y2="${ly + 15}" stroke="${th.border}" stroke-width="2" stroke-dasharray="3 4" class="a fade" style="${delay(2.1 + i * 0.25)}"/>`;
      for (let k = 0; k < 3; k++) body += `<rect x="${lx + 4}" y="${ly + 11}" width="8" height="8" rx="2" fill="${th.levels[3]}" class="flow" style="animation-delay:${r1(k * 0.8 + i * 0.4)}s"/>`;
      lx += link;
    }
  });
  if (config.subtitle) body += card.text(gx, ty + 96, config.subtitle, { size: 20, fill: th.muted, cls: "a slide", style: delay(1.9) });
  if (config.location) body += card.text(gx, ty + 124, config.location, { size: 18, fill: th.muted, cls: "a slide", style: delay(2.1) });
  return card.svg(theme, body);
}

/* ---------- 2. about: a git log ---------- */

async function about(theme) {
  const th = THEMES[theme];
  const items = config.about;
  const step = 54, top = 92;
  const card = new Card("about", FULL, top + items.length * step + 10, "About: " + items.map((i) => i.message).join("; "));
  let body = heading(card, th, "$ git log --graph --oneline");
  const lineX = 44, y1 = top - 6, y2 = top + (items.length - 1) * step - 6, len = y2 - y1;
  card.css += `.branch{stroke-dasharray:${len};animation:branch ${CYCLE}s infinite both}@keyframes branch{0%{stroke-dashoffset:${len}}${r1((items.length * 0.45 / CYCLE) * 100)}%{stroke-dashoffset:0}84%{stroke-dashoffset:0}90%,100%{stroke-dashoffset:${len}}}`;
  body += `<line class="branch" x1="${lineX}" y1="${y1}" x2="${lineX}" y2="${y2}" stroke="${th.levels[3]}" stroke-width="3"/>`;
  items.forEach((it, i) => {
    const y = top + i * step, d = 0.2 + i * 0.45;
    const hash = createHash("sha1").update(it.message).digest("hex").slice(0, 7);
    body += sq(lineX - 8, y - 14, 16, i === 0 ? th.levels[4] : th.levels[3], { cls: "pop", d, rx: 3 });
    let line = `<tspan fill="${th.levels[3]}">${card.t(hash)}</tspan> `;
    if (i === 0) line += `<tspan fill="${th.levels[4]}" font-weight="700">${card.t("(HEAD -> main)")}</tspan> `;
    line += `<tspan fill="${th.text}">${card.t(it.message)}</tspan>`;
    body += `<text x="76" y="${y}" font-size="19" class="a slide" style="${delay(d)}">${line}</text>`;
    body += card.text(FULL - 32, y, it.when, { size: 16, fill: th.muted, anchor: "end", cls: "a fade", style: delay(d) });
  });
  return card.svg(theme, body);
}

/* ---------- 3. stack ---------- */

const lineIcons = {
  linkedin: (c) => `<rect x="2" y="2" width="20" height="20" rx="4" fill="none" stroke="${c}" stroke-width="2"/><path d="M7 10v7M7 7v.01M11 17v-7M11 13a3 3 0 0 1 6 0v4" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`,
  email: (c) => `<rect x="2" y="5" width="20" height="14" rx="2" fill="none" stroke="${c}" stroke-width="2"/><path d="M3 6l9 7 9-7" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`,
  code: (c) => `<path d="M8 7l-5 5 5 5M16 7l5 5-5 5" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
};
const icon = (key, color, x, y, size) => {
  const s = size / 24;
  const known = simpleIcons[key];
  const inner = known ? `<path d="${known.path}" fill="${color}"/>` : (lineIcons[key] ?? lineIcons.code)(color);
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${r1(s)})">${inner}</g>`;
};

async function stack(theme) {
  const th = THEMES[theme];
  const tools = config.stack.slice(0, 16);
  const per = 8, tw = 140, th_ = 122, gap = 12, x0 = (FULL - (per * tw + (per - 1) * gap)) / 2, top = 64;
  const rows = Math.ceil(tools.length / per);
  const card = new Card("stack", FULL, top + rows * th_ + (rows - 1) * gap + 30, "Stack: " + tools.map((t) => t.name).join(", "));
  let body = heading(card, th, "$ ls ~/stack");
  tools.forEach((tool, i) => {
    const x = x0 + (i % per) * (tw + gap), y = top + Math.floor(i / per) * (th_ + gap);
    body += `<g class="a flip" style="${delay(0.15 + i * 0.12)}"><rect x="${x}" y="${y}" width="${tw}" height="${th_}" rx="12" fill="${th.levels[0]}" stroke="${th.border}"/>`;
    body += icon(tool.icon, th.text, x + tw / 2 - 21, y + 22, 42);
    body += card.text(x + tw / 2, y + 98, tool.name, { size: 15, fill: th.text, anchor: "middle" }) + "</g>";
  });
  return card.svg(theme, body);
}

/* ---------- 4. stats ---------- */

function streaks(days) {
  let best = { len: 0 }, run = null;
  for (const d of days) {
    if (d.count > 0) { run = run ? { ...run, end: d.date, len: run.len + 1 } : { start: d.date, end: d.date, len: 1 }; if (run.len > best.len) best = run; }
    else run = null;
  }
  // current streak: ends today, or yesterday if today has nothing yet
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let cur = { len: 0 };
  for (let j = i; j >= 0 && days[j].count > 0; j--) cur = { start: days[j].date, end: days[i].date, len: cur.len + 1 };
  return { best, cur, active: days.filter((d) => d.count > 0).length };
}
const streakInfo = streaks(github.days);

async function stats(theme) {
  const th = THEMES[theme];
  const t = github.totals;
  const items = [
    ["contributions", t.contributions], ["private", t.privateContributions], ["commits", t.commits],
    ["active days", streakInfo.active], ["best streak", streakInfo.best.len],
  ];
  const card = new Card("stats", HALF, 360, "Stats: " + items.map(([l, v]) => `${fmt(v)} ${l}`).join(", "));
  let body = heading(card, th, "$ git stats --year");
  const max = Math.max(...items.map(([, v]) => v), 1);
  const base = 300, bw = 40, bh = 16, gap = 3, slot = (HALF - 40) / items.length;
  items.forEach(([label, value], k) => {
    const n = value > 0 ? Math.max(1, Math.round((Math.log10(value + 1) / Math.log10(max + 1)) * 10)) : 0;
    const cx = 20 + slot * k + slot / 2;
    for (let i = 0; i < n; i++) {
      const color = th.levels[1 + Math.min(3, Math.floor((i / 10) * 4))];
      body += `<rect x="${r1(cx - bw / 2)}" y="${base - (i + 1) * (bh + gap)}" width="${bw}" height="${bh}" rx="3" fill="${color}" class="a drop" style="${delay(0.2 + k * 0.3 + i * 0.08)}"/>`;
    }
    const topY = base - n * (bh + gap) - 12;
    body += card.text(cx, topY, fmt(value), { size: 19, weight: 700, fill: th.text, anchor: "middle", cls: "a fade", style: delay(0.3 + k * 0.3 + n * 0.08) });
    body += card.text(cx, base + 30, label, { size: 13, fill: th.muted, anchor: "middle" });
  });
  return card.svg(theme, body, { sample: sampleGithub });
}

/* ---------- 5. languages ---------- */

async function languagesCard(theme) {
  const th = THEMES[theme];
  const total = languages.reduce((s, l) => s + l.bytes, 0);
  const top = languages.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 6);
  const rest = total - top.reduce((s, l) => s + l.bytes, 0);
  const parts = [...top.map((l) => ({ name: l.name, bytes: l.bytes })), ...(rest > 0 ? [{ name: "Other", bytes: rest }] : [])];
  // whole squares adding up to exactly 100 (largest remainder)
  parts.forEach((p) => { p.exact = (p.bytes / total) * 100; p.n = Math.floor(p.exact); });
  let left = 100 - parts.reduce((s, p) => s + p.n, 0);
  parts.slice().sort((a, b) => (b.exact - b.n) - (a.exact - a.n)).forEach((p) => { if (left > 0) { p.n++; left--; } });
  const palette = [th.levels[4], th.levels[3], th.levels[2], th.levels[1], th.muted, mix(th.muted, th.card, 0.45), th.border];
  const card = new Card("languages", HALF, 360, "Languages: " + parts.map((p) => `${p.name} ${p.n}%`).join(", "));
  let body = heading(card, th, "$ git languages --all");
  const cs = 22, gap = 4, gx = 30, gy = 66;
  let idx = 0;
  parts.forEach((p, k) => {
    for (let i = 0; i < p.n; i++, idx++) {
      const r = Math.floor(idx / 10), c = idx % 10;
      body += sq(gx + c * (cs + gap), gy + r * (cs + gap), cs, palette[k], { cls: "pop", d: 0.2 + idx * 0.028, rx: 3 });
    }
    const ly = gy + 12 + k * 33;
    body += sq(330, ly - 12, 14, palette[k], { rx: 3 });
    body += card.text(354, ly, p.name, { size: 16, fill: th.text });
    body += card.text(HALF - 30, ly, `${p.n}%`, { size: 16, weight: 700, fill: th.text, anchor: "end" });
  });
  body += card.text(30, 345, config.languages.note, { size: 12, fill: th.muted });
  return card.svg(theme, body, { sample: sampleLanguages });
}

/* ---------- 6. streak ---------- */

async function streakCard(theme) {
  const th = THEMES[theme];
  const days = github.days.slice(-371);
  const first = new Date(days[0].date + "T00:00:00Z").getUTCDay();
  const nonzero = days.map((d) => d.count).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p) => nonzero[Math.floor(p * (nonzero.length - 1))] ?? 1;
  const level = (n) => (n === 0 ? 0 : n <= q(0.25) ? 1 : n <= q(0.5) ? 2 : n <= q(0.75) ? 3 : 4);
  const { best, cur } = streakInfo;
  const card = new Card("streak", FULL, 290, `Streak: ${fmt(github.totals.contributions)} contributions in the last year, longest streak ${best.len} days`);
  let body = heading(card, th, "$ git streak");
  const cs = 13, step = 16.5, gx = 30, gy = 84;
  const inBest = new Set();
  if (best.len) {
    for (const d of days) if (d.date >= best.start && d.date <= best.end) inBest.add(d.date);
  }
  let lastMonth = -1, k = 0;
  const per = Math.min(0.09, 3.6 / Math.max(1, inBest.size));
  days.forEach((d, i) => {
    const pos = first + i, col = Math.floor(pos / 7), row = pos % 7;
    const x = gx + col * step, y = gy + row * step;
    const m = new Date(d.date + "T00:00:00Z").getUTCMonth();
    if (row === 0 && m !== lastMonth) {
      lastMonth = m;
      if (col < 52) body += card.text(x, gy - 12, new Date(d.date + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }), { size: 12, fill: th.muted });
    }
    body += sq(x, y, cs, th.levels[level(d.count)], { rx: 2.5 });
    if (inBest.has(d.date)) {
      body += `<rect x="${r1(x - 1.5)}" y="${r1(y - 1.5)}" width="${cs + 3}" height="${cs + 3}" rx="3.5" fill="${th.levels[4]}" stroke="${th.text}" stroke-width="1.2" class="a pop" style="${delay(0.6 + k++ * per)}"/>`;
    }
  });
  const sx = 960;
  const block = (y, big, label, sub, d) =>
    card.text(sx, y, big, { size: 30, weight: 700, fill: th.text, cls: "a slide", style: delay(d) }) +
    card.text(sx, y + 22, label, { size: 14, fill: th.muted, cls: "a slide", style: delay(d) }) +
    (sub ? card.text(sx, y + 40, sub, { size: 12, fill: th.muted, cls: "a slide", style: delay(d) }) : "");
  body += block(92, fmt(github.totals.contributions), "contributions in the last year", "", 0.3);
  body += block(162, `${cur.len} days`, "current streak", cur.len ? `${dateLabel(cur.start)} – ${dateLabel(cur.end)}` : "", 0.5);
  body += block(232, `${best.len} days`, "longest streak", best.len ? `${dateLabel(best.start)} – ${dateLabel(best.end)}` : "", 0.7);
  return card.svg(theme, body, { sample: sampleGithub });
}

/* ---------- 7. projects ---------- */

async function projectsHeading(theme) {
  const th = THEMES[theme];
  const card = new Card("projects", FULL, 96, "Projects");
  let body = card.text(30, 58, "Projects", { size: 30, weight: 700, fill: th.text });
  body += card.text(210, 58, "$ ls ~/projects", { size: 16, fill: th.muted });
  for (let i = 0; i < 24; i++) body += sq(FULL - 30 - (24 - i) * 17, 40, 13, th.levels[1 + (i % 4)], { cls: "pop", d: 0.2 + i * 0.05 });
  return card.svg(theme, body);
}

async function project(theme, p, i) {
  const th = THEMES[theme];
  const card = new Card(`project-${i + 1}`, HALF, 210, `${p.name}: ${p.description}`);
  let body = card.text(30, 54, p.name, { size: 24, weight: 700, fill: th.text, cls: "a slide", style: delay(0.2) });
  wrap(p.description, 56).slice(0, 3).forEach((line, k) => { body += card.text(30, 88 + k * 24, line, { size: 15, fill: th.muted, cls: "a fade", style: delay(0.4 + k * 0.1) }); });
  body += sq(30, 166, 12, th.levels[3], { cls: "pop", d: 0.6 });
  body += card.text(50, 177, p.language, { size: 14, fill: th.text });
  let x = 50 + p.language.length * 8.4 + 22;
  p.tags.slice(0, 3).forEach((tag, k) => {
    const w = tag.length * 7.8 + 20;
    body += `<g class="a fade" style="${delay(0.7 + k * 0.12)}"><rect x="${r1(x)}" y="158" width="${r1(w)}" height="26" rx="13" fill="${th.levels[0]}" stroke="${th.border}"/>`;
    body += card.text(x + w / 2, 176, tag, { size: 13, fill: th.text, anchor: "middle" }) + "</g>";
    x += w + 8;
  });
  for (let k = 0; k < 6; k++) body += sq(HALF - 30 - (6 - k) * 16, 36, 12, th.levels[1 + ((k + i) % 4)], { cls: "pop", d: 0.2 + k * 0.08 });
  return card.svg(theme, body);
}

/* ---------- 8. links ---------- */

const LINKS = {
  instagram: { label: "Instagram", icon: "siInstagram" },
  github: { label: "GitHub", icon: "siGithub" },
  linkedin: { label: "LinkedIn", icon: "linkedin" },
  email: { label: "Email", icon: "email" },
};
async function linkButton(theme, key) {
  const th = THEMES[theme];
  const card = new Card(`link-${key}`, 294, 76, LINKS[key].label);
  let body = icon(LINKS[key].icon, th.text, 30, 24, 28);
  body += card.text(74, 46, LINKS[key].label, { size: 18, weight: 700, fill: th.text });
  body += sq(294 - 40, 30, 14, th.levels[3], { cls: "pop", d: 0.3 });
  return card.svg(theme, body);
}

/* ---------- 9. footer ---------- */

async function footer(theme) {
  const th = THEMES[theme];
  const card = new Card("footer", FULL, 160, "git push origin main: Everything up-to-date");
  const cmd = "$ git push origin main";
  let body = `<text x="30" y="52" font-size="20" fill="${th.text}">`;
  [...cmd].forEach((ch, i) => { body += `<tspan class="a fade" style="${delay(0.1 + i * 0.045)}">${card.t(ch === " " ? " " : ch)}</tspan>`; });
  body += "</text>";
  for (let i = 0; i < 50; i++) body += sq(30 + i * 24.4, 76, 20, th.levels[1 + Math.min(3, Math.floor(i / 12.5))], { cls: "pop", d: 1.2 + i * 0.04, rx: 3 });
  body += card.text(30, 136, "Everything up-to-date", { size: 18, weight: 700, fill: th.levels[3], cls: "a fade", style: delay(3.4) });
  return card.svg(theme, body);
}

/* ---------- write everything ---------- */

const outDir = join(here, "cards");
await mkdir(outDir, { recursive: true });
const photo = await photoGrid();
const written = [];
async function save(name, make) {
  for (const theme of ["light", "dark"]) {
    const svg = await make(theme);
    await writeFile(join(outDir, `${name}-${theme}.svg`), svg);
  }
  written.push(name);
}
await save("header", (t) => header(t, photo));
await save("about", about);
await save("stack", stack);
await save("stats", stats);
await save("languages", languagesCard);
await save("streak", streakCard);
await save("projects", projectsHeading);
for (const [i, p] of config.projects.slice(0, 4).entries()) await save(`project-${i + 1}`, (t) => project(t, p, i));
const links = Object.keys(LINKS).filter((k) => config.links[k]);
for (const k of links) await save(`link-${k}`, (t) => linkButton(t, k));
await save("footer", footer);

/* README: <picture> switches light and dark with the visitor's GitHub theme. */
const pic = (name, width, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const linkHref = (k) => (k === "email" ? `mailto:${config.links[k]}` : config.links[k]);
const projectPic = (p, i) => {
  const img = pic(`project-${i + 1}`, "49%", `${p.name}: ${p.description}`);
  return p.link ? `<a href="${esc(p.link)}">${img}</a>` : img;
};
const readme = `<!-- Generated by profile/render.mjs from profile/config.json. Edit config.json, not this file. -->
<p align="center">
${pic("header", "100%", `${config.headerName}, ${config.role}${config.subtitle ? `, ${config.subtitle}` : ""}`)}
</p>
<p align="center">
${pic("about", "100%", "About: " + config.about.map((a) => a.message).join("; "))}
</p>
<p align="center">
${pic("stack", "100%", "Stack: " + config.stack.map((s) => s.name).join(", "))}
</p>
<p align="center">
${pic("stats", "49%", "Contribution stats for the last year")}
${pic("languages", "49%", "Languages across all repositories")}
</p>
<p align="center">
${pic("streak", "100%", "Contribution graph for the last year, with the longest streak")}
</p>
<p align="center">
${pic("projects", "100%", "Projects")}
</p>
<p align="center">
${config.projects.slice(0, 4).map(projectPic).join("\n")}
</p>
${links.length ? `<p align="center">\n${links.map((k) => `<a href="${esc(linkHref(k))}">${pic(`link-${k}`, "23%", LINKS[k].label)}</a>`).join("\n")}\n</p>\n` : ""}<p align="center">
${pic("footer", "100%", "git push origin main: Everything up-to-date")}
</p>
`;
await writeFile(join(root, "README.md"), readme);

/* Local preview at GitHub's README width, light and dark side by side. */
const previewCol = (theme, bg) => `<div style="background:${bg};padding:24px;width:830px">${written.map((n) => `<img src="cards/${n}-${theme}.svg" style="width:${n.startsWith("project-") || n === "stats" || n === "languages" ? "49%" : n.startsWith("link-") ? "23%" : "100%"};margin:4px 0">`).join(" ")}</div>`;
await writeFile(join(here, "preview.html"), `<!doctype html><meta charset="utf-8"><title>Profile preview</title><body style="margin:0;display:flex;gap:16px;font-family:system-ui">${previewCol("light", "#ffffff")}${previewCol("dark", "#0d1117")}</body>`);
console.log(`Wrote ${written.length * 2} cards${sampleGithub ? " (sample GitHub data)" : ""}, README.md and profile/preview.html.`);
