/** Wat er met een gehuurde server bij OVHcloud gebeurt: leveren, inrichten, wissen, opzeggen en weer gebruiken (de standen staan in stand.ts). */
import { ApiError } from "../aanroep.js";
import { type Ctx, bundleOf, withLock } from "../context.js";
import { type OrderRow, event, getOrder } from "../db.js";
import { todayNl } from "../dag.js";
import { maxTegelijk } from "../tegelijk.js";
import { OVH } from "./api.js";
import { type OvhServer, alle, eentje, nogBruikbaar, vanOrder, zet } from "./stand.js";
import { SYSTEEM, heeftOvh, kijkNa, koop, nietNu, ovhApi } from "./winkel.js";

const MIN = 60_000, UUR = 60 * MIN;
const vps = (s: OvhServer) => `/vps/${encodeURIComponent(s.dienst!)}`;

/**
 * Alles van de vorige klant eraf. De schijf wordt opnieuw ingericht en daarna één keer helemaal volgeschreven, zodat ook in de lege ruimte niets
 * achterblijft. Er staat niets open zolang hij wacht.
 */
const WIS = `#!/bin/bash
systemctl disable --now ssh.socket ssh.service || true
usermod -p '*' root || true
dd if=/dev/zero of=/leeg bs=4M || true
sync; rm -f /leeg; fstrim / || true
`;
/** Zo lang geven we het volschrijven de tijd. */
const WISTIJD = UUR;
/** Zo lang bewaren we de gegevens van een klant na het einde (BROKER.md). */
const NAZORG_DAGEN = 30;

// ───────── Verdelen ─────────

/** Eén tegelijk: anders krijgen twee klanten dezelfde server, of kopen we er een te veel. */
const verdeel = <T>(doe: () => Promise<T>) => withLock("ovh-verdelen", doe);
/** Iets wat er al is en waar niemand op rekent: het liefst meteen klaar, anders een die nog gewist wordt. */
const vrije = (ctx: Ctx, plek: string, formaat: string) =>
  alle(ctx.db).filter((s) => !s.order_id && s.plek === plek && s.formaat === formaat && ["leeg", "wissen", "leveren", "besteld"].includes(s.stand) && nogBruikbaar(s))
    .sort((a, b) => Number(b.stand === "leeg") - Number(a.stand === "leeg") || (b.vast_tot ?? "").localeCompare(a.vast_tot ?? ""))[0];
const krijg = async (ctx: Ctx, orderId: string, plek: string, formaat: string) => {
  const s = vrije(ctx, plek, formaat);
  return s ? zet(ctx.db, s.id, { order_id: orderId }) : koop(ctx, orderId, plek, formaat);
};

/** Bij een betaalde bestelling alvast alle servers uit het pakket klaarzetten. Waar als ze er allemaal zijn; dan start de cloud van de klant meteen. */
export const reserveer = (ctx: Ctx, o: OrderRow) => verdeel(async () => {
  const over = vanOrder(ctx.db, o.id), klaar: boolean[] = [];
  for (const p of (bundleOf(ctx, o.bundle)?.placement ?? []).filter((x) => x.provider === "ovh")) {
    const i = over.findIndex((s) => s.plek === p.region && s.formaat === p.size);
    const s = i >= 0 ? over.splice(i, 1)[0] : await krijg(ctx, o.id, p.region, p.size);
    klaar.push(!["kopen", "besteld", "leveren", "wissen", "nakijken"].includes(s.stand));
  }
  return klaar.every(Boolean);
});

/** Bij verhuizen of vervangen staat de nieuwe server er even naast. Eentje, want elke extra server kost een hele maand. */
export const EXTRA = 1;
export interface Vraag { node: string; cluster: string; soort: string; plek: string; formaat: string; script: string }

