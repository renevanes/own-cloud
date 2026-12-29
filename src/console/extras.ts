/**
 * Alles regelen vanuit de console, zonder zelf accounts aan te maken:
 *  - gratis: een deSEC-account (open source, non-profit, Berlijn) met desgewenst een gratis naam.dedyn.io;
 *  - betaald: de Eigen Cloud Dienst (src/broker), die domein, servers, opslag en mail-relay centraal regelt.
 */
import crypto from "node:crypto";
import type { AdminConfig } from "./vault.js";
import { DEFAULT_POLICY, type Placement } from "../cluster/config.js";
import { temRecords, subnameOf } from "../tem.js";
import { scwApi } from "../cluster/providers.js";
import { grens } from "../grens.js";
import * as meegeleverd from "./meegeleverd.js";

export const DESEC_URL = () => (process.env.EIGEN_DESEC_URL ?? "https://desec.io/api/v1").replace(/\/$/, "");
/** Uit EIGEN_DIENST_URL, anders uit het bestand DIENST_URL in de repository (eerste regel zonder #). */
export const DIENST_URL = () => (process.env.EIGEN_DIENST_URL || dienstFromFile()).replace(/\/$/, "");
let dienstFile: string | null = null;
function dienstFromFile() {
  dienstFile ??= meegeleverd.dienstUrl().split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#")) ?? "";
  return dienstFile;
}

async function json(r: Response) {
  const t = await r.text();
  try { return t ? JSON.parse(t) : null; } catch { return { error: t.slice(0, 200) }; }
}

/** Foutmelding van deSEC leesbaar maken ({"captcha": ["…"]} of {"detail": "…"}). */
export function desecError(j: unknown): string {
  if (!j || typeof j !== "object") return "onbekende fout";
  const o = j as Record<string, unknown>;
  if (o.captcha) return "De tekens uit het plaatje kloppen niet. Probeer het met een nieuw plaatje.";
  if (o.email) return `E-mailadres: ${[o.email].flat().join(" ")}`;
  if (o.domain) return `Naam: ${[o.domain].flat().join(" ")}`;
  if (typeof o.detail === "string") return o.detail;
  return JSON.stringify(j).slice(0, 200);
}

// ───────── deSEC ─────────

