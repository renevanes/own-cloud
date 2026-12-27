/**
 * Wie en wat er bij het bedrijf is: mensen, gedeelde postvakken en gedeelde schijven, met een voorstel waar het hier terechtkomt. Er wordt nog
 * niets opgehaald.
 *   https://learn.microsoft.com/en-us/graph/api/user-list
 *   https://learn.microsoft.com/en-us/graph/api/site-list
 */
import { db } from "../db.js";
import { adem } from "../druk.js";
import { DaarWeg, Later } from "../gdrive/lezer.js";
import type { Koppeling } from "../koppelingen/basis.js";
import { listUsers } from "../users.js";
import { alles, bestaat, Niet, samen, WIE } from "./graph.js";
import type { Recht } from "./rechten.js";
import { mensenVan, zetOver, type Over } from "./stand.js";
import { vergeet } from "./toegang.js";

interface Account { id: string; displayName?: string; mail?: string | null; accountEnabled?: boolean; userType?: string | null }
interface Site { id: string; displayName?: string; name?: string; webUrl?: string; isPersonalSite?: boolean }
interface Bibliotheek { id: string; name?: string; driveType?: string; quota?: { used?: number }; owner?: { group?: { id?: string } } }
const MAX_MENSEN = 2000, MAX_SITES = 1000;
/** Zo heet de eerste bibliotheek van een site; dan zegt de naam van de site genoeg. */
const GEWOON = /^(?:documents|documenten|gedeelde documenten|shared documents)$/i;

