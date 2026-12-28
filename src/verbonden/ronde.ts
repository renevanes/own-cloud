/**
 * Houdt alles met andere clouds bij. Eén kennis tegelijk per cloud, en nooit wachten op elkaar: een trage of kapotte cloud houdt alleen zichzelf op.
 *
 * Verandert er hier iets, dan gaat dat binnen een halve minuut weg. Verandert er daar iets, dan geeft die cloud een seintje; komt dat niet aan, dan
 * kijken we elke tien minuten zelf.
 */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { MIN } from "../elke.js";
import { standVan } from "../stand.js";
import { anders, delingen, isWeg, pauzeer, werkBij, zetFout, zetVerteld as hierVerteld, zetWeg } from "./delingen.js";
import { daarGestopt } from "./mensen.js";
import { werkBuur } from "./nextcloud.js";
import { dicht, magMet } from "./regel.js";
import { bijHost } from "../veiligophalen.js";
import { buur, mens, type Mens } from "./schaduw.js";
import { deelVan, ONDERDEEL, overDeel, teNieuw, teVertellen, zetVerteld } from "./uit.js";
import { Daar, eigenHost, vraagMens } from "./vraag.js";

const ELKE = 10 * MIN, TEGELIJK = 6;
/** Alleen in het geheugen: na een herstart kijken we gewoon meteen overal. */
interface Loop { volgende: number; mis: number; vanMij: string; daar: string | null; seintje: boolean }
const lopen = new Map<string, Loop>(), bezig = new Map<string, Promise<void>>();
const loopVan = (id: string) => { let l = lopen.get(id); if (!l) lopen.set(id, (l = { volgende: 0, mis: 0, vanMij: "", daar: null, seintje: false })); return l; };
/** Bij deze kennis is iets veranderd: niet wachten op de volgende keer. */
export function gauw(id: string, seintje = true) { const l = loopVan(id); if (seintje) l.seintje = true; l.volgende = 0; l.mis = 0; setTimeout(() => verbondenRonde(), 50).unref(); }

const melding = (m: Mens, soort: string, resourceType: string, notification: object) => vraagMens(m, "/ocm/notifications", { notificationType: soort, senderDomain: m.adres, resourceType, shareType: "user", notification: { ...notification, met: m.extern } });

async function werk(m: Mens, l: Loop, alles: boolean) {
  if (buur(m.id)) return werkBuur(m, alles);
  const nu = eigenHost();
  // De cloud heeft een nieuw adres: de ander moet dat weten voordat het oude ophoudt.
  if (nu && nu !== m.adres) { await melding(m, "CONTACT_MOVED", "contact", { adres: nu }); db.prepare("UPDATE verbonden_mensen SET adres = ? WHERE id = ?").run(nu, m.id); m.adres = nu; }
  for (const t of teVertellen(m)) {
    if (!t.deel) {
      try { await melding(m, "SHARE_UNSHARED", t.soort, { providerId: t.id }); } catch (e) { if (!(e instanceof Daar && e.weg === "deling")) throw e; }
      if (!deelVan(m, t.id)) zetVerteld(m, t.id, t.soort, ""); continue;
    }
    const over = overDeel(m, t.deel); if (!over || (teNieuw.has(t.id) && !alles)) continue;
    try { await vraagMens(m, "/ocm/shares", {
      shareWith: `${m.extern}@${m.host}`, name: over.naam, providerId: t.id, owner: `${m.id}@${m.adres}`, sender: `${m.id}@${m.adres}`, shareType: "user", resourceType: t.soort, ...(over.tot ? { expiration: Math.floor(over.tot / 1000) } : {}),
      protocol: { name: "multi", "eigen-cloud": { uri: `${bijHost(m.adres)}/ocm/met/${m.id}/`, permissions: over.rol === "write" ? ["read", "write"] : ["read"], kleur: over.kleur, tot: over.tot } },
    }); } catch (e) { if (!(e instanceof Daar && e.status === 501)) throw e; teNieuw.add(t.id); continue; }
    teNieuw.delete(t.id);
    zetVerteld(m, t.id, t.soort, t.tekst);
  }
  let straks = false;
  for (const d of delingen(m)) {
    if (isWeg(d, m)) zetWeg(d);
    if (!d.verteld) {
      try { await melding(m, d.stand === "ja" ? "SHARE_ACCEPTED" : "SHARE_DECLINED", d.soort, { providerId: d.extern }); } catch (e) { if (!(e instanceof Daar && e.weg === "deling")) throw e; if (d.stand === "ja") { hierWeg(d); continue; } }
      hierVerteld(d);
    }
    if (d.stand !== "ja" || !(alles || anders(d))) continue;
    try { if (await werkBij(d, m)) straks = true; }
    catch (e) {
      if (!(e instanceof Daar)) throw e;
      if (e.weg === "deling") hierWeg(d); else if (e.wacht) { hierOpnieuw(d.id); straks = true; } else { zetFout(d, e.message); throw e; }
    }
  }
  if (straks) l.volgende = Date.now() + 15_000;
}
const hierWeg = (d: Parameters<typeof zetWeg>[0]) => { zetWeg(d); hierVerteld(d); };
const hierOpnieuw = (id: string) => db.prepare("UPDATE verbonden_delingen SET verteld = 0 WHERE id = ?").run(id);