export async function desecCaptcha() {
  const r = await fetch(`${DESEC_URL()}/captcha/`, { signal: grens(), method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const j = await json(r);
  if (!r.ok || !j?.id) throw new Error(`deSEC is niet bereikbaar (${r.status})`);
  return { id: j.id as string, challenge: j.challenge as string, kind: (j.kind as string) ?? "image" };
}

export async function desecRegister(c: AdminConfig, b: { captchaId: string; solution: string; email?: string }) {
  const email = (b.email || c.console.alertEmail || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw new Error("Vul een e-mailadres in voor je deSEC-account");
  if (email.endsWith("@" + c.domain)) throw new Error("Gebruik een adres buiten je nieuwe domein; dat bestaat nog niet");
  const password = crypto.randomBytes(18).toString("base64url");
  const body: Record<string, unknown> = { email, password, captcha: { id: b.captchaId, solution: (b.solution ?? "").trim() }, outreach_preference: false };
  if (c.domain?.endsWith(".dedyn.io")) body.domain = c.domain;
  const r = await fetch(`${DESEC_URL()}/auth/`, { signal: grens(), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (r.status !== 202 && !r.ok) throw new Error(desecError(await json(r)));
  c.console.desec = { email, password, at: Date.now() };
  if (!c.console.alertEmail) c.console.alertEmail = email; // nog geen meldadres: dit adres werkt, dus meldingen gaan hierheen
  return { ok: true, email };
}

/**
 * Na het klikken op de bevestigingslink: inloggen en een blijvend token maken. null = nog niet bevestigd.
 * (Inlogtokens van deSEC verlopen na een uur; het token voor je cloud niet.)
 */
export async function desecFinish(c: AdminConfig): Promise<string | null> {
  const acc = c.console.desec;
  if (!acc) throw new Error("Maak eerst het deSEC-account aan");
  const login = await fetch(`${DESEC_URL()}/auth/login/`, { signal: grens(), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: acc.email, password: acc.password }) });
  if (login.status === 403 || login.status === 401) {
    if (Date.now() - acc.at > 12 * 3_600_000) throw new Error("De bevestigingslink is verlopen. Maak het account opnieuw aan.");
    return null;
  }
  const lj = await json(login);
  if (!login.ok || !lj?.token) throw new Error(`Inloggen bij deSEC mislukt: ${desecError(lj)}`);
  const h = { authorization: `Token ${lj.token}`, "content-type": "application/json" };
  const tr = await fetch(`${DESEC_URL()}/auth/tokens/`, { signal: grens(), method: "POST", headers: h, body: JSON.stringify({ name: `eigen-cloud ${c.domain}`, perm_manage_tokens: false }) });
  const tj = await json(tr);
  if (!tr.ok || !tj?.token) throw new Error(`Token maken bij deSEC mislukt: ${desecError(tj)}`);
  return tj.token as string;
}

// ───────── Domein wijzigen (vóór de start) ─────────

export function changeDomain(c: AdminConfig, domain: string, mode: "own" | "free" | "buy" | "sub", nieuweMailbox?: string) {
  const gevraagd = String(nieuweMailbox ?? "").trim().toLowerCase();
  if (gevraagd && !/^[a-z0-9._+-]+$/.test(gevraagd)) throw new Error("Vul het deel vóór de @ in, zoals rene");
  const mailbox = gevraagd || (c.appEnv.MAIL_FROM ?? "").split("@")[0] || "post";
  if (c.console.alertEmail?.endsWith("@" + domain)) {
    // Het adres waarmee je bij je aanbieder inlogt vulden we zelf in; dat valt dan gewoon weer weg.
    if (c.console.alertEmail !== c.console.dienst?.email) throw new Error("Je meldadres valt onder dit domein; kies eerst een ander meldadres");
    c.console.alertEmail = "";
  }
  if (domain !== c.domain) {
    c.dns = [];
    delete c.console.dnsMode;
    delete c.console.nameservers;
  }
  c.domain = domain;
  c.appEnv = { ...c.appEnv, MAIL_DOMAINS: domain, MAIL_FROM: `${mailbox}@${domain}`, HOSTNAME_FQDN: `mail.${domain}` };
  c.console.domainMode = mode;
  // Het bewaarde inlogwachtwoord hoort bij het nieuwe adres.
  for (const w of c.console.wachtwoorden ?? []) if (w.naam === "Inloggen in je cloud") w.gebruiker = `${mailbox}@${domain}`;
}

// ───────── Eigen Cloud Dienst ─────────

/** Bij welke aanbieder (dienst) hoort deze kluis: de gekozen aanbieder, anders de standaard van deze versie. */
export const baseOf = (c?: AdminConfig | null) => (c?.console.dienst?.url || defaultDienst()).replace(/\/$/, "");

/** Verzoek aan een Dienst (aanbieder); fouten als Nederlandse melding. Ook voor overstappen (andere basis en sessie). */
export async function dienstCall(path: string, opts: { method?: string; body?: unknown; token?: string; base?: string } = {}) {
  return dienst(path, opts);
}

/** De taal van wie de console gebruikt: de Dienst mailt in die taal. */
let taal = "nl";
export const zetTaalDienst = (t: string) => { taal = t; };

async function dienst(path: string, opts: { method?: string; body?: unknown; token?: string; base?: string } = {}) {
  const base = (opts.base || defaultDienst()).replace(/\/$/, "");
  if (!base) throw new Error("Kies eerst een aanbieder");
  const r = await fetch(base + path, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { "x-taal": taal, ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new Error("De Eigen Cloud Dienst is niet bereikbaar"); });
  const j = await json(r);
  // `inloggen`: het scherm laat dan meteen het inloggen zien (web-console/abonnement.js).
  if (r.status === 401) throw Object.assign(new Error("Log opnieuw in bij de dienst"), { inloggen: true });
  if (!r.ok) throw new Error(j?.error ?? `De dienst antwoordt ${r.status}`);
  return j;
}

export const dienstInfo = (base?: string) => dienst("/v1/info", { base });

export async function dienstCheck(name: string, base?: string, token?: string) {
  const d = name.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  // Zonder punt: een gratis adres van de dienst (naam.<zone>); de dienst controleert de naam zelf.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(d)) throw new Error("Vul een domeinnaam in, zoals vanes.nl");
  // Met de inlog weet de dienst ook of het adres eerder van jou was.
  return dienst(`/v1/domains/check?name=${encodeURIComponent(d)}`, { base, token });
}

export async function dienstLogin(c: AdminConfig, email: string) {
  const e = (email ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)) throw new Error("Vul een geldig e-mailadres in");
  await dienst("/v1/auth/start", { body: { email: e }, base: baseOf(c) });
  c.console.dienst = { ...(c.console.dienst ?? {}), email: e };
  return { ok: true, email: e };
}

/** Een mailadres onder het eigen domein: daar komt een melding niet aan als je mail stuk is. */
const onderEigen = (c: AdminConfig, email: string) => !!c.domain && email.toLowerCase().endsWith(`@${c.domain}`);

export async function dienstVerify(c: AdminConfig, code: string) {
  const email = c.console.dienst?.email;
  if (!email) throw new Error("Vul eerst je e-mailadres in");
  const r = await dienst("/v1/auth/verify", { body: { email, code: (code ?? "").replace(/\s/g, "") }, base: baseOf(c) });
  c.console.dienst = { ...(c.console.dienst ?? {}), token: r.token };
  // Dit adres werkt bewezen: meteen ook het meldadres, zolang er nog geen is en het niet onder je eigen domein valt.
  if (!c.console.done && !c.console.alertEmail && !onderEigen(c, email)) c.console.alertEmail = email;
  return { ok: true, email };
}

export interface OrderInput {
  bundle: string;
  /** register = nieuw domein, transfer = verhuizen naar de dienst, own = blijft bij je eigen registrar */
  mode: "register" | "transfer" | "own" | "sub";
  authCode?: string;
  registrant?: Record<string, string>;
  acceptTerms: boolean;
  /** De aanbieder beheert de cloud; weggelaten: wat er op de wachtlijst is gekozen. */
  beheerd?: boolean;
  /** Een jaar vast: twaalf maanden in één keer betalen. Weggelaten: per maand. */
  termijn?: "maand" | "jaar";
  /** Wat een domeinnaam per maand extra kost, zoals de klant het zag; alleen als de aanbieder die apart rekent. */
  domeinPrijs?: string;
}

export async function dienstOrder(c: AdminConfig, b: OrderInput) {
  const token = c.console.dienst?.token;
  if (!token) throw new Error("Log eerst in bij de dienst");
  if (!b.acceptTerms) throw new Error("Ga akkoord met de voorwaarden om verder te gaan");
  if (c.domain?.endsWith(".dedyn.io")) throw new Error("Bij de dienst hoort een eigen domeinnaam of een gratis adres van de dienst. Kies eerst een adres.");
  const mode = c.console.domainMode === "sub" ? "sub" : b.mode;
  const r = await dienst("/v1/orders", {
    token, base: baseOf(c),
    body: { bundle: b.bundle, domain: { mode, name: c.domain, authCode: b.authCode || undefined }, registrant: mode === "register" || mode === "transfer" ? b.registrant : undefined, acceptTerms: true, ...(b.domeinPrijs && (mode === "register" || mode === "transfer") ? { domeinPrijs: b.domeinPrijs } : {}), ...(b.termijn === "jaar" ? { termijn: "jaar" } : {}), ...(typeof b.beheerd === "boolean" ? { beheerd: b.beheerd } : {}), ...(c.console.dienst?.invite ? { invite: c.console.dienst.invite } : {}) },
  });
  c.console.dienst = { ...(c.console.dienst ?? {}), orderId: r.orderId, bundle: b.bundle, mode, applied: false };
  return { ok: true, orderId: r.orderId, checkoutUrl: r.checkoutUrl };
}

export async function dienstStatus(c: AdminConfig) {
  const d = c.console.dienst;
  if (!d?.token || !d.orderId) return { status: "none" };
  return dienst(`/v1/orders/${d.orderId}`, { token: d.token, base: baseOf(c) });
}

/** De eerste betaling is niet afgemaakt: dezelfde bestelling alsnog betalen. */
export async function dienstBetalen(c: AdminConfig) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/betalen`, { token: o.token, base: o.base, body: {} });
}

/** Toch iets anders kiezen, zolang er nog niets draait: de bestelling loslaten. Een oude betaallink levert dan niets meer op. */
export async function dienstAnders(c: AdminConfig) {
  const o = order(c), st = await dienst(`/v1/orders/${o.id}`, { token: o.token, base: o.base });
  if (c.console.done || !["awaiting_payment", "cancelled"].includes(st.status)) throw new Error("Deze bestelling loopt al. Opzeggen kan bij Abonnement.");
  if (st.status === "awaiting_payment") await dienst(`/v1/orders/${o.id}/cancel`, { token: o.token, base: o.base, body: {} });
  const { orderId: _o, bundle: _b, applied: _a, ...rest } = c.console.dienst!;
  c.console.dienst = rest;
  return { ok: true };
}

// ───────── Herstellen op een nieuw apparaat, via de dienst ─────────

export async function dienstStartLogin(email: string, base?: string) {
  const e = (email ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)) throw new Error("Vul een geldig e-mailadres in");
  await dienst("/v1/auth/start", { body: { email: e }, base });
  return e;
}

export async function dienstFinishLogin(email: string, code: string, base?: string): Promise<string> {
  const r = await dienst("/v1/auth/verify", { body: { email, code: (code ?? "").replace(/\s/g, "") }, base });
  return r.token as string;
}

/** Het lopende abonnement en zijn pakket (voor herstellen: opslag en sleutels komen uit het pakket). */
export async function dienstOrderKit(token: string, base?: string) {
  const me = await dienst("/v1/me", { token, base });
  // Na het opzeggen kan het ook, zolang je gegevens er nog zijn; een lopend abonnement gaat voor.
  const orders = ((me.orders ?? []) as { id: string; status: string; bundle: string; createdAt?: string }[])
    .filter((o) => ["ready", "payment_problem", "cancelled"].includes(o.status) && o.bundle !== "alleen-hulp")
    .sort((a, b) => Number(a.status === "cancelled") - Number(b.status === "cancelled") || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  if (!orders.length && (me.orders as { status: string; bundle: string }[] | undefined)?.some((o) => o.status === "suspended" && o.bundle !== "alleen-hulp")) throw new Error("Je abonnement is opgeschort. Vraag je aanbieder wat er nodig is om verder te gaan.");
  if (!orders.length) throw new Error("Bij dit e-mailadres hoort geen actief abonnement");
  const o = orders[0];
  const kit = (await dienst(`/v1/orders/${o.id}/kit`, { token, base })) as Kit;
  return { order: o, kit };
}

// ───────── Abonnement beheren ─────────

function order(c: AdminConfig) {
  const d = c.console.dienst;
  if (!d?.token || !d.orderId) throw new Error("Er is geen abonnement bij de dienst");
  return { token: d.token, id: d.orderId, base: baseOf(c) };
}

export async function dienstBilling(c: AdminConfig) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/billing`, { token: o.token, base: o.base });
}

