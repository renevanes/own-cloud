/** Beheerhandelingen: opzeggen (klant), opschorten, hervatten, opnieuw proberen en opruimen (CLI). */
import { type OrderRow, getOrder, getCustomer, orderState, patchState, setStatus, event } from "./db.js";
import { type Ctx, bundleOf, setStep, getSteps, withLock } from "./context.js";
import { newApiKey, saveKit, provisionOrder, isCentral } from "./provision.js";
import { mailKlant, trySend } from "./mail.js";
import type { Bundle, ServerProviderId } from "./config.js";
import { type OrderServer, PROXIED, hasProvider, isProxied, proxiedServers, revokeServerToken, serverApi, providerName } from "./servers.js";
import { vanOrder } from "./ovh/stand.js";
import { geefVrij } from "./ovh/werk.js";
import { ApiError } from "./aanroep.js";
import { todayNl } from "./dag.js";
import { isApart, nietApart } from "./apart/soort.js";
import { writeSecrets, readSecrets } from "./invoer.js";
import { betaalStand, openstaand } from "./incasso.js";
import { betaaldTot, lopendJaar } from "./prijs/jaarstand.js";
import { dateNl, euro, fromCents, toCents } from "./bedrag.js";

/** `herroepen`: binnen de bedenktijd ontbonden. Dan stopt het vandaag, ook na een gewone opzegging, en mailt herroepen.ts zelf. */
export async function cancelOrder(ctx: Ctx, orderId: string, opts: { herroepen?: boolean } = {}) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    if (o.status === "cancelled") {
      if (opts.herroepen && (!o.ends_at || o.ends_at > todayNl())) ctx.db.prepare("UPDATE orders SET ends_at = ? WHERE id = ?").run(todayNl(), o.id);
      return { endsAt: getOrder(ctx.db, orderId)!.ends_at ?? todayNl() };
    }
    const cust = getCustomer(ctx.db, o.customer_id)!;
    if (o.mollie_subscription_id && cust.mollie_customer_id) {
      try { await ctx.apis.mollie.cancelSubscription(cust.mollie_customer_id, o.mollie_subscription_id); }
      catch (e) { if (!(e instanceof ApiError && (e.status === 404 || e.status === 410))) throw e; }
    }
    const jaar = lopendJaar(ctx, o), endsAt = o.paid_at && !opts.herroepen ? betaaldTot(ctx, o) : todayNl();
    ctx.db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = ?, ends_at = ? WHERE id = ?").run(Date.now(), endsAt, o.id);
    event(ctx.db, o.id, "cancelled", { endsAt });
    if (o.paid_at && !opts.herroepen) {
      // Wat nog openstaat, vervalt niet met het opzeggen.
      const cents = openstaand(ctx, o.id).reduce((n, p) => n + toCents(p.amount ?? o.amount), 0);
      const open = cents ? `\n\nEr staat nog ${euro(fromCents(cents))} open. Dat betaal je in de app, onder Abonnement.` : "";
      await mailKlant(ctx.mail, cust, "Je abonnement is opgezegd", isApart(o)
        ? `Hallo,\n\nJe abonnement voor hulp bij ${o.domain} is opgezegd. Er wordt niets meer afgeschreven. Tot ${dateNl(endsAt)} kun je nog om hulp vragen. Je cloud blijft gewoon draaien: de servers staan op jouw naam.${open}\n\nGroet,\nEigen Cloud Dienst`
        : `Hallo,\n\nJe abonnement voor ${o.domain} is opgezegd. Er wordt niets meer afgeschreven. Alles blijft werken tot ${dateNl(endsAt)}; daarna bewaren we je gegevens nog 30 dagen, zodat je ze kunt meenemen.${jaar ? " Je legde een jaar vast, dus voor de maanden tot die dag krijg je geen geld terug." : ""}\n\nToch doorgaan? Dat kan tot die tijd in de app, onder Abonnement.${o.domain_mode === "register" || o.domain_mode === "transfer" ? "\n\nWil je je domeinnaam houden? Vraag dan in de app een verhuiscode aan." : ""}${open}\n\nGroet,\nEigen Cloud Dienst`);
      await trySend(ctx.mail, ctx.cfg.adminEmail, `Opgezegd: ${o.domain}`, `Bestelling ${o.id} (${cust.email}) loopt af op ${endsAt}.${isApart(o) ? "" : ` Opruimen daarna: npm run dienst:cli -- opruimen ${o.id} --zeker`}`);
    }
    return { endsAt };
  });
}

