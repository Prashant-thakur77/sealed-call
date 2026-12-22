// Draws the graphs in the README from the saved runs in docs/evidence: npm run charts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const run = (n: string) => JSON.parse(readFileSync(`docs/evidence/${n}.json`, "utf8"));
const INK = "#0a0e3a", QUIET = "#565b80", GRID = "#e3e5f2", BLUE = "#1c27d8", RED = "#e0301c", GREY = "#a9adc8", W = 860;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const text = (x: number, y: number, s: string, o: { size?: number; bold?: boolean; fill?: string; at?: string } = {}) => `<text x="${x}" y="${y}" font-size="${o.size ?? 15}" font-weight="${o.bold ? 700 : 400}" fill="${o.fill ?? INK}" text-anchor="${o.at ?? "start"}">${esc(s)}</text>`;
const line = (x1: number, y1: number, x2: number, y2: number, c = GRID, dash = "") => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}"${dash && ` stroke-dasharray="${dash}"`}/>`;
/** A bar with its far end rounded and its base square. */
const across = (x: number, y: number, w: number, h: number, c: string) => `<path d="M${x} ${y}h${w - 4}q4 0 4 4v${h - 8}q0 4 -4 4h${-(w - 4)}z" fill="${c}"/>`;
const up = (x: number, base: number, w: number, h: number, c: string) => `<path d="M${x} ${base}v${-(h - 4)}q0 -4 4 -4h${w - 8}q4 0 4 4v${h - 4}z" fill="${c}"/>`;
const save = (name: string, h: number, title: string, sub: string, body: string) => writeFileSync(`docs/charts/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" font-family="Helvetica, Arial, sans-serif" role="img"><title>${esc(title)}</title><rect width="${W}" height="${h}" rx="12" fill="#fff"/>${text(32, 44, title, { size: 21, bold: true })}${text(32, 70, sub, { fill: QUIET })}${body}</svg>\n`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
mkdirSync("docs/charts", { recursive: true });

// 1. The attack on the compute leak, before and after the rewrite.
{
  const a = run("sidechannel-noise"), b = run("sidechannel-fixed"), X = 330, S = 4.6; let s = "";
  for (const v of [0, 25, 50, 75, 100]) s += line(X + v * S, 98, X + v * S, 300) + text(X + v * S, 322, `${v}%`, { size: 13, fill: QUIET, at: "middle" });
  [[`Random noise only, ${a.calls} calls`, a, 108], [`After the rewrite, ${b.calls} calls`, b, 208]].forEach(([name, r, y]: any) => {
    s += text(32, y + 20, name, { bold: true }) + across(X, y, r.bestGuess * 100 * S, 34, RED) + text(X + r.bestGuess * 100 * S + 10, y + 23, pct(r.bestGuess), { bold: true, size: 17 });
    s += across(X, y + 38, r.shuffledMedian * 100 * S, 34, GREY) + text(X + r.shuffledMedian * 100 * S + 10, y + 61, pct(r.shuffledMedian));
  });
  s += `<rect x="32" y="345" width="14" height="14" rx="3" fill="${RED}"/>` + text(54, 357, "Our attack, guessing up or down") + `<rect x="330" y="345" width="14" height="14" rx="3" fill="${GREY}"/>` + text(352, 357, "The same attack with shuffled labels, which is just luck");
  save("leak", 384, "Compute gave the call away, until we rewrote the check", "How often the attack told an up call from a down call (balanced accuracy)", s);
}
// 2. Compute used by one check, over the same 150 sealed calls.
{
  const old = run("constant-noise"), now = run("constant-live"); let s = "";
  [["Old program", old, 32, RED], ["Live program", now, 456, BLUE]].forEach(([name, r, X, c]: any) => {
    const low = Math.min(...r.totals), n = new Map<number, number>(); r.totals.forEach((t: number) => n.set(t - low, (n.get(t - low) ?? 0) + 1));
    s += text(X, 112, `${name}: ${n.size} ${n.size > 1 ? "different amounts" : "amount"}`, { bold: true, size: 16 });
    for (const v of [0, 50, 100, 150]) s += line(X + 34, 300 - v * 1.1, X + 372, 300 - v * 1.1) + text(X + 26, 305 - v * 1.1, `${v}`, { size: 13, fill: QUIET, at: "end" });
    for (const v of [0, 10, 20, 30, 40]) s += text(X + 48 + v * 6.7, 321, `+${v}`, { size: 13, fill: QUIET, at: "middle" });
    for (const [d, k] of n) s += up(X + 42.5 + d * 6.7, 300, 11, k * 1.1, c);
    if (n.size === 1) s += text(X + 64, 300 - r.cases * 1.1 + 14, `all ${r.cases} calls`, { bold: true });
  });
  save("compute", 366, "150 different calls now cost exactly the same", "Sealed calls by compute units used in one check, with the noise held still", s + text(32, 346, "Compute units above the cheapest call", { size: 13, fill: QUIET }));
}
// 3. How often a fair call hits, by how far away its target is.
{
  const t = run("touch"), m = [0.4, 0.5, 0.6, 0.7, 0.8, 1, 1.5, 2]; let s = "";
  ["SOL", "BTC", "ETH"].forEach((c, i) => {
    const X = 66 + i * 268, x = (v: number) => X + ((v - 0.4) / 1.6) * 208, y = (v: number) => 288 - v * 280, at = (k: number) => t.hitRateByMultiplier[c][String(k)];
    s += text(X, 110, c, { bold: true, size: 16 });
    for (const v of [0, 0.2, 0.4, 0.6]) s += line(X, y(v), X + 208, y(v)) + (i ? "" : text(X - 8, y(v) + 5, pct(v), { size: 13, fill: QUIET, at: "end" }));
    for (const v of [0.5, 1, 1.5, 2]) s += text(x(v), 310, `${v}x`, { size: 13, fill: QUIET, at: "middle" });
    s += `<polyline fill="none" stroke="${BLUE}" stroke-width="2.5" stroke-linejoin="round" points="${m.map((k) => `${x(k).toFixed(1)},${y(at(k)).toFixed(1)}`).join(" ")}"/><circle cx="${x(0.5)}" cy="${y(at(0.5))}" r="6" fill="${BLUE}" stroke="#fff" stroke-width="2"/>` + text(x(0.5) + 12, y(at(0.5)) - 8, `${(at(0.5) * 100).toFixed(1)}%`, { bold: true });
  });
  save("targets", 366, "The smallest target allowed is close to a coin flip", `Share of random one-minute calls that hit, over ${t.hours} hours of one-second prices. The dot is the setting in use`, s + text(66, 342, "Target size, as a multiple of the coin's one-minute volatility", { size: 13, fill: QUIET }));
}
console.log("docs/charts: leak, compute, targets");
