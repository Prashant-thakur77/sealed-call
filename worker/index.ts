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
interface Env { PRESENCE: { idFromName(n: string): unknown; get(id: unknown): { fetch(r: Request): Promise<Response> } }; ASSETS: { fetch(r: Request): Promise<Response> } }
export default {
  async fetch(req: Request, env: Env) {
    if (new URL(req.url).pathname === "/api/here") return env.PRESENCE.get(env.PRESENCE.idFromName("site")).fetch(req);
    return env.ASSETS.fetch(req);
  },
};
