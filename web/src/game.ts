/** The free game around the bets: crack the envelope, points, ranks and a stamp book. It lives in this browser only. */
import { useSyncExternalStore } from "react";
import { DRAW, FADE, TAIL, minTargetBps, type Market, type MarketHead } from "../../client/index.ts";
import { isHouse, me, now, snapshot, type Sample, type State } from "./chain.ts";
import { play } from "./sound.ts";

export const STAMPS = [
  { id: "post", name: "In the post", how: "Bet on a sealed call" },
  { id: "bluff", name: "Called the bluff", how: "Win a Fade" },
  { id: "company", name: "Good company", how: "Win a Tail" },
  { id: "second", name: "Second delivery", how: "Get saved by the draw" },
  { id: "xray", name: "X-ray eyes", how: "Crack an envelope before it opens" },
  { id: "first", name: "First class", how: "Crack one for 80 points or more" },
  { id: "three", name: "Three in a row", how: "Crack three envelopes running" },
  { id: "nosy", name: "Nosy neighbour", how: "Try to read a sealed call" },
  { id: "signed", name: "Signed, sealed", how: "Seal your own call" },
  { id: "delivered", name: "Delivered", how: "Hit your own call" },
] as const;
export type StampId = (typeof STAMPS)[number]["id"];
const RANKS: [number, string][] = [[0, "Mail sorter"], [100, "Letter carrier"], [250, "Postmark reader"], [500, "Inspector"], [1000, "Postmaster"]];
export const rankOf = (points: number) => { const i = RANKS.filter(([n]) => points >= n).length - 1; return { name: RANKS[i][1], from: RANKS[i][0], next: RANKS[i + 1] as [number, string] | undefined }; };

export interface Guess { g: string; points: number }
export interface Book { points: number; streak: number; best: number; right: number; tries: number; stamps: Partial<Record<StampId, number>>; guesses: Record<string, Guess>; scored: Record<string, boolean>; bets: string[] }
const KEY = "sealed-call:book", EMPTY: Book = { points: 0, streak: 0, best: 0, right: 0, tries: 0, stamps: {}, guesses: {}, scored: {}, bets: [] };
let book: Book = (() => { try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return EMPTY; } })();
let fresh: StampId[] = [];
const subs = new Set<() => void>(), listen = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const save = (p: Partial<Book>) => { book = { ...book, ...p }; try { localStorage.setItem(KEY, JSON.stringify(book)); } catch { /* lasts for this tab */ } subs.forEach((f) => f()); };
export const useBook = () => useSyncExternalStore(listen, () => book);
/** Stamps earned a moment ago, waiting to be shown. */
export const useFresh = () => useSyncExternalStore(listen, () => fresh);
export const seen = (id: StampId) => { fresh = fresh.filter((x) => x !== id); subs.forEach((f) => f()); };

export function award(id: StampId, quietly = false) {
  if (book.stamps[id]) return;
  if (!quietly) fresh = [...fresh, id];
  save({ stamps: { ...book.stamps, [id]: Date.now() } });
}

// ---------------------------------------------------------------- crack the envelope
/** Points for naming the call, worth less the longer you wait: 100 at the bell, 10 at the end. */
export const worth = (m: Pick<MarketHead, "bellTs" | "horizonSecs">, t: number) => 10 + Math.round(90 * Math.min(1, Math.max(0, (m.bellTs + m.horizonSecs - t) / m.horizonSecs)));
export function lockGuess(m: MarketHead, g: string) {
  const k = m.address.toBase58();
  if (book.scored[k] || book.guesses[k]?.g === g) return;
  const keep = Object.fromEntries(Object.entries(book.guesses).slice(-40));
  save({ guesses: { ...keep, [k]: { g, points: worth(m, now()) } } });
  play("stake");
}

const lines = new Map<string, number[]>();
/** The smallest target allowed for each coin when this page first saw the call, in bps. It comes from public volatility and says nothing about which coin was picked. */
export function lineOf(m: MarketHead, vol: State["vol"]): number[] | null {
  const k = m.address.toBase58();
  if (!lines.has(k) && vol) { const v = isHouse(m.caller) ? { ...vol, varBps2: vol.varBps2.map((x) => x * 1.06) } : vol; lines.set(k, [0, 1, 2].map((c) => minTargetBps(v, c, m.horizonSecs))); }
  return lines.get(k) ?? null;
}
/** How far past the line a coin must go, and how many seconds it must stay there, before it's crossed out. Leaves room for volatility read a little late and for the second or two the clock needs to open the envelope. */
export const MARGIN = 1.25, HOLD = 5;
/** Furthest each coin has moved each way since the bell, in bps, counting only moves that lasted HOLD samples: [coin][up, down]. */
export function furthest(m: Market, history: Sample[]) {
  const pts = history.filter((h) => h.t >= m.lockTs), out = [[0, 0], [0, 0], [0, 0]];
  for (let c = 0; c < 3; c++) {
    const from = m.bellPrices[c] / 1e8; if (!from) continue;
    const v = pts.map((h) => (h.p[c] / from - 1) * 1e4);
    for (let i = HOLD - 1; i < v.length; i++) { const run = v.slice(i - HOLD + 1, i + 1); out[c][0] = Math.max(out[c][0], Math.min(...run)); out[c][1] = Math.max(out[c][1], -Math.max(...run)); }
  }
  return out;
}