/** Iemand met hetzelfde adres hoort al bij die persoon. Wie daar niet kan inloggen, komt pas mee als de eigenaar dat kiest. */
function voorstel(a: { adres: string; uit: boolean }, er: ReturnType<typeof listUsers>): { doel: string; user: number | null; lokaal: string } {
  const lokaal = a.adres.split("@")[0], zelfde = er.find((u) => u.address === a.adres) ?? er.find((u) => u.localpart === lokaal);
  return a.uit ? { doel: "niet", user: null, lokaal } : zelfde ? { doel: "bestaand", user: zelfde.id, lokaal } : { doel: "nieuw", user: null, lokaal };
}
async function leesMensen(o: Over, k: Koppeling) {
  const er = listUsers(), bezet = new Set(mensenVan(o.koppeling_id).map((m) => m.user_id));
  const zet = db.prepare(`INSERT INTO bedrijf_over_mens (koppeling_id, extern, naam, adres, uit, doel, lokaal, user_id) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(koppeling_id, extern) DO UPDATE SET naam = excluded.naam, adres = excluded.adres, uit = excluded.uit`);
  const lijst = (await alles<Account>(k, "/users?$select=id,displayName,mail,accountEnabled,userType&$top=999", MAX_MENSEN * 3)).filter((a) => a.userType !== "Guest" && /^[^@\s]+@[^@\s]+$/.test(a.mail ?? "")).slice(0, MAX_MENSEN);
  db.transaction(() => {
    for (const a of lijst) {
      const adres = a.mail!.toLowerCase(), uit = a.accountEnabled === false, v = voorstel({ adres, uit }, er), dubbel = v.user !== null && bezet.has(v.user);
      if (v.user !== null && !dubbel) bezet.add(v.user);
      zet.run(o.koppeling_id, a.id, (a.displayName || adres).slice(0, 120), adres, uit ? 1 : 0, dubbel ? "niet" : v.doel, v.lokaal, dubbel ? null : v.user);
    }
  })();
}
async function leesSchijven(o: Over, k: Koppeling) {
  const sites = (await alles<Site>(k, "/sites?$select=id,displayName,name,webUrl,isPersonalSite&$top=200", MAX_SITES)).filter((s) => !s.isPersonalSite && !/-my\.sharepoint\./i.test(s.webUrl ?? "")).slice(0, MAX_SITES);
  const zet = db.prepare("INSERT INTO bedrijf_over_schijf (koppeling_id, extern, naam, grootte, leden) VALUES (?,?,?,?,?) ON CONFLICT(koppeling_id, extern) DO UPDATE SET naam = excluded.naam, grootte = excluded.grootte, leden = excluded.leden");
  const groepen = new Map<string, Promise<string[]>>();
  /** Wie er bij het team zit. Weten we het niet, dan zegt de lijst niets en kiest de eigenaar zelf. */
  const leden = (id?: string) => {
    if (!id) return []; let l = groepen.get(id);
    if (!l) groepen.set(id, l = alles<{ id: string }>(k, `/groups/${encodeURIComponent(id)}/members?$select=id&$top=999`, 2000).then((x) => x.map((m) => m.id)).catch((e) => { if (e instanceof Niet || e instanceof DaarWeg) return []; throw e; }));
    return l;
  };
  for (let i = 0; i < sites.length; i += 12) { await samen(sites.slice(i, i + 12), eenSite); await adem(); }
  async function eenSite(s: Site) {
    let l: Bibliotheek[]; try { l = await alles<Bibliotheek>(k, `/sites/${encodeURIComponent(s.id).replaceAll("%2C", ",")}/drives?$select=id,name,driveType,quota,owner`, 200); } catch (e) { if (e instanceof Niet || e instanceof DaarWeg) return; throw e; }
    for (const d of l) if (d.driveType === "documentLibrary" && d.quota?.used !== 0) {
      const site = (s.displayName || s.name || "").trim(), naam = !site ? d.name ?? "Documenten" : GEWOON.test(d.name ?? "") ? site : `${site}, ${d.name}`;
      zet.run(o.koppeling_id, d.id, naam.slice(0, 120), d.quota?.used ?? 0, JSON.stringify(await leden(d.owner?.group?.id)));
    }
  }
}
/** Zo heet het bedrijf op het scherm: het domein dat de meeste mensen gebruiken. */
const meeste = (o: Over) => (db.prepare("SELECT substr(adres, instr(adres, '@') + 1) AS d FROM bedrijf_over_mens WHERE koppeling_id = ? GROUP BY d ORDER BY COUNT(*) DESC, d LIMIT 1").pluck().get(o.koppeling_id) as string | undefined) ?? "Microsoft 365";
/** Waar gaf Microsoft geen toestemming voor? Dat proberen we bij één postvak. */
async function watMist(o: Over, k: Koppeling): Promise<Recht[]> {
  const mist: Recht[] = [], kijk = async (recht: Recht, pad: string) => { if (await bestaat(k, pad) === "mag niet") mist.push(recht); };
  const proef = mensenVan(o.koppeling_id, "AND uit=0 ORDER BY id LIMIT 10");
  for (const m of proef) {
    const wie = `/users/${encodeURIComponent(m.extern)}`; if (await bestaat(k, `${wie}/mailFolders/inbox?$select=id`) !== "ja" && m !== proef.at(-1)) continue;
    await kijk("Mail.Read", `${wie}/mailFolders/inbox?$select=id`); await kijk("Calendars.Read", `${wie}/calendars?$top=1&$select=id`); await kijk("Contacts.Read", `${wie}/contacts?$top=1&$select=id`); await kijk("Tasks.Read.All", `${wie}/todo/lists`); break;
  }
  return mist;
}
/** `net`: het akkoord is van zojuist. Weigert Microsoft dan iets, dan is dat meestal nog niet overal doorgekomen. */
export async function lees(o: Over, k: Koppeling, net: boolean): Promise<void> {
  const mist: Recht[] = [];
  try { await leesMensen(o, k); } catch (e) { if (!(e instanceof Niet)) throw e; mist.push("User.Read.All"); }
  if (!mist.length) mist.push(...await watMist(o, k));
  try { await leesSchijven(o, k); } catch (e) { if (!(e instanceof Niet)) throw e; mist.push("Sites.Read.All"); }
  if (net && mist.length) { vergeet(o.koppeling_id); throw new Later(20, WIE); }
  zetOver(o.koppeling_id, { naam: meeste(o), mist: JSON.stringify(mist), gelezen: Date.now(), ...(o.stand === "lezen" ? { stand: "kiezen" as const } : {}) });
}