export interface ProjectServer { provider: ServerProviderId; zone: string; id: string; state: string; name: string; type: string | null; created: string | null }

/**
 * Alle servers van een bestelling: in het Scaleway-project van de klant en, via het token van de Dienst, bij UpCloud en
 * Hetzner (label eigen-order). Draaiend heet overal "running".
 */
export async function projectServers(ctx: Ctx, o: OrderRow): Promise<ProjectServer[]> {
  const st = orderState(o);
  const b = bundleOf(ctx, o.bundle);
  const out: ProjectServer[] = [];
  if (st.projectId) for (const zone of zones(b ? [b] : [])) for (const s of await ctx.apis.scaleway.servers(zone, st.projectId)) out.push(vanScaleway(zone, s));
  for (const s of await proxiedServers(ctx, o)) out.push(vanProxy(s));
  return out;
}
const vanScaleway = (zone: string, s: { id: string; name: string; state: string; creation_date: string; commercial_type?: string }): ProjectServer => ({ provider: "scaleway", zone, id: s.id, state: s.state, name: s.name, type: s.commercial_type ?? null, created: s.creation_date ?? null });
const vanProxy = (s: OrderServer): ProjectServer => ({ provider: s.provider, zone: s.region, id: s.id, state: s.running ? "running" : s.state, name: s.name, type: s.size || null, created: s.created || null });
/** Waar servers bij Scaleway kunnen staan: de plekken uit deze bundels en de gewone. */
const zones = (bundels: Bundle[]) => [...new Set([...bundels.flatMap((b) => b.placement.filter((p) => p.provider === "scaleway").map((p) => p.region)), "nl-ams-1", "nl-ams-2", "nl-ams-3", "fr-par-1", "fr-par-2", "pl-waw-1"])];

/**
 * De servers van alle klanten in één keer, per Scaleway-project of per bestelling (`eigen-order`). Bij honderden klanten scheelt dat duizenden
 * vragen per uur. Een aanbieder die niet antwoordt staat in `fouten`; van de andere klopt de telling dan nog.
 */
export async function alleServers(ctx: Ctx) {
  const per = new Map<string, ProjectServer[]>(), fouten: string[] = [];
  const bij = (sleutel: string, s: ProjectServer) => { const l = per.get(sleutel); if (l) l.push(s); else per.set(sleutel, [s]); };
  const probeer = async (wat: string, doe: () => Promise<void>) => { try { await doe(); } catch (e) { fouten.push(`${wat}: ${(e as Error).message}`); } };
  await Promise.all([
    probeer("Scaleway", async () => { for (const zone of zones(ctx.cfg.bundles)) for (const s of await ctx.apis.scaleway.alleServers(zone)) bij(s.project, vanScaleway(zone, s)); }),
    ...PROXIED.filter((p) => hasProvider(ctx, p)).map((p) => probeer(providerName(p), async () => { for (const s of await serverApi(ctx, p).orderServers()) bij(s.order, vanProxy(s.info)); })),
  ]);
  return { per, fouten };
}

/** Een server van een bestelling uitzetten, bij welke aanbieder hij ook staat. */
export async function powerOffServer(ctx: Ctx, s: Pick<ProjectServer, "provider" | "zone" | "id">) {
  if (isProxied(s.provider)) await serverApi(ctx, s.provider).powerOff(s.id);
  else await ctx.apis.scaleway.serverAction(s.zone, s.id, "poweroff");
}

