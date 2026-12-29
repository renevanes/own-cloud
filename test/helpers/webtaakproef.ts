/** Voor browserproeven met webtaken: een echte browser in het hok op de proefserver, met een nagebootste website erachter (http://energie.test). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { nepWebsite, type NepWebsite } from "./nep-website.js";
import { maakHok } from "./webbrowser.js";

export async function webtaakProef(app: FastifyInstance) {
  const { bron, kanNiet } = await import("../../src/webtaken/browser.js"), { nagebootst } = await import("../../src/webtaken/poortwachter.js"), { open } = await import("../../src/webtaken/stappen.js");
  const { bezigMet, sluit, zitting } = await import("../../src/webtaken/zitting.js"), { tempo } = await import("../../src/webtaken/spelen.js"); let site: NepWebsite | null = null;
  bron.hok = "/bestaat/niet"; // zonder de proef hieronder overal hetzelfde: deze server kan het niet
  app.post<{ Body: { maand?: number; ander?: boolean } }>("/__test/webtaken", async (req) => {
    if (!site) { const er = maakHok(fs.mkdtempSync(path.join(os.tmpdir(), "hok-"))); if (!er) return { kan: false }; Object.assign(bron, er); bron.geheugen = () => ({ vrij: 3000, totaal: 4000 }); site = await nepWebsite(); nagebootst.poort = site.poort; open.test = true; tempo.tussen = () => 20; }
    Object.assign(site.stand, { maand: req.body.maand ?? 11, mens: false, ander: !!req.body.ander }); site.besteld = 0; return { kan: kanNiet() === null };
  });
  app.post("/__test/webtaken/uit", async () => { bron.hok = "/bestaat/niet"; await site?.sluit(); site = null; return { ok: true }; });
  /** Waar iets staat op het scherm van de website. In het echt wijst iemand dat zelf aan. */
  app.post<{ Body: { taak: string; sel: string } }>("/__test/webtaken/plek", async (req) => {
    const id = bezigMet(req.body.taak); if (!id) return null; const b = zitting(id, 1).b as any; if (!b?.blad) return null;
    const r = await b.lijn.stuur("Runtime.evaluate", { returnByValue: true, expression: `(() => { const e = document.querySelector(${JSON.stringify(req.body.sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight } })()` }, b.blad.sessie); return r.result.value ?? null;
  });
  app.post<{ Body: { taak: string } }>("/__test/webtaken/dicht", async (req) => { const id = bezigMet(req.body.taak); if (id) await sluit(zitting(id, 1)); return { ok: true }; });
}