/** Ander pakket: de dienst past het abonnement aan; daarna nemen we de nieuwe plekken en aantallen over. */
export async function dienstChangeBundle(c: AdminConfig, bundle: string, localKit: LocalKit = (k) => k) {
  const o = order(c);
  const r = await dienst(`/v1/orders/${o.id}/bundle`, { token: o.token, base: o.base, body: { bundle } });
  const kit = localKit((await dienst(`/v1/orders/${o.id}/kit`, { token: o.token, base: o.base })) as Kit, o.id);
  // Een andere bundel kan ook servers bij een andere aanbieder hebben (UpCloud of Hetzner via de Dienst).
  for (const p of kit.providers ?? []) c.providers[p.id] = { ...p.fields };
  c.policy = { ...c.policy, placement: kit.placement, minDataNodes: kit.policy.minDataNodes, witnesses: kit.policy.witnesses };
  // Bij het pakket hoort ook een aantal gebruikers.
  c.console.maxUsers = kit.users ?? c.console.maxUsers;
  c.console.dienst = { ...c.console.dienst, bundle, serversAanpassen: true };
  return { ok: true, bundle: r.bundle, effective: r.effective };
}

export async function dienstAction(c: AdminConfig, action: "payment-method" | "settle" | "cancel" | "resume") {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/${action}`, { token: o.token, base: o.base, body: {} });
}

/** De overeenkomst ontbinden binnen de bedenktijd (herroepingsknop). */
export async function dienstHerroepen(c: AdminConfig, naam: string) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/herroepen`, { token: o.token, base: o.base, body: { naam } });
}

