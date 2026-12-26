// taal: niet vertalen (alleen voor het logboek van de server)
/**
 * Het tijdelijke pasje van GitHub. Elke taak op GitHub kan een bewijs krijgen dat zegt welke repository, welk bestand en welke branch hem
 * startte, ondertekend door GitHub en een paar minuten geldig (OpenID Connect). Zo is er geen wachtwoord in GitHub nodig.
 * Alleen de workflow "Mijn cloud" van de gekozen repository, met de hand gestart vanaf main, en alleen voor deze ene cloud (`aud`).
 * https://docs.github.com/en/actions/reference/security/oidc
 */
import crypto from "node:crypto";
import { grens } from "../grens.js";

export interface Repo { repo: string; id: string }
export const uitgever = () => process.env.EIGEN_GITHUB_PAS || "https://token.actions.githubusercontent.com"; // anders alleen in tests
export const publiek = (domein: string) => `eigen-cloud:${domein.toLowerCase()}`;
const BESTAND = ".github/workflows/mijn-cloud.yml", TAK = "refs/heads/main", SPELING = 60;

type Jwk = crypto.webcrypto.JsonWebKey & { kid?: string };
let sleutels: Jwk[] = [], gehaald = 0;
/** GitHub wisselt zijn sleutels af en toe. Een onbekende sleutel is dus reden om opnieuw te kijken, maar hooguit eens per minuut. */
async function sleutel(kid: string, nu: number) {
  const zoek = () => sleutels.find((k) => k.kid === kid && k.kty === "RSA");
  if ((!zoek() || nu - gehaald > 24 * 3600_000) && nu - gehaald > 60_000) {
    gehaald = nu;
    const r = await fetch(`${uitgever()}/.well-known/jwks`, { signal: grens(10_000), redirect: "error" });
    if (!r.ok) throw new Error(`GitHub antwoordt ${r.status}`);
    const l = ((await r.json()) as { keys?: Jwk[] }).keys;
    if (Array.isArray(l)) sleutels = l;
  }
  return zoek();
}
/** Alleen voor tests. */
export const vergeetSleutels = () => { sleutels = []; gehaald = 0; gezien.clear(); };

/** Elk pasje werkt per handeling één keer; ouder dan zijn geldigheid hoeven we het niet te onthouden. */
const gezien = new Map<string, number>();
const deel = (s: string) => { const j: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8")); return (j && typeof j === "object" ? j : {}) as Record<string, unknown>; };

/** Geeft null als het pasje klopt, en anders waarom niet (voor het eigen logboek, niet voor de vrager). */
export async function keurPasje(token: unknown, o: { mag: Repo; domein: string }, ms = Date.now()): Promise<string | null> {
  if (typeof token !== "string" || token.length > 8192) return "geen pasje";
  const d = token.split(".");
  if (d.length !== 3) return "geen pasje";
  let kop: Record<string, unknown>, c: Record<string, unknown>;
  try { kop = deel(d[0]); c = deel(d[1]); } catch { return "geen pasje"; }
  if (kop.alg !== "RS256" || typeof kop.kid !== "string") return "andere ondertekening";
  // Eerst wat zonder netwerk kan: een willekeurige bezoeker laat ons dan nooit iets ophalen.
  const nu = ms / 1000;
  if (c.iss !== uitgever()) return "andere uitgever";
  if (c.aud !== publiek(o.domein)) return "voor een andere cloud";
  if (typeof c.exp !== "number" || typeof c.iat !== "number" || c.exp <= nu || c.iat > nu + SPELING || nu - c.iat > 3600 || (typeof c.nbf === "number" && c.nbf > nu + SPELING)) return "verlopen";
  if (c.repository !== o.mag.repo || String(c.repository_id) !== o.mag.id) return "andere repository";
  if (c.ref !== TAK || c.workflow_ref !== `${o.mag.repo}/${BESTAND}@${TAK}` || c.job_workflow_ref !== c.workflow_ref) return "ander bestand of andere branch";
  if (c.event_name !== "workflow_dispatch") return "niet met de hand gestart";
  if (typeof c.jti !== "string" || !c.jti) return "zonder nummer";
  const k = await sleutel(kop.kid, ms);
  if (!k || !crypto.verify("sha256", Buffer.from(`${d[0]}.${d[1]}`), crypto.createPublicKey({ key: k as object, format: "jwk" }), Buffer.from(d[2], "base64url"))) return "handtekening klopt niet";
  for (const [j, tot] of gezien) if (tot < ms) gezien.delete(j);
  if (gezien.has(c.jti)) return "al gebruikt";
  gezien.set(c.jti, (c.exp + SPELING) * 1000);
  return null;
}
