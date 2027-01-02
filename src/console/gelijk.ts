/**
 * De kluis en de draaiende cloud gelijk houden, allebei de kanten op. Je koppelt een opslag in de app, of verandert iets in Beheer: daarna weten ze het
 * allebei. Zo staat in de kluis altijd wat je nodig hebt om verder te gaan als de cloud er niet meer is, en draait een kluis die een tijd dicht was
 * nooit terug wat er intussen veranderde. Hoe dat samengaat staat in cluster/beheerstand.ts.
 *
 * Antwoordt de cloud niet, dan kijken we in de kopie die hij in elke opslagplaats bijhoudt (cluster/beheerkopie.ts).
 */
import { adminProof, clusterStatus, consoleSettings, kluisVan, recoverAdminConfig } from "../cluster/admin.js";
import { afdruk, anders, beheerUit, delenVan, maakBasis, standVan, voegSamen, type Beheer } from "../cluster/beheerstand.js";
import { keysFor, type ClusterConfig } from "../cluster/config.js";
import { openJson } from "../cluster/crypto.js";
import { rpc } from "../cluster/transport.js";
import type { AdminConfig } from "./vault.js";

/** Hoe het er in de cloud voor staat; null bij een cloud die nog een oudere versie draait. */
async function vraagStand(c: ClusterConfig, url: string): Promise<{ at: number; beheer: Beheer } | null> {
  const vraag = { at: Date.now() };
  const r = await rpc<{ ok: boolean; inhoud?: string }>(keysFor(c).cluster, url, { type: "beheerStand", vraag, proof: adminProof(c.masterKey!, vraag) }, 8000)
    .catch((e) => { if (/Onbekend bericht/.test((e as Error).message)) return null; throw e; });
  if (!r) return null;
  if (!r.ok || !r.inhoud) throw new Error("De cloud geeft zijn instellingen nu niet");
  return openJson(keysFor(c).manifest!, Buffer.from(r.inhoud, "base64"), "beheerstand");
}

/**
 * Haalt op wat er in de cloud veranderde en geeft door wat er in de kluis veranderde. Past `c` aan; de aanroeper bewaart. True als de cloud nu alles heeft.
 * Verandert de cloud net terwijl we bezig zijn, dan kijken we opnieuw.
 */
export async function pushAdminConfig(c: AdminConfig, defaultDienst = "", leaderUrl?: string): Promise<boolean> {
  const url = leaderUrl ?? (await clusterStatus(c)).leaderUrl;
  if (!url) return false;
  const stuur = (update: unknown) => rpc<{ ok: boolean; veranderd?: boolean }>(keysFor(c).cluster, url, { type: "adminConfig", update, proof: adminProof(c.masterKey!, update) }, 8000);
  for (let keer = 0; keer < 3; keer++) {
    const daar = await vraagStand(c, url), settings = consoleSettings(c, defaultDienst), toen = delenVan(beheerUit(c));
    if (!daar) return (await stuur({ ...beheerUit(c), policy: undefined, placement: c.policy.placement, settings })).ok;
    const b = voegSamen(c.console.gelijk?.delen ?? null, c, daar.beheer), nieuw = anders(settings, c.console.gelijk);
    if (standVan(b) !== standVan(daar.beheer) || Object.keys(nieuw).length) {
      // De plaatsing staat er twee keer in: een server die nog een oudere versie draait leest alleen de losse.
      const r = await stuur({ ...b, placement: b.policy.placement, settings: nieuw, basis: standVan(daar.beheer) });
      if (r.veranderd) continue;
      if (!r.ok) return false;
    }
    // Veranderde er in de kluis nog iets terwijl we wachtten, dan blijft dat staan; de volgende keer gaat het mee.
    Object.assign(c, voegSamen(toen, c, b));
    c.console.gelijk = maakBasis(b, settings, daar.at);
    return true;
  }
  return false;
}

/** Vanaf nu zijn ze gelijk: de cloud is net gestart met precies wat er in de kluis staat. */
export const netGestart = (c: AdminConfig, defaultDienst = "", at = Date.now()) => { c.console.gelijk = maakBasis(beheerUit(c), consoleSettings(c, defaultDienst), at); };
/**
 * Een kluis van vóór dit gelijk houden: dan telt wat er bij het openen in stond als de vorige keer. Zonder dat zou de eerste wijziging die je daarna maakt
 * niet van een oude keuze te onderscheiden zijn, en won de cloud. Dus aanroepen vóórdat een scherm iets verandert.
 */
export const zorgBasis = (c: AdminConfig | null | undefined, defaultDienst = "") => { if (c?.console?.techniek) return; if (c?.console?.done && !c.console.gelijk) netGestart(c, defaultDienst, 0); };

/** Hetzelfde uit een kopie in de opslag, als die nieuwer is dan wat de kluis weet. Wat alleen in de kluis veranderde blijft staan, en gaat mee zodra er weer een cloud is. */
export function neemKopie(c: AdminConfig, kopie: AdminConfig): boolean {
  const k = kopie.console?.gelijk, was = c.console.gelijk;
  if (!k || (was && was.at >= k.at)) return false;
  Object.assign(c, voegSamen(was?.delen ?? null, c, kopie));
  for (const n of ["mailRelay", "spfExtra", "alertEmail"] as const) if (!was || !(NAAM[n] in anders(consoleSettings(c), was))) c.console[n] = kopie.console[n];
  c.console.gelijk = { ...k, delen: delenVan(beheerUit(kopie)) };
  return true;
}
const NAAM = { mailRelay: "mail_relay", spfExtra: "spf_extra", alertEmail: "alert_email" };

/** Alle kopieën die je kluis kent, de nieuwste eerst. Een opslag die niet antwoordt telt niet mee. */
export async function kopieen(c: AdminConfig): Promise<AdminConfig[]> {
  const l = await Promise.all(c.stores.map((s) => recoverAdminConfig(c.masterKey!, s).catch(() => null))) as (AdminConfig | null)[];
  return l.filter((x) => !!x).sort((a, b) => (b.console?.gelijk?.at ?? 0) - (a.console?.gelijk?.at ?? 0));
}

/** Wat er het laatst in de cloud stond, ook als hij niet antwoordt of weg is. */
export async function uitKopie(c: AdminConfig) { const l = await kopieen(c); return !!l[0] && neemKopie(c, l[0]); }
/** Staat er iets in de kluis dat de cloud nog niet heeft? */
export const nogDoorgeven = (c: AdminConfig) => !!c.console.gelijk && standVan(beheerUit(c)) !== afdruk(c.console.gelijk.delen);

/**
 * Maakte je op een ander toestel later een nieuw herstelblad? Dan mag dit toestel de kluis in de opslag niet overschrijven, want dan past dat blad er niet
 * meer op. Ook niet als dit toestel zijn eigen blad nog niet heeft laten bevestigen.
 */
export const bladElders = (c: AdminConfig, l: AdminConfig[]) => {
  const h = c.console.herstel, laatste = l.map((k) => k.console?.kluisVan).filter((v) => !!v).sort((a, b) => b.at - a.at)[0];
  return !!laatste && (!h || (laatste.id !== kluisVan(h).id && (laatste.at > h.at || !c.console.keyConfirmed)));
};