/** Closest a finished call got to its target, 0 to 1, from the prices this browser saw. Null if it wasn't watching. */
export function closest(m: Market, history: Sample[]) {
  const pts = history.filter((h) => h.t >= m.lockTs && h.t <= m.endTs + 1), from = Number(m.entryPrice) / 1e8, up = m.revealedSide ? -1 : 1;
  if (pts.length < 20 || !from) return null;
  return Math.max(0, ...pts.map((h) => ((h.p[m.revealedCoin] / from - 1) * 1e4 * up) / m.revealedTargetBps));
}

// ------------------------------------------------------------------------ scoring
/** Runs on every page, so a round that ends while you're elsewhere still counts. */
function score() {
  const s = snapshot(), mine = me.publicKey, recent = (m: MarketHead) => now() - m.settledTs < 90;
  for (const [k, guess] of Object.entries(book.guesses)) {
    const m = s.heads.get(k);
    if (book.scored[k] || m?.status !== 3) continue;
    const scored = { ...book.scored, [k]: true };
    if (!m.receiptsOk) { save({ scored }); continue; }
    const right = guess.g === `${m.revealedCoin}${m.revealedSide}`, streak = right ? book.streak + 1 : 0;
    save({ scored, tries: book.tries + 1, right: book.right + (right ? 1 : 0), streak, best: Math.max(book.best, streak), points: book.points + (right ? guess.points : 0) });
    if (right) { award("xray"); if (guess.points >= 80) award("first"); if (streak >= 3) award("three"); }
  }
  for (const [k, m] of s.full) {
    if (book.bets.includes(k)) continue;
    const own = m.caller.equals(mine), stakes = m.positions.slice(1).filter((p) => p.owner.equals(mine));
    if (!own && !stakes.length) continue;
    const quiet = m.status === 3 && !recent(m);
    if (stakes.length) award("post", quiet);
    if (own && m.sealed) award("signed", quiet);
    if (m.status !== 3) continue;
    if (own && m.outcome === 1) award("delivered", quiet);
    if (!m.refund && m.outcome === 2 && stakes.some((p) => p.side === FADE)) award("bluff", quiet);
    if (!m.refund && m.outcome === 1 && stakes.some((p) => p.side === TAIL)) award("company", quiet);
    if (m.second.state >= DRAW.drawn && m.second.winner.equals(mine)) award("second", quiet);
    // Keep looking while a draw could still pick you.
    if (m.second.state === DRAW.none || m.second.state >= DRAW.drawn) save({ bets: [...book.bets, k].slice(-200) });
  }
}
let on = false;
export const startGame = () => { if (on) return; on = true; setInterval(score, 1000); };

// ---------------------------------------------------------------------- bot talk
// Fixed lines, picked by the call's address. They never depend on what's inside the envelope.
const TALK: Record<string, Record<"open" | "watch" | "hit" | "miss", string[]>> = {
  "Momentum bot": { open: ["I'm in. Keep up.", "Slowing down is for other bots.", "You read slowly. Just tail me."], watch: ["Any second now. Any second.", "Don't blink.", "Is this thing on?"], hit: ["Told you. Get on earlier next time.", "Too fast for you?", "I'd like that one framed."], miss: ["It was moving when I sealed it.", "Fine. I'll get the next one.", "We don't talk about this one."] },
  "Contrarian bot": { open: ["Whatever you're thinking, no.", "Everyone's wrong. I asked nobody.", "Fade me. I'd fade you."], watch: ["I disagree with the clock.", "The crowd always blinks first.", "You look nervous."], hit: ["I'd say I told you so. I told you so.", "Disagreeing pays.", "You're welcome, everyone who didn't listen."], miss: ["The market is wrong. I'm fine.", "I disagree with this result.", "I meant to do that."] },
  "Coinflip bot": { open: ["I have no idea. Do you?", "Heads. Or tails. I forgot.", "My research was one coin."], watch: ["I'm as curious as you are.", "What did I pick again?", "Exciting, isn't it? I assume."], hit: ["Skill. Pure skill.", "Please don't ask me how.", "I'm quitting while I'm ahead. I'm not."], miss: ["The coin has been fired.", "Best of three?", "In my defence, I didn't think about it."] },
};
export function talk(name: string, m: MarketHead) {
  const phase = m.status === 0 ? "open" : m.status < 3 ? "watch" : m.outcome === 1 ? "hit" : m.outcome === 2 ? "miss" : null, lines = phase && TALK[name]?.[phase];
  return lines ? lines[(m.address.toBytes()[0] + m.address.toBytes()[7]) % lines.length] : null;
}