/** Weer aanzetten wat bij het opschorten is uitgezet. */
async function powerOnServer(ctx: Ctx, s: Pick<ProjectServer, "provider" | "zone" | "id">) {
  if (isProxied(s.provider)) await serverApi(ctx, s.provider).powerOn(s.id);
  else await ctx.apis.scaleway.serverAction(s.zone, s.id, "poweron");
}

/** Sleutel intrekken en servers uitzetten. Gegevens blijven staan. */
export async function suspendOrder(ctx: Ctx, orderId: string) {
  nietApart(getOrder(ctx.db, orderId)!);
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    const st = orderState(o);
    const log: string[] = [];
    if (st.apiKeyAccess) {
      await ctx.apis.scaleway.reqOr404("DELETE", `/iam/v1alpha1/api-keys/${encodeURIComponent(st.apiKeyAccess)}`);
      patchState(ctx.db, o.id, { apiKeyAccess: null });
      writeSecrets(ctx, o.id, { apiKey: undefined });
      log.push(`API-sleutel ${st.apiKeyAccess} ingetrokken`);
    }
    if (st.serverTokenHash) {
      revokeServerToken(ctx, o.id);
      writeSecrets(ctx, o.id, { serverToken: undefined });
      log.push("Toegang tot servers via de Dienst ingetrokken");
    }
    const uitgezet: Pick<ProjectServer, "provider" | "zone" | "id" | "name">[] = [];
    for (const s of await projectServers(ctx, o)) {
      if (s.state !== "running") continue;
      await powerOffServer(ctx, s);
      uitgezet.push({ provider: s.provider, zone: s.zone, id: s.id, name: s.name });
      log.push(`Server ${s.name || s.id} (${s.provider === "scaleway" ? "" : `${providerName(s.provider)} `}${s.zone}) uitgezet`);
    }
    patchState(ctx.db, o.id, { suspendedFrom: o.status, uitgezet });
    setStatus(ctx.db, o.id, "suspended", "Opgeschort");
    event(ctx.db, o.id, "suspended", log);
    const cust = getCustomer(ctx.db, o.customer_id)!;
    const open = openstaand(ctx, o.id).reduce((n, p) => n + toCents(p.amount ?? o.amount), 0);
    await mailKlant(ctx.mail, cust, "Je cloud is opgeschort",
      `Hallo,\n\nJe cloud voor ${o.domain} is opgeschort en de servers staan uit. Je gegevens blijven bewaard.\n\n${open ? `Er staat ${euro(fromCents(open))} open. Betaal dat in de app, onder Abonnement. Daarna zetten we je cloud weer aan.` : "Neem contact met ons op om hem weer aan te zetten."}\n\nGroet,\nEigen Cloud Dienst`);
    return log;
  });
}

/** Nieuwe sleutel en pakket, en de servers weer aan. De console van de klant neemt het nieuwe pakket over (src/console/bundel.ts). */
export async function resumeOrder(ctx: Ctx, orderId: string) {
  return withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    if (o.status !== "suspended") throw new Error(`Bestelling staat op '${o.status}', niet op opgeschort`);
    await newApiKey(ctx, o.id);
    const ready = !!o.kit_enc;
    if (ready) saveKit(ctx, o.id);
    for (const s of orderState<{ uitgezet?: Pick<ProjectServer, "provider" | "zone" | "id" | "name">[] }>(o).uitgezet ?? []) {
      await powerOnServer(ctx, s).catch((e) => event(ctx.db, o.id, "server-aan-error", { server: s.name || s.id, fout: (e as Error).message }));
    }
    patchState(ctx.db, o.id, { uitgezet: null, suspendedFrom: null, toegangAt: Date.now() });
    // Staat er nog iets open, dan blijft dat te zien en te betalen.
    const stand = betaalStand(ctx, getOrder(ctx.db, o.id)!);
    setStatus(ctx.db, o.id, stand);
    event(ctx.db, o.id, "resumed");
    const cust = getCustomer(ctx.db, o.customer_id)!;
    await mailKlant(ctx.mail, cust, "Je cloud kan weer aan",
      `Hallo,\n\nJe cloud voor ${o.domain} is niet langer opgeschort. Je servers gaan weer aan.\n\nOpen nu één keer de app of je beheerconsole. Die haalt je nieuwe toegang op, zodat ook je opslag weer werkt.\n\nGroet,\nEigen Cloud Dienst`);
    return stand;
  });
}

