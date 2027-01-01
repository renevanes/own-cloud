/**
 * De eigen kluis van het technisch beheer: minder dan de volle kluis van de eigenaar. Standaard staat dit uit. Zet de eigenaar het
 * apart aan, dan kan wie het technisch beheer doet de cloud weer laten draaien, zonder de hoofdsleutel, zonder het herstelblad en
 * zonder de sterke sleutels van aanbieders. Die kluis opent geen mail en geen bestanden.
 *
 *   techniek_kluis       "1" als de eigenaar het aanzette
 *   techniek_kluis_gen   gaat omhoog als het uit gaat, zodat een oude kluis niet meer werkt
 *   techniek_kluis_wie   per persoon de vingerafdruk van zijn sleutel: { [id]: hash }
 */
import crypto from "node:crypto";
import { beheerd, LEVEND } from "../cluster/clouds.js";
import { DEFAULT_POLICY } from "../cluster/config.js";
import type { ClusterService } from "../cluster/service.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting } from "../db.js";
import { OWNER_ID } from "../users.js";
import { lees, technici, technisch } from "./stand.js";

export const TECHNIEK_KLUIS_FEATURE = "techniek-kluis-v1";
FEATURES.push(TECHNIEK_KLUIS_FEATURE);

export const GELDIG_MS = 10 * 60_000;
const POGINGEN = 5, TEKENS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", LANG = 10;
const hash = (x: string) => crypto.createHash("sha256").update(x).digest("hex");
const maakCode = () => Array.from({ length: LANG }, () => TEKENS[crypto.randomInt(TEKENS.length)]).join("");
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

export const kluisAan = () => getSetting("techniek_kluis") === "1";
export const kluisGen = () => { const n = Number(getSetting("techniek_kluis_gen")); return Number.isInteger(n) && n > 0 ? n : 1; };
const wieHashes = () => lees<Record<string, string>>("techniek_kluis_wie", {});
const zetWie = (w: Record<string, string>) => setSetting("techniek_kluis_wie", JSON.stringify(w));

export const kluisDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TECHNIEK_KLUIS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan daarna." : null);

/** Mag deze persoon nu een eigen kluis hebben? De eigenaar nooit: die houdt de volle kluis. */
export const magKluis = (id: number) => kluisAan() && id !== OWNER_ID && technisch(id);

export function zetKluisAan(aan: boolean) {
  if (aan === kluisAan()) return;
  if (aan) { setSetting("techniek_kluis", "1"); return; }
  setSetting("techniek_kluis", "");
  setSetting("techniek_kluis_gen", String(kluisGen() + 1));
  zetWie({});
  open.clear();
}

/** Deze persoon doet het technisch beheer niet meer: zijn kluis werkt daarna niet meer. */
export function trekKluisIn(id: number) {
  const w = wieHashes();
  if (!(String(id) in w)) return;
  delete w[String(id)];
  zetWie(w);
  open.delete(id);
}

/** Wie de rol kwijt is, raakt ook de kluis kwijt. */
export function kluisRonde() {
  if (!kluisAan()) return;
  const mag = new Set(technici()), w = wieHashes();
  let anders = false;
  for (const id of Object.keys(w)) if (!mag.has(Number(id))) { delete w[id]; open.delete(Number(id)); anders = true; }
  if (anders) zetWie(w);
}

export interface TechniekKluis {
  wie: number;
  gen: number;
  token: string;
  adres: string;
  servers: { id: string; naam: string; provider: string; serverId: string | null; apiUrl: string | null }[];
  beheerd: boolean;
}

export interface BeperkteKluis {
  cluster: string;
  nodeId: string;
  kind: "data";
  advertise: { clusterUrl: string };
  seeds: [];
  clusterPort: number;
  domain?: string;
  stores: [];
  providers: Record<string, Record<string, string>>;
  dns: [];
  image: Record<string, never>;
  appEnv: Record<string, never>;
  policy: typeof DEFAULT_POLICY;
  console: { step: string; done: boolean; keyConfirmed: boolean; techniek: TechniekKluis };
}

/** Wat er in de beperkte kluis komt: servers opnieuw starten, verder niets van de volle kluis. */
export function beperkteKluis(svc: ClusterService, wie: number, token: string, adres: string): BeperkteKluis {
  const vast = beheerd(svc);
  return {
    cluster: svc.cfg.cluster, nodeId: "techniek", kind: "data", advertise: { clusterUrl: "" }, seeds: [],
    clusterPort: svc.cfg.clusterPort ?? 7946, ...(svc.cfg.domain ? { domain: svc.cfg.domain } : {}),
    stores: [], providers: vast ? {} : { ...svc.cfg.providers }, dns: [], image: {}, appEnv: {},
    policy: { ...DEFAULT_POLICY, ...svc.policy() },
    console: {
      step: "klaar", done: true, keyConfirmed: true,
      techniek: {
        wie, gen: kluisGen(), token, adres, beheerd: vast,
        servers: svc.nodes(LEVEND).map((n) => ({ id: n.id, naam: n.name || n.id, provider: n.provider, serverId: n.server_id, apiUrl: n.api_url })),
      },
    },
  };
}

const open = new Map<number, { hash: string; tot: number; mis: number; gen: number }>();

export function maakKluisCode(wie: number) {
  if (!magKluis(wie)) throw fout(403, kluisAan() ? "Het technisch beheer van deze cloud is niet aan jou gegeven." : "De eigenaar heeft dit nog niet aangezet.");
  const dicht = kluisDicht();
  if (dicht) throw fout(503, dicht);
  const code = maakCode();
  open.set(wie, { hash: hash(code), tot: Date.now() + GELDIG_MS, mis: 0, gen: kluisGen() });
  return { code: `${code.slice(0, 5)}-${code.slice(5)}`, tot: Date.now() + GELDIG_MS };
}

export function wisselKluisCode(svc: ClusterService | null, ruw: string, adres: string): BeperkteKluis {
  const code = ruw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const nu = Date.now();
  let wie = 0, rij: { hash: string; tot: number; mis: number; gen: number } | undefined;
  for (const [id, o] of open) if (o.tot > nu && crypto.timingSafeEqual(Buffer.from(o.hash), Buffer.from(hash(code)))) { wie = id; rij = o; break; }
  if (!svc?.db || !rij || !magKluis(wie) || rij.gen !== kluisGen()) {
    for (const [id, o] of open) if (o.tot <= nu || ++o.mis >= POGINGEN) open.delete(id);
    throw fout(400, "Deze code klopt niet of is verlopen. Maak in je cloud een nieuwe.");
  }
  open.delete(wie);
  const token = crypto.randomBytes(24).toString("hex");
  zetWie({ ...wieHashes(), [String(wie)]: hash(token) });
  return beperkteKluis(svc, wie, token, adres);
}

/** Werkt deze kluis nog? Nee als de eigenaar het uitzette, de rol weg is, of er een nieuwere kluis is gemaakt. */
export function kluisGeldig(wie: number, token: string, gen: number) {
  if (!magKluis(wie) || gen !== kluisGen()) return false;
  const goed = wieHashes()[String(wie)];
  if (!goed || typeof token !== "string" || token.length !== 48) return false;
  try { return crypto.timingSafeEqual(Buffer.from(goed), Buffer.from(hash(token))); } catch { return false; }
}
