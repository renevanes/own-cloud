/**
 * Iets delen tot een einddatum, zoals een map voor een accountant. De datum staat naast de deling, met een persoon of met een groep
 * (dan is het id "groep:…"). Elke minuut stopt wat voorbij is, op dezelfde manier als wanneer je zelf op stoppen drukt.
 */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { groep, ledenVan } from "../groepen/index.js";
import { delingVan } from "../groepen/delen.js";
import { meld } from "../meldingen/index.js";
import { stopEen } from "../sharing.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";

export const EINDE_FEATURE = "deling-einde-v1";
/** Waarom een einddatum nu niet kan, of null. Een oudere server zou hem overslaan, en dan stopt het delen nooit. */
export const eindeMis = (tot: number | null | undefined, nu = Date.now()) => (!tot ? null
  : tot <= nu ? "Kies een einddatum die nog komt"
    : runtime.featureMissing(EINDE_FEATURE) ? "Je servers worden nog bijgewerkt. Een einddatum kiezen kan daarna." : null);

export function zetEinde(deling: string, tot: number | null | undefined) {
  if (tot) db.prepare("INSERT INTO deling_einde (deling_id, tot) VALUES (?,?) ON CONFLICT(deling_id) DO UPDATE SET tot=excluded.tot").run(deling, tot);
  else db.prepare("DELETE FROM deling_einde WHERE deling_id=?").run(deling);
}
/** Per deling wanneer hij stopt. */
export const eindes = () => new Map((db.prepare("SELECT deling_id, tot FROM deling_einde").all() as { deling_id: string; tot: number }[]).map((r) => [r.deling_id, r.tot]));

export function eindeRonde(nu = Date.now()) {
  if (!runtime.isLeader() || runtime.featuresBlocked()) return;
  for (const [id, tot] of eindes()) {
    const deling = delingVan(id), los = db.prepare("SELECT owner_id, member_id FROM resource_shares WHERE id=?").get(id) as { owner_id: number; member_id: number } | undefined;
    if ((deling || los) && tot > nu) continue;
    db.transaction(() => { if (deling || los) stopEen(id); zetEinde(id, null); })();
    if (!deling && !los) continue; // eerder al gestopt
    const van = (deling ?? los)!.owner_id, met = getUser(deling ? deling.groep_id : los!.member_id)?.name ?? "";
    // Was het van een groep, dan horen de beheerders van die groep het.
    for (const wie of groep(van) ? ledenVan(van).filter((l) => l.beheer).map((l) => l.id) : [van])
      meld(wie, "delen.ingetrokken", { titel: vertaalBericht(taalVoor(wie), `Delen met ${met} is gestopt`), vertaald: true, tekst: vertaalBericht(taalVoor(wie), "De einddatum die je koos is voorbij.", { los: true }), link: "instellingen/delen" });
  }
}
