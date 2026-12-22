import { expect, test } from "vitest";
import { HOLD, MARGIN, furthest } from "../web/src/game.ts";
const m = { lockTs: 100, bellPrices: [100e8, 100e8, 100e8] } as never;
const run = (...bps: number[]) => bps.map((b, i) => ({ t: 100 + i, p: [100 * (1 + b / 1e4), 100, 100] as [number, number, number] }));
const line = 4, past = line * MARGIN + 1;
test("a coin that stays past its line is crossed out", () => { expect(furthest(m, run(0, ...Array(HOLD).fill(past)))[0][0]).toBeGreaterThan(line * MARGIN); });
test("a spike shorter than the hold is not", () => { expect(furthest(m, run(0, ...Array(HOLD - 1).fill(past), 0, past, 0))[0][0]).toBeLessThan(line); });
test("moves before the bell don't count", () => { const h = run(...Array(HOLD * 2).fill(past)).map((s) => ({ ...s, t: s.t - 50 })); expect(furthest(m, h)[0][0]).toBe(0); });
test("down is measured the same way", () => { expect(furthest(m, run(...Array(HOLD).fill(-past)))[0][1]).toBeCloseTo(past, 3); });
