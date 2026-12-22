// Accessibility (axe), sideways scroll and copy checks on a running site: node web/checks.mjs https://…
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright";
const url = process.argv[2] ?? "http://127.0.0.1:5199", b = await chromium.launch({ channel: "chrome" }); let bad = 0;
for (const width of [360, 390, 768, 1360]) {
  const p = await (await b.newContext({ viewport: { width, height: 820 }, reducedMotion: "reduce" })).newPage();
  for (const path of ["/", "/seal", "/proof", "/wallet", "/replay", "/stamps", "/nowhere", "/call/abc"]) {
    await p.goto(url + path); await p.waitForTimeout(3500);
    const { violations } = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), text = await p.evaluate(() => document.body.innerText);
    const copy = text.match(/—|seamless|unlock|leverage|empower|revolution|delve|game-chang/i)?.[0];
    if (violations.length || wide || copy) { bad++; console.log(width, path, wide ? "SIDEWAYS SCROLL" : "", copy ? `COPY: ${copy}` : "", violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`).join("\n   ")); }
  }
}
await b.close(); console.log(bad ? `${bad} pages need work` : "All pages pass"); process.exit(bad ? 1 : 0);