/** De cloud van een klant vraagt een server. Geeft hem, of null als hij nog geleverd wordt. */
export const geefServer = (ctx: Ctx, o: OrderRow, v: Vraag): Promise<OvhServer | null> => verdeel(async () => {
  const mijn = vanOrder(ctx.db, o.id), had = mijn.find((s) => s.node === v.node);
  if (had) return had;
  const past = mijn.filter((s) => !s.node && s.plek === v.plek && s.formaat === v.formaat);
  let s = past.find((x) => x.stand === "leeg");
  if (!s) {
    if (past.length) return null; // er is er al een onderweg
    const mag = (bundleOf(ctx, o.bundle)?.placement ?? []).filter((x) => x.provider === "ovh").length + EXTRA;
    if (mijn.length >= mag) throw new ApiError(OVH, 403, `Je hebt al ${mijn.length} servers bij OVHcloud, en meer kan niet in je pakket`);
    s = await krijg(ctx, o.id, v.plek, v.formaat);
    if (s.stand !== "leeg") return null;
  }
  s = zet(ctx.db, s.id, { stand: "inrichten", taak: null, node: v.node, cluster: v.cluster, soort: v.soort, script: ctx.secrets.seal(v.script, `ovh:${s.id}`) });
  event(ctx.db, o.id, "ovh-server", { server: s.dienst ?? s.id, plek: s.plek });
  ctx.track(ronde1(ctx, s.id));
  return s;
});

/** Een klant heeft deze server niet meer nodig. Hij wordt gewist; daarna is hij vrij of loopt hij af (`huur`). */
export async function geefVrij(ctx: Ctx, id: string) {
  await withLock(`ovh:${id}`, async () => {
    const s = eentje(ctx.db, id);
    if (!s || !s.order_id) return;
    const gebruikt = ["inrichten", "draait", "uit"].includes(s.stand);
    zet(ctx.db, id, { order_id: null, node: null, cluster: null, soort: null, script: null, ...(gebruikt ? { stand: "wissen" as const, taak: null } : {}) });
  });
  ctx.track(ronde1(ctx, id));
}
/** Klaargezet voor een klant die hem niet meer krijgt: zijn pakket heeft deze plek niet meer. */
function nietMeerNodig(ctx: Ctx, s: OvhServer) {
  if (s.stand !== "leeg" || !s.order_id || s.node) return false;
  const o = getOrder(ctx.db, s.order_id);
  return !o || !bundleOf(ctx, o.bundle)?.placement.some((p) => p.provider === "ovh" && p.region === s.plek && p.size === s.formaat);
}

// ───────── Bijwerken ─────────

const plusDagen = (datum: string, n: number) => new Date(Date.parse(datum) + n * 86_400_000).toISOString().slice(0, 10);
/** Tot wanneer hebben we hem nodig? Een server van niemand niet meer; bij een opgezegde klant tot het einde van de nazorg. */
function nodigTot(ctx: Ctx, s: OvhServer) {
  const o = s.order_id ? getOrder(ctx.db, s.order_id) : undefined;
  return !o ? "0000-00-00" : o.status === "cancelled" && o.ends_at ? plusDagen(o.ends_at, NAZORG_DAGEN) : "9999-12-31";
}
/** De huur gelijk houden aan wat nodig is: opzeggen zodra een verlenging niets meer toevoegt, en weer door als hij een nieuwe klant heeft. */
async function huur(ctx: Ctx, s: OvhServer) {
  if (!s.dienst_id || !s.betaald_tot) return;
  const tot = s.vast_tot && s.vast_tot > s.betaald_tot ? s.vast_tot : s.betaald_tot, stop = tot >= nodigTot(ctx, s);
  if (stop === !!s.opgezegd) return;
  await ovhApi(ctx).vraag("PUT", `/services/${s.dienst_id}`, { terminationPolicy: !stop ? "empty" : s.vast_tot && s.vast_tot > todayNl() ? "terminateAtEngagementDate" : "terminateAtExpirationDate" });
  zet(ctx.db, s.id, { opgezegd: Number(stop) });
}

const dag = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 10) : null);
/** Eén keer per dag: tot wanneer is betaald, ligt hij een jaar vast, en bestaat hij nog. */
async function huurstand(ctx: Ctx, s: OvhServer): Promise<OvhServer> {
  const i = await ovhApi(ctx).kijk(`${vps(s)}/serviceInfos`);
  if (!i || i.status === "expired") return zet(ctx.db, s.id, { stand: "weg", order_id: null, fout: s.order_id ? "Bij OVHcloud afgelopen terwijl een klant hem nog had" : null });
  return zet(ctx.db, s.id, { dienst_id: Number(i.serviceId) || s.dienst_id, betaald_tot: dag(i.expiration) ?? s.betaald_tot, vast_tot: dag(i.engagedUpTo), gekeken_at: Date.now() });
}

