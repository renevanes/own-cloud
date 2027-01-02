/** Opslag en servers koppelen, alles met één Scaleway-sleutel, en opnieuw beginnen. */
import { magNieuweServer } from "../../cluster/geenieuwe.js";
import { makeStore, type S3Store } from "../../cluster/stores.js";
import type { AanbiederState } from "../aanbieder-stand.js";
import { buildPresets } from "../catalog.js";
import * as extras from "../extras.js";
import { beschikbaar, koppelaar, type StoreInput } from "../koppelen.js";
import type { Kluis, Routes } from "./basis.js";

export function koppelRoutes(s: Routes, k: Kluis) {
  const { addStore, linkProvider, choosePreset, checksAfter } = koppelaar(k);

  // ── Opslag ──
  s.post<{ Body: StoreInput }>("/api/stores", async (req, reply) => {
    try { return await addStore(req.body ?? ({} as StoreInput)); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });
  s.delete<{ Params: { name: string } }>("/api/stores/:name", async (req) => {
    k.cfg().stores = k.cfg().stores.filter((x) => x.name !== req.params.name);
    k.save();
    return { ok: true };
  });

  // ── Servers ──
  s.post<{ Body: { id: string; fields: Record<string, string> } }>("/api/providers", async (req, reply) => {
    try { return await linkProvider(req.body.id, req.body.fields ?? {}); } catch (e) {
      const extra = /^Inloggen bij /.test((e as Error).message) ? await checksAfter({ kind: "servers", id: req.body.id, fields: req.body.fields }) : {};
      return reply.code(400).send({ error: (e as Error).message, ...extra });
    }
  });
  s.delete<{ Params: { id: string } }>("/api/providers/:id", async (req) => {
    delete k.cfg().providers[req.params.id];
    delete k.cfg().console.catalog?.[req.params.id];
    k.save();
    return { ok: true };
  });

  s.get("/api/presets", async () => ({ presets: buildPresets(beschikbaar(k, k.cfg()).filter((a) => magNieuweServer(a.provider, a.region.id, "data"))), chosen: k.cfg().console.preset ?? null }));
  s.post<{ Body: { id: string } }>("/api/presets/choose", async (req, reply) => {
    try { return { ok: true, preset: choosePreset(req.body.id) }; } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  // ── Eén sleutel bij Scaleway: de console regelt opslag, servers en mail ──
  s.post<{ Body: { accessKey?: string; secretKey?: string; projectId?: string } }>("/api/quick/scaleway", async (req, reply) => {
    const c = k.cfg();
    const steps: { label: string; ok: boolean; detail?: string }[] = [];
    try {
      const { accessKey, secretKey } = extras.scwKeys(req.body ?? {});
      const projectId = await extras.scwProject(accessKey, secretKey, req.body?.projectId);
      steps.push({ label: "Sleutel werkt", ok: true });
      const linked = await linkProvider("scaleway", { secretKey, projectId });
      const priced = linked.regions.filter((r) => r.data);
      if (!priced.length) throw new Error(`Scaleway gaf geen serverprijzen: ${linked.regions.map((r) => r.error).filter(Boolean)[0] ?? "onbekend"}`);
      steps.push({ label: "Servers en prijzen opgehaald", ok: true });
      for (const [region, purpose, label] of [["nl-ams", "replica", "Opslag in Amsterdam"], ["fr-par", "backup", "Back-up in Parijs, 30 dagen niet te wissen"]] as const) {
        const r = await addStore({ offer: "scaleway", region, accessKey, secretKey, purpose });
        if (!r.ok) throw new Error(`${label}: ${r.steps.filter((x) => !x.ok).map((x) => x.label + (x.detail ? ` (${x.detail})` : "")).join(", ")}`);
        steps.push({ label, ok: true });
      }
      const preset = choosePreset("nl");
      steps.push({ label: `Servers: ${preset.title}`, ok: true, detail: preset.monthly != null ? `ongeveer € ${preset.monthly.toFixed(2).replace(".", ",")} per maand bij Scaleway, plus een paar euro voor opslag` : undefined });
      try {
        const m = await extras.scwMail(c, secretKey, projectId);
        steps.push({ label: "Mail versturen via Scaleway", ok: true, detail: m.detail });
      } catch (e) {
        steps.push({ label: "Mail versturen via Scaleway", ok: false, detail: `${(e as Error).message}. Je kunt dit later bij Mail regelen; je cloud werkt ook zonder.` });
      }
      c.console.quick = "scaleway";
      c.console.preset = preset.id;
      k.save();
      return { ok: true, steps, monthly: preset.monthly };
    } catch (e) {
      k.save();
      return reply.code(400).send({ error: (e as Error).message, steps });
    }
  });
  /** Terug naar "zelf per onderdeel": de één-sleutel-markering eraf (gekoppelde dingen blijven staan). */
  s.post("/api/quick/off", async () => { delete k.cfg().console.quick; k.save(); return { ok: true }; });

  // ── Opnieuw beginnen (alleen vóór de start) ──
  s.post<{ Body: { cleanup?: boolean } }>("/api/setup/reset", async (req, reply) => {
    const c = k.cfg();
    if (c.console.done || c.console.firstLaunch) return reply.code(409).send({ error: "Je cloud is al gestart. Opnieuw beginnen kan dan niet meer vanuit de assistent." });
    const dienst = (c.console as { aanbieder?: AanbiederState }).aanbieder;
    if (dienst?.server || dienst?.removed || dienst?.backup?.bucket) return reply.code(409).send({ error: "In deze kluis staat ook je Eigen Cloud Dienst. Wissen kan niet: dan ben je de sleutel van je Dienst kwijt." });
    const done: string[] = [], left: string[] = [];
    if (req.body?.cleanup) {
      for (const st of c.stores) {
        if (st.type !== "s3") continue;
        const why = await (makeStore(st) as S3Store).destroyBucket().catch((e: Error) => e.message);
        if (why) left.push(`${st.bucket}: ${why}`); else done.push(`Bucket ${st.bucket} verwijderd`);
      }
      try { const r = await extras.scwRevokeMail(c); if (r) done.push(r); } catch (e) { left.push(`Maildomein: ${(e as Error).message}`); }
    }
    k.wis();
    return { ok: true, done, left };
  });
}