export async function dienstAuthcode(c: AdminConfig) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/authcode`, { token: o.token, base: o.base });
}

/** Factuur als HTML (de dienst vraagt een sessie, dus de console haalt hem op en toont hem zelf). */
export async function dienstInvoice(c: AdminConfig, id: string) {
  const o = order(c);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Onbekende factuur");
  const r = await fetch(`${o.base}/v1/invoices/${encodeURIComponent(id)}`, { headers: { "x-taal": taal, authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(r.status === 404 ? "Factuur niet gevonden" : `De dienst antwoordt ${r.status}`);
  return { html: await r.text() };
}

export interface Kit {
  domain: string;
  nameservers: string[];
  delegated: boolean;
  provider: { id: string; fields: Record<string, string> };
  /** Alle aanbieders met servers in de bundel (UpCloud en Hetzner via de serverproxy van de Dienst); ontbreekt bij oudere diensten. */
  providers?: { id: string; fields: Record<string, string> }[];
  storage: KitStoreInput[];
  placement: Placement[];
  policy: { minDataNodes: number; witnesses: number };
  dns: { type: "desec"; name: string; token: string; zone: string; api: string; acme?: { username: string; password: string; subdomain: string; server_url: string }; transferCode?: string };
  mailRelay: { host: string; port: number; user: string; password: string; secure: boolean } | null;
  spfExtra: string;
  /** Aantal gebruikers in de cloud (bundel + bijgekocht); ontbreekt bij oudere diensten. */
  users?: number;
  /** DS-records van de zone (DNSSEC); ontbreekt bij een gratis adres van de adressendienst en bij oudere diensten. */
  ds?: string[];
}

/**
 * Het pakket van de dienst overnemen: aanbieder, opslag (buckets worden hier aangemaakt en ingesteld), plekken,
 * DNS via de dienst en de mail-relay. Je herstelsleutel blijft bij jou; de dienst kent hem niet.
 */
export type KitStoreInput = { offer: string; region: string; accessKey: string; secretKey: string; purpose: "replica" | "backup"; zuinig?: boolean; dir?: string };
export type AddStoreFn = (b: KitStoreInput) => Promise<{ ok: boolean; steps: { label: string; ok: boolean; detail?: string }[]; name: string }>;

/** Alleen in tests: het pakket op deze computer laten draaien (server.ts). */
type LocalKit = (kit: Kit, orderId: string) => Kit;

export async function dienstApply(c: AdminConfig, addStore: AddStoreFn, localKit: LocalKit = (k) => k) {
  const d = c.console.dienst;
  if (!d?.token || !d.orderId) throw new Error("Er is nog geen bestelling");
  const kit = localKit((await dienst(`/v1/orders/${d.orderId}/kit`, { token: d.token, base: baseOf(c) })) as Kit, d.orderId);
  if (kit.domain !== c.domain) throw new Error(`Het pakket is voor ${kit.domain}, niet voor ${c.domain}`);
  const results = await applyKit(c, kit, addStore);
  // De overdrachtscode van een gratis adres (adressendienst) hoort bij de klant: nodig om over te stappen.
  c.console.dienst = { ...d, applied: true, ...(kit.dns.transferCode ? { transferCode: kit.dns.transferCode } : {}) };
  return { ok: true, stores: results, nameservers: kit.nameservers, delegated: kit.delegated };
}

/**
 * Het pakket in een configuratie zetten: aanbieder, opslag (buckets aanmaken en instellen), plekken, DNS via de
 * dienst, mail-relay en het aantal gebruikers. Ook voor overstappen (dan op een kopie, de "nieuwe plek").
 */
export async function applyKit(c: AdminConfig, kit: Kit, addStore: AddStoreFn) {
  for (const p of [kit.provider, ...(kit.providers ?? [])]) c.providers[p.id] = { ...p.fields };
  const results: string[] = [];
  for (const st of kit.storage) {
    const r = await addStore({ offer: st.offer, region: st.region, accessKey: st.accessKey, secretKey: st.secretKey, purpose: st.purpose, ...(st.zuinig ? { zuinig: true } : {}), ...(st.dir ? { dir: st.dir } : {}) });
    results.push(r.name);
    if (!r.ok) throw new Error(`Opslag ${r.name} klaarzetten lukte niet: ${r.steps.filter((x) => !x.ok).map((x) => x.label + (x.detail ? ` (${x.detail})` : "")).join(", ")}`);
  }
  c.policy = { ...DEFAULT_POLICY, ...c.policy, placement: kit.placement, minDataNodes: kit.policy.minDataNodes, witnesses: kit.policy.witnesses };
  c.console.preset = "dienst";
  c.console.maxUsers = kit.users ?? 0;
  c.dns = [{ type: "desec", name: "dienst", token: kit.dns.token, zone: kit.dns.zone, api: kit.dns.api, ...(kit.dns.acme ? { acme: kit.dns.acme } : {}) }];
  c.console.dnsMode = "dienst";
  c.console.nameservers = kit.nameservers;
  if (kit.mailRelay) {
    const m = kit.mailRelay;
    c.console.mailRelay = `${m.secure ? "smtps" : "smtp"}://${encodeURIComponent(m.user)}:${encodeURIComponent(m.password)}@${m.host}:${m.port}`;
  }
  c.console.spfExtra = kit.spfExtra ?? "";
  return results;
}