/** De naam van de server staat in de regels van de bestelling, zodra hij geleverd is. */
async function dienstVan(ctx: Ctx, bestelling: number): Promise<string | null> {
  const api = ovhApi(ctx), pad = `/me/order/${bestelling}/details`;
  for (const n of (await api.get(pad)) as number[]) {
    const naam = String((await api.get(`${pad}/${n}`))?.domain ?? "");
    if (/^vps[a-z0-9-]*(\.[a-z0-9-]+)+$/i.test(naam)) return naam;
  }
  return null;
}

async function beeld(ctx: Ctx, s: OvhServer): Promise<string> {
  const api = ovhApi(ctx), ids = (await api.get(`${vps(s)}/images/available`)) as string[];
  const lijst = await Promise.all(ids.map(async (id) => (await api.get(`${vps(s)}/images/available/${encodeURIComponent(id)}`)) as { id: string; name: string }));
  const b = lijst.find((x) => x.name === SYSTEEM);
  if (!b) throw new ApiError(OVH, 502, `OVHcloud heeft geen ${SYSTEEM} voor deze server`);
  return b.id;
}

/** Opnieuw inrichten met dit script, en in de gaten houden tot het klaar is. Geeft true als het zover is. */
async function richtIn(ctx: Ctx, s: OvhServer, script: string): Promise<boolean> {
  const api = ovhApi(ctx);
  if (s.taak === null) {
    let taak: { id: number };
    // Zolang OVHcloud zelf nog met de server bezig is, zegt hij 403. Dat is geen fout.
    try { taak = await api.vraag("POST", `${vps(s)}/rebuild`, { imageId: await beeld(ctx, s), doNotSendPassword: true, installRTM: false, postInstallScript: script }); }
    catch (e) { if (e instanceof ApiError && e.status === 403 && /running task/i.test(e.message)) { zet(ctx.db, s.id, { volgende_at: Date.now() + MIN / 2 }); return false; } throw e; }
    zet(ctx.db, s.id, { taak: Number(taak.id) });
    return false;
  }
  const t = await api.kijk(`${vps(s)}/tasks/${s.taak}`);
  if (t && ["todo", "doing", "paused", "waitingAck", "blocked"].includes(t.state)) return false;
  if (t && t.state !== "done") { zet(ctx.db, s.id, { taak: null }); throw new ApiError(OVH, 502, `Inrichten mislukte bij OVHcloud (${t.state})`); }
  return true;
}

async function stap(ctx: Ctx, s: OvhServer): Promise<void> {
  const api = ovhApi(ctx), db = ctx.db;
  if (s.stand === "kopen") {
    // Kopen duurt seconden. Staat de regel er langer, dan viel de Dienst juist toen uit.
    if (Date.now() - s.sinds > 5 * MIN) await kijkNa(ctx, zet(db, s.id, { stand: "nakijken", fout: "We weten niet of deze bestelling is geplaatst" }));
    return;
  }
  if (s.stand === "nakijken" || (s.stand === "besteld" && !s.bestelling)) return;
  if (s.stand === "besteld") {
    const status = String(await api.get(`/me/order/${s.bestelling}/status`));
    if (/^cancel/i.test(status)) { await kijkNa(ctx, zet(db, s.id, { stand: "nakijken", fout: "OVHcloud heeft deze bestelling geannuleerd" })); return; }
    const naam = status === "delivered" ? await dienstVan(ctx, s.bestelling!) : null;
    if (naam) zet(db, s.id, { stand: "leveren", dienst: naam });
    else if (Date.now() - s.sinds > 6 * UUR && !s.fout) {
      zet(db, s.id, { fout: status === "notPaid" ? "OVHcloud heeft de betaling nog niet" : "OVHcloud doet lang over het leveren" });
      await kijkNa(ctx, eentje(db, s.id)!);
    }
    return;
  }
  if (s.stand === "leveren") {
    const bezig = await Promise.all(["todo", "doing"].map((x) => api.get(`${vps(s)}/tasks?state=${x}`)));
    if (bezig.some((l) => l?.length)) return;
    const ips = ((await api.get(`${vps(s)}/ips`)) as string[]).map((x) => x.split("/")[0]), v4 = ips.find((x) => /^\d+(\.\d+){3}$/.test(x));
    if (!v4) return;
    const na = await huurstand(ctx, zet(db, s.id, { ipv4: v4, ipv6: ips.find((x) => x.includes(":")) ?? null }));
    if (na.stand === "weg") return;
    zet(db, s.id, { stand: "leeg" });
    return stap(ctx, eentje(db, s.id)!);
  }
  if (s.stand === "inrichten") {
    if (await richtIn(ctx, s, ctx.secrets.open<string>(s.script, `ovh:${s.id}`)!)) zet(db, s.id, { stand: "draait", script: null, taak: null });
  } else if (s.stand === "wissen") {
    // Taak 0: opnieuw ingericht, nu wordt de lege ruimte volgeschreven.
    if (s.taak === 0) zet(db, s.id, { stand: "leeg", taak: null });
    else if (await richtIn(ctx, s, WIS)) zet(db, s.id, { taak: 0, volgende_at: Date.now() + WISTIJD });
  }
  if (nietMeerNodig(ctx, s)) zet(db, s.id, { order_id: null });
  const nu = eentje(db, s.id)!;
  if (nu.dienst && Date.now() - nu.gekeken_at > 20 * UUR && (await huurstand(ctx, nu)).stand === "weg") return;
  await huur(ctx, eentje(db, s.id)!);
}

