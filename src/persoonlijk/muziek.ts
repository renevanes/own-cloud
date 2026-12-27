/**
 * Welk nummer hoor ik? Tien seconden geluid gaat naar de herkenningsdienst AudD, met de eigen sleutel van de gebruiker (audd.io). Alleen
 * als je op de knop drukt; de opname zelf bewaren we niet.
 */
import type { FastifyInstance } from "fastify";
import { fetch, FormData } from "../verkeer.js";
import { uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { bak, beschermd, mis, nietGevonden } from "./bak.js";

const DEEL = "muziek", MAX = 500;
registreerOnderdeel({ id: DEEL, naam: "Muziek herkennen", uitleg: "Luistert tien seconden mee en zegt welk nummer het is. Werkt met je eigen sleutel van AudD.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "geluid", scherm: true,
  kan: ["Tien seconden luisteren is genoeg", "Teruglezen wat je eerder hoorde"],
  gegevens: "De opname van tien seconden gaat naar AudD. De rest blijft in je eigen cloud.",
});
/** Aan te passen door tests. */
export const bron = { adres: "https://api.audd.io/" };
interface Nummer { artiest: string; titel: string; album: string; jaar: string; link: string }
const nummers = bak<Nummer>(DEEL, "nummer");
/** De soort "sleutel" gaat nooit mee in de download van je gegevens (src/export.ts). */
const sleutel = bak<{ waarde: string }>(DEEL, "sleutel");

async function herken(audio: Buffer, key: string): Promise<Nummer | null> {
  const f = new FormData();
  f.set("api_token", key); f.set("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "fragment.wav");
  let r: any;
  try { r = await (await fetch(bron.adres, { method: "POST", body: f, signal: AbortSignal.timeout(40_000) })).json(); } catch { throw mis("AudD antwoordt nu niet. Probeer het zo nog eens.", 502); }
  if (r?.status !== "success") throw mis([900, 901, 902].includes(r?.error?.error_code) ? "Je sleutel van AudD klopt niet, of je tegoed is op" : "AudD kon dit niet verwerken. Probeer het zo nog eens.");
  const x = r.result; if (!x) return null;
  const tekst = (s: unknown, n = 200) => String(s ?? "").slice(0, n);
  return { artiest: tekst(x.artist), titel: tekst(x.title), album: tekst(x.album), jaar: tekst(x.release_date, 4), link: /^https:\/\//.test(x.song_link ?? "") ? tekst(x.song_link, 500) : "" };
}

export function muziekRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const mijn = (ik: number) => sleutel.opSleutel(ik, "1");
  app.get("/api/muziek", async (req) => ({ sleutel: !!mijn(uid(req)), items: nummers.lijst(uid(req), MAX).map((d) => ({ id: d.id, gehoord: d.moment, ...d.kort })) }));
  app.put<{ Body: { sleutel: string } }>("/api/muziek/sleutel", { schema: { body: object({ sleutel: string(200) }, ["sleutel"]) } }, async (req) => {
    const ik = uid(req), waarde = req.body.sleutel.trim(), oud = mijn(ik);
    if (waarde && !/^[A-Za-z0-9_-]{8,200}$/.test(waarde)) throw mis("Dit is geen sleutel van AudD");
    if (oud) sleutel.wis(ik, oud.id); if (waarde) sleutel.maak(ik, { waarde }, { sleutel: "1" });
    return { ok: true };
  });
  app.post<{ Body: { audio: string } }>("/api/muziek/herken", { bodyLimit: 3 * 1024 ** 2, schema: { body: object({ audio: { ...string(3 * 1024 ** 2), minLength: 1000 } }, ["audio"]) } }, async (req) => {
    const ik = uid(req), key = mijn(ik)?.kort.waarde; if (!key) throw mis("Vul eerst je sleutel van AudD in");
    const n = await herken(Buffer.from(req.body.audio, "base64"), key); if (!n) return { gevonden: false };
    const id = nummers.maak(ik, n);
    for (const oud of nummers.lijst(ik, MAX + 50).slice(MAX)) nummers.wis(ik, oud.id);
    return { gevonden: true, id, ...n };
  });
  app.delete<{ Params: { id: string } }>("/api/muziek/:id", async (req) => { if (!nummers.wis(uid(req), req.params.id)) throw nietGevonden(); return { ok: true }; });
}