// ───────── Eén sleutel bij Scaleway: de console regelt de rest ─────────
//
// Een account bij een aanbieder kan de app niet voor je aanmaken (naam, betaalmethode, soms een ID-check).
// Met één API-sleutel van Scaleway zet de console wel alles klaar: opslag in Amsterdam en Parijs, servers,
// en het versturen van mail (Transactional Email, met de DKIM-sleutel in je eigen DNS).

export const SCW_SIGNUP_URL = "https://account.scaleway.com/register";
export const SCW_KEYS_URL = "https://console.scaleway.com/iam/api-keys";

/** Verzoek aan de Scaleway-API met een geheime sleutel; fouten als Nederlandse melding (met `status`). Ook voor aanbieder worden. */
export async function scw(method: string, pathname: string, secretKey: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetch(`${scwApi()}${pathname}`, { method, headers: { "x-auth-token": secretKey, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new Error(`Scaleway is niet bereikbaar (${(e as Error).message})`);
  }
  const j = await json(r);
  if (r.status === 401) throw Object.assign(new Error("Scaleway accepteert deze sleutel niet. Kopieer de geheime sleutel opnieuw (hij wordt maar één keer getoond)."), { status: 401 });
  if (r.status === 403) throw Object.assign(new Error(`Deze sleutel mag dit niet bij Scaleway (${String((j as { message?: string })?.message ?? "geen toegang")})`), { status: 403 });
  if (!r.ok) throw Object.assign(new Error(`Scaleway antwoordt ${r.status}: ${String((j as { message?: string })?.message ?? JSON.stringify(j)).slice(0, 160)}`), { status: r.status });
  return j as any;
}

/** Sleutels uit wat de gebruiker plakte: spaties en aanhalingstekens eraf, en de vorm controleren. */
export function scwKeys(b: { accessKey?: string; secretKey?: string }) {
  const clean = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "").replace(/\s+/g, "");
  const accessKey = clean(b.accessKey).toUpperCase(), secretKey = clean(b.secretKey).toLowerCase();
  if (!/^SCW[A-Z0-9]{17}$/.test(accessKey)) throw new Error("De toegangssleutel begint met SCW en heeft 20 tekens");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(secretKey)) throw new Error("De geheime sleutel ziet eruit als 8-4-4-4-12 tekens met streepjes");
  return { accessKey, secretKey };
}

