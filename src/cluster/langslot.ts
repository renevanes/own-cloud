/**
 * Elke maand één back-up die niemand kan openen of weghalen, ook de eigenaar en de aanbieder niet, tot zijn einddatum. Wat er ook gebeurt, ook als iemand met de
 * sterkste sleutel van een aanbieder binnenkomt: die back-up is er dan nog, en je cloud is er helemaal uit terug te halen. De eigenaar zet het zelf aan bij Back-ups.
 *
 *  - De database van dat moment is een gewone losse back-up (lossebackups.ts, `voorNiemand`), dus hij staat apart van het bewaarschema en gaat na zijn einddatum vanzelf weg.
 *  - De bestanden die erbij horen en de stand van je cloud (manifest.enc) krijgen hetzelfde slot. Dat verlengt je cloud elke maand; er komt geen kopie bij.
 *  - Wat er pas in kwam heeft al een korter slot (admin.ts), en bij sommige aanbieders kan er dan nog geen ander op. Je cloud komt er elke week op terug tot het lukt.
 *  - Terug kan niet: uitzetten geldt voor de volgende maand. Daarom hooguit een half jaar, en nooit op een klok die niet klopt met die van de opslag.
 */
import crypto from "node:crypto";
import { adem, geremd } from "../druk.js";
import { doetMee } from "./bewaarschema.js";
import { lijst, magWeg, VOOR_NIEMAND, type Los, type Mee } from "./losselijst.js";
import { runtime } from "./runtime.js";
import type { ClusterService } from "./service.js";
import { isReferenced } from "./service/bestanden.js";
import { kenmerk, type ObjectStore } from "./stores.js";
import { slotVan } from "./uitdunnen.js";
import { FEATURES } from "./updates.js";

export const LANGSLOT_FEATURE = "langslot-v1";
FEATURES.push(LANGSLOT_FEATURE);
export const kan = () => !runtime.featureMissing(LANGSLOT_FEATURE);

const DAG = 864e5, MAAND = 30 * DAG, WEEK = 7 * DAG, SETTING = "backup_langslot", STUK = 400, TEGELIJK = 20;
/** Zoveel maanden blijft hij op slot; 0 = uit. Nooit langer dan de kortste tijd bij Regels voor wat je weggooit (weggegooid.ts): dan staat die niet in de weg. */
export const MAANDEN = [0, 3, 6] as const;
const dagen = (maanden: number) => Math.floor(maanden * 30.5);

type Lees = Pick<ClusterService, "getSetting">;
export function langslot(svc: Lees): number { try { const n = (JSON.parse(svc.getSetting(SETTING) || "{}") as { maanden?: number }).maanden; return MAANDEN.find((m) => m === n) ?? 0; } catch { return 0; } }
export function zetLangslot(svc: ClusterService, maanden: number, nu = Date.now()) {
  svc.setSettingRaw(SETTING, JSON.stringify({ maanden }));
  // Wat nog nergens staat hoeft er niet meer te komen. Wat er al staat blijft: dat kan niemand meer weghalen.
  if (!maanden) for (const r of lijst(svc.db!)) if (r.voorNiemand && !r.weg && !Object.values(r.plekken).some((p) => p.stand === "klaar")) svc.db!.prepare("UPDATE losse_backups SET weg = ? WHERE id = ?").run(nu, r.id);
}

const eerder = new WeakMap<ObjectStore, { at: number; ja: boolean }>();
/** Kan deze opslagplaats iets op slot zetten? Een dag onthouden. Geeft hij geen antwoord, dan proberen we het gewoon. */
export async function kanSlot(s: ObjectStore, nu = Date.now()): Promise<boolean> {
  if (!doetMee(s) || !s.zetVast) return false;
  const al = eerder.get(s); if (al && nu - al.at < DAG) return al.ja;
  try { const ja = (await s.slotDagen!()) > 0; eerder.set(s, { at: nu, ja }); return ja; } catch { return true; }
}

/** Een slot dat niemand meer kan openen gaat nooit op een datum die niet klopt met de klok van de opslag zelf. */
export async function eisKlok(s: ObjectStore, tot: number) {
  const daar = (await s.klok?.()) ?? Date.now();
  if (tot > daar + (dagen(MAANDEN.at(-1)!) + 2) * DAG) throw new Error(`${s.name}: de klok van deze server loopt niet gelijk met die van de opslag`);
}

