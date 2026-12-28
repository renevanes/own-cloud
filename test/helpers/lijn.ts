/** De open lijn (src/lijn) zoals de app hem gebruikt, voor tests: `wacht(f)` geeft het eerste bericht waar f ja op zegt. */
export interface TestLijn { id: string; berichten: any[]; wacht(f: (o: any) => unknown, ms?: number): Promise<any>; dicht(): void; klaar: Promise<void> }
export async function openLijn(basis: string, token: string): Promise<TestLijn> {
  const stop = new AbortController(), r = await fetch(`${basis}/api/lijn`, { headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" }, signal: stop.signal });
  if (!r.ok) throw Object.assign(new Error(await r.text()), { status: r.status });
  const berichten: any[] = [], kijkers = new Set<() => void>();
  const klaar = (async () => {
    let rest = ""; const lezer = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    try { for (;;) { const { value, done } = await lezer.read(); if (done) return; rest += value; const delen = rest.split("\n\n"); rest = delen.pop()!; for (const d of delen) if (d.startsWith("data: ")) berichten.push(JSON.parse(d.slice(6))); for (const k of [...kijkers]) k(); } } catch { /* dicht */ }
  })();
  const wacht = (f: (o: any) => unknown, ms = 5_000) => new Promise<any>((ok, mis) => {
    const stopt = setTimeout(() => { kijkers.delete(kijk); mis(new Error(`Dit bericht kwam niet. Wel: ${JSON.stringify(berichten.slice(-5)).slice(0, 800)}`)); }, ms);
    const kijk = () => { const i = berichten.findIndex((o) => f(o)); if (i < 0) return; clearTimeout(stopt); kijkers.delete(kijk); ok(berichten.splice(i, 1)[0]); };
    kijkers.add(kijk); kijk();
  });
  const eerste = await wacht((o) => o.lijn);
  return { id: eerste.lijn, berichten, wacht, dicht: () => stop.abort(), klaar };
}
