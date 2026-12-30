/**
 * Een domein kan zeggen: bezorg mail aan ons alleen over een versleutelde verbinding, bij deze mailservers en met een certificaat dat klopt
 * (MTA-STS, RFC 8461). Bij wie dat vraagt houdt je cloud zich daaraan, ook als "Mail alleen versleuteld versturen" uit staat. Zo kan niemand
 * onderweg de versleuteling weghalen of de mail naar een andere server sturen.
 *
 * Wat een domein vraagt onthouden we zolang het zegt. Haalt iemand het antwoord daarna weg, dan geldt het nog. Staat de ander nog op proef
 * ("testing"), of is er niets te vinden, dan gaat de mail gewoon weg zoals altijd.
 */
import dns from "node:dns";
import { getPolicy, validateMx } from "mailauth/lib/mta-sts.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { STS_FEATURE } from "../mailklaar/beleid.js";
import { privateIp } from "../net.js";

type Uitkomst = Awaited<ReturnType<typeof getPolicy>>;
export type Beleid = Uitkomst["policy"];

const dnsVraag = new dns.promises.Resolver({ timeout: 4000, tries: 2 });
/** De ander bepaalt waar zijn beleid staat, dus een adres in je eigen netwerk telt niet mee. */
async function zoek(naam: string, soort: string): Promise<any> {
  const uit = await dnsVraag.resolve(naam, soort as "TXT") as unknown;
  if (soort !== "A" && soort !== "AAAA") return uit;
  const goed = (uit as string[]).filter((ip) => !privateIp(ip));
  if (!goed.length) throw Object.assign(new Error("Dit adres staat niet op internet"), { code: "ENOTFOUND" });
  return goed;
}
/** Te vervangen in tests. */
export const beleidHaler = { haal: (domein: string, bekend?: Beleid): Promise<Uitkomst> => getPolicy(domein, bekend, { resolver: zoek, strict: true, timeout: 20_000 }) };

const bekend = (domein: string): Beleid | undefined => {
  const r = db.prepare("SELECT beleid FROM mail_eisen WHERE domein=? AND tot>?").pluck().get(domein, Date.now()) as string | undefined;
  try { return r ? JSON.parse(r) as Beleid : undefined; } catch { return undefined; }
};
function onthoud(domein: string, b: Beleid) {
  const tot = b.expires ? new Date(b.expires).getTime() : 0, { error: _fout, ...rest } = b;
  if (!tot || !runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing(STS_FEATURE)) return;
  db.prepare("INSERT INTO mail_eisen (domein, beleid, tot) VALUES (?,?,?) ON CONFLICT(domein) DO UPDATE SET beleid=excluded.beleid, tot=excluded.tot").run(domein, JSON.stringify(rest), tot);
}

/** Eist dit domein een veilige verbinding, dan welke mailservers mogen. Anders null. */
export async function eisVan(domein: string): Promise<{ mag(host: string): boolean } | null> {
  const oud = bekend(domein), { policy, status } = await beleidHaler.haal(domein, oud).catch(() => ({ policy: oud, status: "errored" as const }));
  if (!policy) return null;
  // Ook een mislukte poging onthouden we even, anders vragen we het bij elk bericht opnieuw.
  if (status === "found" || (status === "errored" && JSON.stringify(policy) !== JSON.stringify(oud))) onthoud(domein, policy);
  return policy.mode === "enforce" ? { mag: (host) => validateMx(host, policy).valid } : null;
}
/** Zeker niet verstuurd, dus later opnieuw: misschien is het dan opgelost, of vraagt de ander iets anders. */
export const nietVeilig = (domein: string) => Object.assign(new Error(`${domein} wil alleen mail over een veilige verbinding, en die lukt nu niet. Je cloud probeert het later opnieuw.`), { notSent: true });

/** Wat niet meer geldt, kan weg. */
export function ruimEisen(nu = Date.now()) { if (runtime.isLeader() && !runtime.featuresBlocked()) db.prepare("DELETE FROM mail_eisen WHERE tot<?").run(nu); }
