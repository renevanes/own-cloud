/**
 * Het taalmodel laten schrijven: in je cloud (een stroom van de server) of op deze telefoon (in de app). Beide geven via `bij` eerst wat de
 * cloud klaarzette ({ bronnen, … }) en daarna de tekst in stukjes ({ t }). Klaar als het antwoord af is; `signaal` breekt het af.
 */
export async function inCloud(vraag, signaal, bij) {
  const stel = () => fetch("/api/assistent/antwoord", { method: "POST", signal: signaal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(vraag) });
  let r = await stel();
  // Net op Stoppen getikt: de cloud heeft even nodig om de vorige vraag los te laten. Wat hij uit zichzelf schrijft, dringt niet voor.
  for (let n = 0; r.status === 429 && vraag.klaar?.soort !== "ochtend" && n < 10; n++) { await new Promise((klaar) => { setTimeout(klaar, 300); }); r = await stel(); }
  if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? "De assistent is nu niet bereikbaar.");
  const lezer = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "", af = false;
  for (;;) {
    const { done, value } = await lezer.read(); if (done) break;
    buf += value;
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
      if (!buf.startsWith("data: ")) continue;
      const o = JSON.parse(buf.slice(6, i));
      if (o.fout) throw new Error(o.fout);
      if (o.klaar) af = true; else bij(o);
    }
  }
  if (!af) throw new Error("De verbinding met je cloud viel weg.");
}

let laatste = Math.floor(Math.random() * 1e9);
/** `v`: wat het model moet lezen (van /api/assistent/vraag). De telefoon doet één ding tegelijk: een nieuwe vraag stopt de vorige, en die komt dan niet als af terug. */
export function opToestel(app, v, signaal, bij) {
  const nr = ++laatste;
  return new Promise((klaar, mis) => {
    const stop = () => { if (nr === laatste) app.aiStop(); }, los = () => { removeEventListener("eigenphone", luister); signaal.removeEventListener("abort", stop); };
    const luister = (e) => {
      const d = e.detail; if (d?.type !== "ai" || d.nr !== nr) return;
      if (d.t) bij({ t: d.t });
      if (d.fout) { los(); mis(new Error(d.fout)); }
      if (d.klaar) { los(); if (nr === laatste) klaar(); else mis(new Error("De assistent is met iets anders begonnen.")); }
    };
    addEventListener("eigenphone", luister); signaal.addEventListener("abort", stop);
    app.aiVraag(nr, JSON.stringify({ messages: v.berichten, max: v.max, temp: v.temp }));
  });
}