/** Het project waar de sleutel bij hoort (het standaardproject van de sleutel). */
export async function scwProject(accessKey: string, secretKey: string, projectId?: string) {
  if (projectId && /^[0-9a-f-]{36}$/.test(projectId.trim())) return projectId.trim();
  const k = await scw("GET", `/iam/v1alpha1/api-keys/${encodeURIComponent(accessKey)}`, secretKey).catch((e) => {
    if ((e as { status?: number }).status === 403 || (e as { status?: number }).status === 404) throw new Error("Kon het project van deze sleutel niet opzoeken. Maak de sleutel aan voor jezelf (niet voor een applicatie), of vul het project-ID in.");
    throw e;
  });
  if (k?.secret_key && k.secret_key !== secretKey) throw new Error("Deze geheime sleutel hoort niet bij deze toegangssleutel");
  const id = k?.default_project_id as string | undefined;
  if (!id) throw new Error("Deze sleutel heeft geen standaardproject. Vul het project-ID in (Scaleway-console → Project → Instellingen).");
  return id;
}

/** Mail versturen via Scaleway: maildomein aanmelden, relay instellen, DKIM-record voor de cloud klaarzetten. */
export const TEM_DOMAINS = "/transactional-email/v1alpha1/regions/fr-par/domains";

/**
 * Het maildomein `d` bij Scaleway Transactional Email: het bekende (`knownId`), anders een bestaand (niet ingetrokken)
 * in het project, anders een nieuw. Ook voor de mail van een Dienst (aanbieder worden).
 */
export async function temDomain(secretKey: string, projectId: string, d: string, knownId?: string) {
  let dom: any = knownId ? await scw("GET", `${TEM_DOMAINS}/${knownId}`, secretKey).catch(() => null) : null;
  if (dom && (dom.name !== d || dom.status === "revoked")) dom = null;
  if (!dom) {
    const list = await scw("GET", `${TEM_DOMAINS}?project_id=${encodeURIComponent(projectId)}&name=${encodeURIComponent(d)}`, secretKey);
    dom = (list?.domains ?? []).find((x: any) => x.name === d && x.status !== "revoked") ?? null;
  }
  if (!dom) dom = await scw("POST", TEM_DOMAINS, secretKey, { project_id: projectId, domain_name: d, accept_tos: true });
  if (!dom?.id) throw new Error("Scaleway gaf geen maildomein terug");
  return dom;
}

export async function scwMail(c: AdminConfig, secretKey: string, projectId: string) {
  const d = c.domain;
  if (!d) throw new Error("Nog geen domein");
  const dom = await temDomain(secretKey, projectId, d, c.console.temDomainId);
  const rec = temRecords(dom, projectId);
  c.console.temDomainId = dom.id;
  c.console.mailRelay = `smtp://${encodeURIComponent(projectId)}:${encodeURIComponent(secretKey)}@smtp.tem.scaleway.com:587`;
  c.console.spfExtra = rec.spfExtra || "include:_spf.tem.scaleway.com";
  c.console.extraDns = rec.dkim ? [{ sub: subnameOf(rec.dkim.name, d), type: "TXT", value: rec.dkim.value }] : [];
  return { ok: true, detail: rec.dkim ? "Je cloud zet de handtekening (DKIM) zelf in je DNS; Scaleway keurt het domein daarna goed" : "Maildomein aangemeld" };
}

/** Bij opnieuw beginnen: het maildomein bij Scaleway intrekken. */
export async function scwRevokeMail(c: AdminConfig) {
  const secret = c.providers.scaleway?.secretKey;
  if (!c.console.temDomainId || !secret) return null;
  await scw("POST", `/transactional-email/v1alpha1/regions/fr-par/domains/${c.console.temDomainId}/revoke`, secret, {});
  return "Maildomein bij Scaleway ingetrokken";
}

// ───────── Aanbieders: kiezen, uitnodigingen, huisstijl ─────────

export interface Aanbieder {
  naam: string; url: string; land?: string; contact?: string; omschrijving?: string; sleutel?: string;
  /** Alleen door de beheerders van de repository gezet, op hooguit één regel: de standaardaanbieder van de app. */
  standaard?: boolean;
  /** Op de standaardregel: adres van de centrale adressendienst (zie ADRESSEN.md). */
  adressen?: string;
  /** Door de console ingevuld: antwoordt de Dienst nu op GET /v1/info? */
  bereikbaar?: boolean;
}

/** De openbare lijst van aanbieders (aanbieders.json in de repository; nieuwe aanbieders komen erbij via GitHub). */
export const AANBIEDERS_URL = () => process.env.EIGEN_AANBIEDERS_URL || "https://raw.githubusercontent.com/renevanes/own-cloud/main/aanbieders.json";
let aanbiedersCache: { at: number; from: string; list: Aanbieder[] } | null = null;

/** Hoe lang de console onthoudt of een Dienst antwoordt: bereikbaar een uur (net als de lijst), onbereikbaar 2 minuten. */
export const BEREIK_OK_MS = 3_600_000, BEREIK_NEE_MS = 120_000, BEREIK_TIMEOUT_MS = 4000;
const bereikCache = new Map<string, { at: number; ok: boolean }>();
/** De standaardaanbieder uit de lijst, zolang hij bereikbaar is (bijgewerkt bij elke aanbieders()). */
let standaardUrl = "";