/** Mislukte bestelling opnieuw proberen vanaf de stap die misging. */
export async function retryOrder(ctx: Ctx, orderId: string) {
  await withLock(orderId, async () => {
    const o = getOrder(ctx.db, orderId)!;
    if (o.status !== "failed" && o.status !== "provisioning") throw new Error(`Bestelling staat op '${o.status}'; alleen 'failed' of 'provisioning' kan opnieuw`);
    for (const s of getSteps(ctx.db, o.id)) if (s.state === "fail" || s.state === "busy") setStep(ctx.db, o.id, s.id, "wait");
    ctx.db.prepare("UPDATE orders SET status = 'provisioning', error = NULL, attempts = 0, next_attempt_at = 0 WHERE id = ?").run(o.id);
    event(ctx.db, o.id, "retry");
  });
  return provisionOrder(ctx, orderId);
}

/**
 * Na opzegging: IAM-applicatie (met sleutels en policy) en maildomein weg. Een gratis adres van de
 * adressendienst blijft bewust staan: de klant kan het met zijn overdrachtscode naar een andere aanbieder
 * meenemen. Vrijgeven kan daarna met releaseAdres (dienst:cli -- adres-vrijgeven). Zonder `sure` alleen
 * een overzicht van wat er zou gebeuren. Servers, volumes en buckets: zie BROKER.md (handmatig).
 */
export async function cleanupOrder(ctx: Ctx, orderId: string, sure: boolean) {
  nietApart(getOrder(ctx.db, orderId)!);
  const o = getOrder(ctx.db, orderId)!;
  if (o.status !== "cancelled") throw new Error(`Alleen een opgezegde bestelling kan worden opgeruimd (deze staat op '${o.status}')`);
  const st = orderState(o);
  const scw = ctx.apis.scaleway;
  const plan: string[] = [];
  if (st.policyId) plan.push(`IAM-policy ${st.policyId} verwijderen`);
  if (st.applicationId) plan.push(`IAM-applicatie ${st.applicationId} verwijderen (met alle API-sleutels)`);
  if (st.temDomainId) plan.push(`Maildomein ${st.temDomainId} intrekken`);
  plan.push("DNS-toegang van het cluster intrekken");
  if (st.serverTokenHash) plan.push("Toegang tot servers via de Dienst intrekken");
  const servers = await projectServers(ctx, o).catch(() => [] as ProjectServer[]);
  const gehuurd = vanOrder(ctx.db, o.id);
  if (gehuurd.length) plan.push(gehuurd.length === 1 ? "Eén server bij OVHcloud wissen en vrijgeven" : `${gehuurd.length} servers bij OVHcloud wissen en vrijgeven`);
  const manual = [
    ...servers.filter((s) => s.provider !== "ovh").map((s) => s.provider === "scaleway"
      ? `Server ${s.name || s.id} (${s.zone}, ${s.state}) — zelf verwijderen in de Scaleway-console (met volumes)`
      : `Server ${s.name || s.id} (${providerName(s.provider)} ${s.zone}, ${s.state}) — zelf verwijderen in de ${providerName(s.provider)}-console (label eigen-order=${o.id}, met schijven)`),
    ...(st.projectId ? [`Buckets in project ${st.projectId} — eerst leegmaken (object-lock!), daarna het project verwijderen`] : []),
    isCentral(o)
      ? `Gratis adres ${o.domain} blijft bij de adressendienst op jouw naam staan, zodat de klant het met zijn overdrachtscode kan meenemen. Niet meer nodig? npm run dienst:cli -- adres-vrijgeven ${o.id} --zeker`
      : `DNS-zone ${o.domain} bij deSEC en de domeinnaam bij Openprovider blijven staan tot de klant verhuist of de domeinnaam vervalt`,
  ];
  if (!sure) return { done: [] as string[], plan, manual };
  const done: string[] = [];
  return withLock(orderId, async () => {
    if (st.policyId) { await scw.reqOr404("DELETE", `/iam/v1alpha1/policies/${st.policyId}`); done.push("IAM-policy verwijderd"); }
    if (st.applicationId) { await scw.reqOr404("DELETE", `/iam/v1alpha1/applications/${st.applicationId}`); done.push("IAM-applicatie en sleutels verwijderd"); }
    if (st.temDomainId) { await scw.reqOr404("POST", `/transactional-email/v1alpha1/regions/fr-par/domains/${st.temDomainId}/revoke`, {}); done.push("Maildomein ingetrokken"); }
    for (const s of gehuurd) await geefVrij(ctx, s.id);
    if (gehuurd.length) done.push("Servers bij OVHcloud vrijgegeven");
    ctx.db.prepare("UPDATE orders SET dns_token_hash = NULL, kit_enc = NULL WHERE id = ?").run(o.id);
    revokeServerToken(ctx, o.id);
    writeSecrets(ctx, o.id, { apiKey: undefined, dnsToken: undefined, serverToken: undefined });
    patchState(ctx.db, o.id, { policyId: null, applicationId: null, apiKeyAccess: null, temDomainId: null, cleanedAt: Date.now() });
    done.push("DNS-toegang en pakket gewist");
    event(ctx.db, o.id, "cleanup", done);
    return { done, plan, manual };
  });
}

