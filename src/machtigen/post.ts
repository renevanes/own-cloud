/** Mail die iemand namens een ander verstuurt: hoe de afzender heet, of het nog mag op het moment van versturen, en wat er in het logboek komt. */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { postvak } from "../postvakken/toegang.js";
import { schrijf } from "../rollen/logboek.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { machtiging } from "./stand.js";

/** Mail die iemand zelf schreef, of een uitnodiging uit een agenda die hij bijhoudt. */
export type Soort = "mail" | "agenda";
/** Loopt dit in het postvak van een ander mens, en niet in een gedeeld postvak? */
export const isNamens = (box: number, wie: number | undefined): wie is number => wie !== undefined && wie !== box && !postvak(box);
const mag = (gever: number, wie: number, soort: Soort) => { const m = machtiging(gever, wie); return m && (soort === "mail" ? m.mail !== "nee" : m.agendas.length > 0) ? m : null; };
/** Leest `wie` de mail van dit postvak namens een ander? Alleen mogen versturen is niet genoeg. */
export const leestNamens = (box: number, wie: number) => isNamens(box, wie) && machtiging(box, wie)?.mail === "lezen";

const schoon = (s: string) => s.replace(/["\\\r\n<>]/g, "").trim();
/** `kopie`: wie verstuurt ziet de map Verzonden van de ander niet, en krijgt het bericht dus ook bij zijn eigen verzonden mail. */
export interface Namens { from: string; sender?: string; namens?: Soort; kopie?: boolean }
export function alsAfzender(box: number, wie: number | undefined, from: string, soort: Soort = "mail"): Namens {
  if (!isNamens(box, wie)) return { from };
  const m = mag(box, wie, soort), ik = getUser(wie); if (!m || !ik) throw Object.assign(new Error("Je mag niet meer namens deze persoon mailen"), { statusCode: 403 });
  const rest = { namens: soort, kopie: soort === "mail" && m.mail === "sturen" }; if (!m.zichtbaar) return { from, ...rest };
  const namens = vertaalBericht(taalVoor(box), "Namens", { los: true }).toLowerCase();
  return { from: `"${schoon(ik.name)} ${namens} ${schoon(getUser(box)?.name ?? "")}" <${/<([^<>]+)>/.exec(from)?.[1] ?? from}>`, sender: ik.address || undefined, ...rest };
}

const GESTOPT = "Dit bericht is niet verstuurd: het mag niet meer namens deze persoon";
/** Vlak voor het versturen, want een bericht kan dagen klaarstaan. Geeft true als het niet meer mocht en dus blijft liggen. */
export function magNietMeer(bericht: string, box: number, i: { by?: number; namens?: Soort }): boolean {
  if (!i.namens || i.by === undefined || mag(box, i.by, i.namens)) return false;
  houTegen(bericht); return true;
}
function houTegen(bericht: string) {
  const nu = Date.now();
  db.prepare("UPDATE mail_delivery SET status='failed', error=?, updated=? WHERE outbox_id=? AND status IN ('pending','retry')").run(GESTOPT, nu, bericht);
  db.prepare("UPDATE mail_outbox SET status='failed', updated=? WHERE id=?").run(nu, bericht);
}
/** Als het stopt: wat nog klaarstond gaat niet meer weg. Geeft terug hoeveel dat er waren. */
export function houAllesTegen(gever: number, wie: number): number {
  const ids = db.prepare("SELECT id FROM mail_outbox WHERE user_id=? AND status IN ('queued','retry') AND json_extract(mail,'$.by')=? AND json_extract(mail,'$.namens') IS NOT NULL").pluck().all(gever, wie) as string[];
  ids.forEach(houTegen); return ids.length;
}
/** Wie namens een ander schrijft, ziet in diens postvak uit alleen zijn eigen berichten. Achter een vraag over mail_outbox. */
export const alleenEigen = (box: number, wie: number) => (isNamens(box, wie) ? ` AND json_extract(mail,'$.by')=${Number(wie)}` : "");

/** Eén regel in het logboek per bericht. Aan wie of waarover staat er niet bij. */
export const noteerMail = (box: number, wie: number) => schrijf(wie, { soort: "namens-mail", over: box });
/** Iemand kijkt in de mail van een ander: hooguit één regel per dag. */
export function noteerLezen(box: number, wie: number, nu = Date.now()) {
  if (!runtime.isLeader() || !isNamens(box, wie)) return;
  if (db.prepare("UPDATE machtigingen SET gezien=? WHERE user_id=? AND wie=? AND gezien < ?").run(nu, box, wie, new Date(nu).setHours(0, 0, 0, 0)).changes) schrijf(wie, { soort: "namens-lezen", over: box }, nu);
}