/** Vaker dan dit lukt het inrichten niet meer vanzelf. */
const POGINGEN = 5;
/** Eén server een stap verder. Lukt het niet, dan later opnieuw; blijft het misgaan bij het inrichten, dan hoort de eigenaar het. */
export const ronde1 = (ctx: Ctx, id: string) => withLock(`ovh:${id}`, async () => {
  const s = eentje(ctx.db, id);
  if (!s || s.stand === "weg" || s.volgende_at > Date.now()) return;
  try {
    await stap(ctx, s);
    if (s.pogingen && eentje(ctx.db, id)!.stand === s.stand) zet(ctx.db, id, { pogingen: 0, fout: null });
  } catch (e) {
    const n = s.pogingen + 1, zin = (e as Error).message, wacht = e instanceof ApiError && e.wachtMs ? e.wachtMs : Math.min(n * n * MIN, UUR);
    zet(ctx.db, id, { pogingen: n, fout: zin, volgende_at: Date.now() + wacht });
    if (n === POGINGEN && ["inrichten", "wissen"].includes(eentje(ctx.db, id)!.stand)) await kijkNa(ctx, eentje(ctx.db, id)!);
  }
});

export async function ovhRonde(ctx: Ctx) {
  if (!heeftOvh(ctx)) return;
  const rij = maxTegelijk(5);
  await Promise.all(alle(ctx.db).map((s) => rij(() => ronde1(ctx, s.id))));
}

// ───────── Aan, uit, naam ─────────

export async function stroom(ctx: Ctx, s: OvhServer, wat: "start" | "stop" | "reboot") {
  await ovhApi(ctx).vraag("POST", `${vps(s)}/${wat}`);
  if (wat !== "reboot" && (s.stand === "draait" || s.stand === "uit")) zet(ctx.db, s.id, { stand: wat === "stop" ? "uit" : "draait" });
}
/** Reverse DNS voor beide adressen. */
export async function naamTerug(ctx: Ctx, s: OvhServer, hostname: string) {
  for (const ip of [s.ipv4, s.ipv6]) if (ip) await ovhApi(ctx).vraag("PUT", `${vps(s)}/ips/${encodeURIComponent(ip)}`, { reverse: `${hostname}.` });
}

/** Wat de eigenaar bij `nakijken` kan doen: het bestelnummer invullen, of zeggen dat er niets gekocht is. */
export async function losOp(ctx: Ctx, id: string, x: { bestelling?: number; weg?: boolean }) {
  const s = eentje(ctx.db, id);
  if (!s || s.stand !== "nakijken") throw nietNu("kopen_dicht", "Deze server hoeft niet nagekeken te worden");
  if (x.weg) zet(ctx.db, id, { stand: "weg", order_id: null });
  else if (x.bestelling) { zet(ctx.db, id, { stand: "besteld", bestelling: x.bestelling }); await ronde1(ctx, id); }
}