/**
 * Gratis adres van een opgezegde bestelling teruggeven aan de adressendienst: zone, verwijzing en ons token
 * gaan weg; na 30 dagen kan iemand anders de naam krijgen. Zonder `sure` alleen wat er zou gebeuren.
 */
export async function releaseAdres(ctx: Ctx, orderId: string, sure: boolean) {
  const o = getOrder(ctx.db, orderId)!;
  if (!isCentral(o)) throw new Error("Deze bestelling heeft geen gratis adres van de adressendienst");
  if (o.status !== "cancelled") throw new Error(`Alleen bij een opgezegde bestelling (deze staat op '${o.status}')`);
  if (!ctx.apis.adres) throw new Error("BROKER_ADRES_URL is niet ingesteld");
  const plan = [`${o.domain} vrijgeven bij de adressendienst: de zone met alle records van de klant wordt verwijderd`, "De naam is na 30 dagen weer vrij voor anderen"];
  if (!sure) return { done: [] as string[], plan };
  return withLock(orderId, async () => {
    if (!readSecrets(ctx, o).zoneToken) throw new Error("Dit adres is al vrijgegeven of overgenomen");
    let r: { vrijVanaf?: string } | null = null;
    try { r = await ctx.apis.adres!.release(o.domain); }
    catch (e) {
      // 403: inmiddels bij een andere aanbieder (de klant is overgestapt); 404: al vrijgegeven.
      if (!(e instanceof ApiError && (e.status === 403 || e.status === 404))) throw e;
    }
    writeSecrets(ctx, o.id, { zoneToken: undefined, transferCode: undefined });
    patchState(ctx.db, o.id, { adresReleasedAt: Date.now() });
    event(ctx.db, o.id, "adres-vrijgegeven", r ?? "al weg of overgenomen");
    return { done: [r ? `${o.domain} vrijgegeven; weer beschikbaar vanaf ${r.vrijVanaf?.slice(0, 10)}` : `${o.domain} was al vrijgegeven of hoort nu bij een andere aanbieder`], plan };
  });
}