const bezig = new WeakSet<ClusterService>();
/** Op de leider, elke minuut (service.ts). De back-up zelf maakt losRonde. */
export async function langslotRonde(svc: ClusterService, nu = Date.now()) {
  if (bezig.has(svc) || !kan() || geremd("backup")) return;
  bezig.add(svc);
  try {
    const alle = lijst(svc.db!).filter((r) => r.voorNiemand), rijen = alle.filter((r) => !magWeg(r, nu)), maanden = langslot(svc);
    if (maanden && !rijen.some((r) => r.gevraagd > nu - MAAND)) await nieuwe(svc, maanden, nu);
    // Kwam hij nergens op slot, dan staat er ook niets om weg te halen.
    for (const r of alle) if (magWeg(r, nu) && Object.values(r.plekken).every((p) => p.stand === "weg")) svc.db!.prepare("DELETE FROM losse_backups WHERE id = ?").run(r.id);
    // Alleen de nieuwste: die houdt alles vast wat de vorige nog nodig heeft, en langer.
    const r = rijen.find((x) => Object.values(x.plekken).some((p) => p.stand === "klaar")); if (!r) return;
    for (const [k, p] of Object.entries(r.plekken)) if (p.stand === "klaar" && !p.mee?.klaar && (p.mee?.rust ?? 0) <= nu) {
      const s = svc.stores.find((x) => kenmerk(x.config) === k), mee = p.mee ?? { aantal: 0, later: 0, sinds: 0 }; if (!s?.zetVast) continue;
      try { await bestandenVast(svc, r, s, mee, nu); } catch (e) { zetMee(svc, r.id, k, { ...mee, rust: nu + 3600e3 }); console.warn("back-up op slot:", (e as Error).message); }
    }
  } finally { bezig.delete(svc); }
}

async function nieuwe(svc: ClusterService, maanden: number, nu: number) {
  const plekken: Record<string, object> = {}; for (const s of svc.stores) if (await kanSlot(s, nu)) plekken[kenmerk(s.config)] = { naam: s.name, stand: "wacht" };
  if (!Object.keys(plekken).length) return;
  svc.db!.prepare("INSERT INTO losse_backups (id, naam, gevraagd, tot, slot, plekken) VALUES (?, '', ?, ?, ?, ?)").run(crypto.randomUUID(), nu, nu + dagen(maanden) * DAG, VOOR_NIEMAND, JSON.stringify(plekken));
}

/** Alleen dit stukje: het maken van de back-up (lossebackups.ts) werkt de rest van de regel bij. */
const zetMee = (svc: ClusterService, id: string, k: string, mee: Mee) => svc.db!.prepare(`UPDATE losse_backups SET plekken = json_set(plekken, '$."${k}".mee', json(?)) WHERE id = ?`).run(JSON.stringify(mee), id);

async function bestandenVast(svc: ClusterService, r: Los, s: ObjectStore, m: Mee, nu: number) {
  const k = kenmerk(s.config), bewaar = () => zetMee(svc, r.id, k, m);
  await eisKlok(s, r.tot);
  if (!m.stand) { await svc.standVast(s, r.tot); m.stand = true; bewaar(); }
  if (!m.sinds) Object.assign(m, { sinds: nu, later: 0, na: "" });
  /** Wat er na dit moment in kwam kan zijn eerste slot nog hebben. */
  const jong = m.sinds - (await slotVan(s)) * DAG, weg = svc.db!.prepare("SELECT van, weg FROM blob_los WHERE rel = ?");
  const hoort = (rel: string) => { if (isReferenced(svc, rel)) return true; const x = weg.get(rel) as { van: number; weg: number } | undefined; return !!x && r.moment >= x.van && r.moment <= x.weg; };
  const lijst = (await s.list("blobs/", m.na || undefined)).filter((o) => !m.vanaf || !o.at || o.at >= m.vanaf); let geweigerd = 0, oud = 0;
  for (let i = 0; i < lijst.length; i += STUK) {
    if (!svc.raft.isLeader() || geremd("backup")) return; // de volgende keer verder waar we waren
    await adem();
    const rij = lijst.slice(i, i + STUK).filter((o) => hoort(o.key.slice(6)));
    await Promise.all(Array.from({ length: TEGELIJK }, async () => {
      for (let o; (o = rij.pop());) {
        const pas = !o.at || o.at > jong, uit = pas && geweigerd >= 5 ? "later" : await s.zetVast!(o.key, r.tot);
        if (uit === "vast") m.aantal++; else if (uit === "later") { m.later++; geweigerd++; if (!pas) oud++; }
      }
    }));
    if (oud >= 20 && !m.aantal) { Object.assign(m, { sinds: 0, rust: nu + WEEK, mag: false }); return void bewaar(); } // deze sleutel mag dat hier niet
    m.na = lijst[Math.min(i + STUK, lijst.length) - 1].key; bewaar();
  }
  if (m.later) Object.assign(m, { wacht: m.later, sinds: 0, rust: nu + WEEK, vanaf: oud ? undefined : jong - DAG });
  else { Object.assign(m, { klaar: true, wacht: 0 }); svc.event("backup.los", `De bestanden bij de back-up op slot staan ook vast bij ${s.name}`, "info"); }
  bewaar();
}