/** Alleen voor tests: alles opnieuw ophalen. */
export function resetAanbiedersCache() { aanbiedersCache = null; bereikCache.clear(); standaardUrl = ""; }

/** Antwoordt de Dienst op GET /v1/info (binnen 4 seconden, met een JSON-object)? Onthouden zoals hierboven. */
export async function dienstBereikbaar(url: string): Promise<boolean> {
  const hit = bereikCache.get(url);
  if (hit && Date.now() - hit.at < (hit.ok ? BEREIK_OK_MS : BEREIK_NEE_MS)) return hit.ok;
  let ok = false;
  try {
    const r = await fetch(`${url}/v1/info`, { signal: AbortSignal.timeout(BEREIK_TIMEOUT_MS), headers: { accept: "application/json" } });
    const j = await json(r);
    ok = r.ok && !!j && typeof j === "object" && !Array.isArray(j) && !(j as { error?: unknown }).error;
  } catch { ok = false; }
  bereikCache.set(url, { at: Date.now(), ok });
  return ok;
}

/**
 * De standaard-Dienst van deze versie: EIGEN_DIENST_URL of het bestand DIENST_URL (gaat voor), anders de regel met
 * `standaard: true` uit de lijst, maar alleen zolang die bereikbaar is. Leeg = geen standaard.
 */
export const defaultDienst = () => DIENST_URL() || standaardUrl;

