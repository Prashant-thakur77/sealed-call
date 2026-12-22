/** Remembers one thing: when someone last had the site open. The house bots read it to pace themselves. */
export class Presence {
  last: number | null = null;
  constructor(private state: { storage: { get<T>(k: string): Promise<T | undefined>; put(k: string, v: unknown): Promise<void> } }) {}
  async fetch(req: Request) {
    this.last ??= (await this.state.storage.get<number>("last")) ?? null;
    if (req.method === "POST") { this.last = Date.now(); await this.state.storage.put("last", this.last); }
    return Response.json({ ago: this.last === null ? null : Math.round((Date.now() - this.last) / 1000) });
  }
}
/** Titles for shared links. Before the reveal there is nothing to give away, so it only says the call is sealed. */
async function preview(address: string): Promise<{ title: string; text: string }> {
  const sealed = { title: "Tail it or fade it?", text: "Someone sealed a crypto call and put SOL on it. Nobody can read it until it settles." };
  try {
    const r = await fetch("https://devnet-tee.magicblock.app", { method: "POST", signal: AbortSignal.timeout(2000), headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [address, { encoding: "base64", commitment: "confirmed" }] }) });
    const d = Uint8Array.from(atob(((await r.json()) as { result: { value: { data: string[] } } }).result.value.data[0]), (c) => c.charCodeAt(0));
    const status = d[162], outcome = d[163], coin = ["SOL", "BTC", "ETH"][d[270]], side = d[271] ? "down" : "up", bps = new DataView(d.buffer).getUint32(272, true); // offsets of Market in the program
    if (status !== 3 || (outcome !== 1 && outcome !== 2)) return sealed;
    return { title: `Opened: ${coin} ${side} ${(bps / 100).toFixed(2)}%. The call ${outcome === 1 ? "hit" : "missed"}.`, text: "It was sealed before anyone bet on it, and nobody could change it. See the receipt." };
  } catch { return sealed; }
}
interface Rewriter { on(sel: string, h: { element(e: { setAttribute(k: string, v: string): void }): void }): Rewriter; transform(r: Response): Response }
declare const HTMLRewriter: { new (): Rewriter };
interface Env { PRESENCE: { idFromName(n: string): unknown; get(id: unknown): { fetch(r: Request): Promise<Response> } }; ASSETS: { fetch(r: Request): Promise<Response> } }
export default {
  async fetch(req: Request, env: Env) {
    const { pathname } = new URL(req.url), call = pathname.match(/^\/call\/([1-9A-HJ-NP-Za-km-z]{32,44})$/)?.[1];
    if (pathname === "/api/here") return env.PRESENCE.get(env.PRESENCE.idFromName("site")).fetch(req);
    if (!call) return env.ASSETS.fetch(req);
    const [page, p] = await Promise.all([env.ASSETS.fetch(req), preview(call)]);
    return new HTMLRewriter().on('meta[property="og:title"]', { element: (e) => e.setAttribute("content", p.title) }).on('meta[property="og:description"]', { element: (e) => e.setAttribute("content", p.text) }).transform(page);
  },
};