const standHier = (m: Mens) => { const s = standVan(m.user_id); return `${s.agenda} ${s.taken}`; };
const standDaar = (m: Mens) => { const s = standVan(m.schaduw); return Object.values(ONDERDEEL).map((o) => s[o]).join(" "); };

function begin(m: Mens, nu: number) {
  const l = loopVan(m.id), aan = magMet(m); pauzeer(m, aan); if (!aan || m.gestopt) return;
  const hier = standHier(m), daar = standDaar(m), alles = l.seintje || nu >= l.volgende, geduld = nu < l.volgende && l.mis > 0;
  // Wat ik deel is veranderd: een kort seintje, de andere cloud haalt het zelf op. Nextcloud kent zo'n seintje niet en kijkt zelf.
  const vertel = !buur(m.id) && l.daar !== null && l.daar !== daar && !geduld && !!db.prepare("SELECT 1 FROM resource_shares WHERE member_id = ? AND status = 'accepted'").get(m.schaduw);
  if (!alles && (geduld || (hier === l.vanMij && !vertel && !teVertellen(m).some((t) => !teNieuw.has(t.id))))) return;
  Object.assign(l, { seintje: false, vanMij: hier, daar }); if (alles) l.volgende = nu + ELKE;
  const p = (async () => {
    try { if (vertel) await melding(m, "SHARE_CHANGED", "contact", {}); await werk(m, l, alles); l.mis = 0; }
    catch (e) {
      if (e instanceof Daar && e.weg === "mens") return daarGestopt(mens(m.id) ?? m);
      l.mis++; l.volgende = Date.now() + Math.min(60, 2 ** l.mis) * MIN; if (!(e instanceof Daar)) throw e;
    }
  })().catch((e) => console.error("andere cloud:", (e as Error).message)).finally(() => { bezig.delete(m.id); });
  bezig.set(m.id, p);
}

export function verbondenRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  for (const m of db.prepare("SELECT * FROM verbonden_mensen ORDER BY id").all() as Mens[]) {
    // Uitzetten werkt meteen, ook als er met deze cloud nog iets loopt of als er al genoeg tegelijk loopt.
    if (bezig.size >= TEGELIJK || bezig.has(m.id)) pauzeer(m, magMet(m)); else begin(m, nu);
  }
}
/** Meteen bijwerken en wachten tot het klaar is (de knop op het scherm, en de tests). */
export async function werkMensBij(id: string) {
  for (let i = 0; i < 3 && bezig.has(id); i++) await bezig.get(id);
  const m = mens(id); if (!m) return; Object.assign(loopVan(id), { seintje: true, volgende: 0, mis: 0 });
  if (!bezig.has(id)) begin(m, Date.now()); await bezig.get(id);
}