export function cleanDienstUrl(raw: string) {
  let v = String(raw ?? "").trim();
  if (!/^[a-z]+:\/\//i.test(v)) v = `https://${v}`;
  let u: URL;
  try { u = new URL(v); } catch { throw new Error("Dat is geen geldig adres"); }
  const local = /^(127\.0\.0\.1|localhost|10\.0\.2\.2)$/.test(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("Het adres van een aanbieder begint met https://");
  if (u.username || u.password || u.search || u.hash) throw new Error("Dat is geen geldig adres");
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

/**
 * De lijst voor de app: ongeldige regels overgeslagen; vooraan de standaard van deze versie (DIENST_URL), dan de regel
 * met `standaard: true` (alleen de eerste telt), dan de rest in volgorde. Elke regel krijgt `bereikbaar`: een Dienst die
 * (nog) niet antwoordt, toont de app als "Nog niet beschikbaar" en wordt nooit vanzelf gekozen.
 */
export async function aanbieders(): Promise<Aanbieder[]> {
  let list: Aanbieder[] = [];
  const from = AANBIEDERS_URL();
  if (aanbiedersCache && aanbiedersCache.from === from && Date.now() - aanbiedersCache.at < 3600_000) list = aanbiedersCache.list;
  else {
    try {
      const r = await fetch(from, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) list = ((await r.json()) as Aanbieder[]).filter((a) => a && a.naam && a.url);
    } catch { /* geen internet: de meegeleverde lijst */ }
    if (!list.length) {
      try { list = (JSON.parse(meegeleverd.aanbieders()) as Aanbieder[]).filter((a) => a && a.naam && a.url); } catch { list = []; }
    }
    aanbiedersCache = { at: Date.now(), from, list };
  }
  const out: Aanbieder[] = [];
  let seenStandaard = false;
  for (const a of list) {
    try {
      const x: Aanbieder = { ...a, url: cleanDienstUrl(a.url) };
      if (x.standaard === true && !seenStandaard) seenStandaard = true;
      else delete x.standaard;
      out.push(x);
    } catch { /* ongeldige regel overslaan */ }
  }
  const def = DIENST_URL();
  if (def && !out.some((a) => a.url === def)) out.unshift({ naam: "Eigen Cloud Dienst", url: def });
  const rank = (a: Aanbieder) => (def && a.url === def ? 0 : a.standaard ? 1 : 2);
  const sorted = out.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
  await Promise.all(sorted.map(async (a) => { a.bereikbaar = await dienstBereikbaar(a.url); }));
  standaardUrl = sorted.find((a) => a.standaard && a.bereikbaar)?.url ?? "";
  return sorted;
}

/** Huisstijl van een aanbieder, met het logo als data-URL (zodat de app het zonder extra verzoeken toont). */
export async function dienstBrand(base: string) {
  const info = await dienst("/v1/info", { base });
  const brand = (info?.brand ?? {}) as { name?: string; accentColor?: string | null; contact?: Record<string, string | null>; logoUrl?: string | null; termsUrl?: string | null; privacyUrl?: string | null };
  let logo: string | null = null;
  if (brand.logoUrl) {
    try {
      const r = await fetch(`${base}/v1/brand/logo`, { signal: AbortSignal.timeout(10_000) });
      const type = r.headers.get("content-type") ?? "";
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && /^image\/(png|svg\+xml|jpeg|webp)/.test(type) && buf.length <= 200 * 1024) logo = `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
    } catch { /* zonder logo */ }
  }
  return { url: base, name: brand.name ?? info?.name ?? "Eigen Cloud Dienst", accentColor: brand.accentColor ?? null, contact: brand.contact ?? {}, termsUrl: brand.termsUrl ?? info?.termsUrl ?? null, privacyUrl: brand.privacyUrl ?? info?.privacyUrl ?? null, logo, bundles: info?.bundles ?? [], freeZone: info?.freeZone ?? null, domeinen: info?.domeinen !== false, domeinPrijs: info?.domeinPrijs ?? null, bestellen: info?.bestellen ?? null, wie: info?.wie ?? null, wachtlijst: /^https?:\/\//.test(info?.wachtlijst ?? "") ? info.wachtlijst : null, alleenHulp: info?.alleenHulp ?? null, beheer: info?.beheer === true };
}

export async function dienstInvite(base: string, code: string) {
  if (!/^[A-Za-z0-9-]{4,40}$/.test(code ?? "")) throw new Error("Deze code klopt niet");
  return dienst(`/v1/invite/${encodeURIComponent(code)}`, { base });
}

/** Aanbieder kiezen (of wisselen zolang er nog niets besteld is). Met een uitnodigingscode wordt die meegestuurd bij bestellen. */
export async function dienstSelect(c: AdminConfig, url: string, invite?: string) {
  const base = cleanDienstUrl(url);
  const cur = c.console.dienst;
  if (cur?.orderId && baseOf(c) !== base) throw new Error("Je hebt al een abonnement bij een andere aanbieder. Overstappen regel je bij je abonnement.");
  let code: string | undefined;
  if (invite) {
    const r = await dienstInvite(base, invite);
    if (!r.valid) throw new Error(r.reason ?? "Deze uitnodiging is niet (meer) geldig");
    code = r.code ?? invite;
  }
  const brand = await dienstBrand(base);
  const same = baseOf(c) === base;
  c.console.dienst = same ? { ...(cur ?? {}), url: base, ...(code ? { invite: code } : {}) } : { url: base, ...(code ? { invite: code } : {}) };
  return brand;
}

// ───────── Hulpvragen, berichten en extra gebruikers ─────────

function session(c: AdminConfig) {
  const d = c.console.dienst;
  if (!d?.token) throw new Error("Log eerst in bij je aanbieder");
  return { token: d.token, base: baseOf(c) };
}
export const dienstTickets = (c: AdminConfig) => dienst("/v1/tickets", session(c));
export function dienstTicket(c: AdminConfig, id: string) {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id ?? "")) throw new Error("Deze hulpvraag bestaat niet");
  return dienst(`/v1/tickets/${id}`, session(c));
}
export function dienstNewTicket(c: AdminConfig, b: { subject?: string; message?: string }) {
  return dienst("/v1/tickets", { ...session(c), body: { subject: b.subject, message: b.message, ...(c.console.dienst?.orderId ? { orderId: c.console.dienst.orderId } : {}) } });
}
export function dienstTicketReply(c: AdminConfig, id: string, message: string) {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id ?? "")) throw new Error("Deze hulpvraag bestaat niet");
  return dienst(`/v1/tickets/${id}/messages`, { ...session(c), body: { message } });
}
export const dienstAnnouncements = (c: AdminConfig) => dienst("/v1/announcements", session(c));

/** Klussen en het collectief (src/broker/samen): de console geeft alleen door. */
/** Mag je hier bestellen, en sta je op de wachtlijst? Met `bundel` zet je jezelf erop. */
export async function dienstWachtlijst(c: AdminConfig, erop?: { bundel?: string; hoe?: string }) {
  const r = await dienst(erop ? "/v1/wachtlijst" : "/v1/bestellen", { ...session(c), ...(erop ? { body: { bundel: erop.bundel ?? null, hoe: erop.hoe ?? null } } : {}) });
  return { ...r, email: c.console.dienst?.email ?? "" };
}

export function dienstSamen(c: AdminConfig, body?: Record<string, unknown>) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/samen`, { token: o.token, base: o.base, ...(body ? { body } : {}) });
}

/** Wie de cloud beheert: de aanbieder of de klant zelf. */
export function dienstBeheer(c: AdminConfig, aan: boolean) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/beheer`, { token: o.token, base: o.base, body: { aan } });
}

/** Opslag bijkopen of minderen; `gb` is het totaal erbij. */
export function dienstOpslag(c: AdminConfig, gb: number) {
  const o = order(c);
  return dienst(`/v1/orders/${o.id}/opslag`, { token: o.token, base: o.base, body: { gb } });
}

/** Extra gebruikers bijkopen of minderen; daarna het nieuwe aantal uit het pakket overnemen. */
export async function dienstSetUsers(c: AdminConfig, count: number) {
  const o = order(c);
  const r = await dienst(`/v1/orders/${o.id}/users`, { token: o.token, base: o.base, body: { count } });
  const kit = (await dienst(`/v1/orders/${o.id}/kit`, { token: o.token, base: o.base })) as Kit;
  c.console.maxUsers = kit.users ?? 0;
  return { ...r, maxUsers: c.console.maxUsers };
}
