/**
 * Twee aanbieders voor "Mijn cloud": UpCloud en Scaleway. Je gegevens staan altijd in de opslag van allebei; je cloud draait
 * op één server, bij één van de twee. 'naar-scaleway' en 'naar-upcloud' zetten hem over:
 *
 *   alles in beide opslagplaatsen → oude server uit → nieuwe server haalt alles terug
 *
 * De oude server blijft uitgezet staan tot 'oude-server-weg'. Hij mag nooit meer aan.
 *
 * Er zijn nooit twee servers tegelijk aan: twee leiders zouden elkaars wijzigingen ongeldig maken. Kan de oude niet worden
 * uitgezet, dan gaat het niet door. Elke stap kan opnieuw; "naar X" terwijl je cloud al bij X draait, doet niets.
 * Alles komt uit de opslag bij Scaleway, dus het werkt ook als er bij UpCloud niets meer is.
 */
import { listChain } from "../cluster/backup.js";
import { overleg, verseBackup } from "./versebackup.js";
import { vervangReserve } from "./reservevervangen.js";
import { schoneSchijf } from "./reserveschijf.js";
import { oudeSchijf } from "../cluster/zelfdeserver.js";
import { hoofdBijwerken } from "./hoofdbijwerken.js";
import { serversBijwerken } from "./serversbijwerken.js";
import { herstelServer, poorten, verslagWeg } from "./reserveherstellen.js";
import { resolveImage, type NodeInfo } from "../cluster/updates.js";
import { keysFor } from "../cluster/config.js";
import { rpc } from "../cluster/transport.js";
import { standVoorEigenaar } from "./standeigenaar.js";
import crypto from "node:crypto";
import { resolve4 } from "node:dns/promises";
import { sleep } from "../cluster/adapters/http.js";
import { ScalewayProvider, kopieNaam } from "../cluster/adapters/scaleway.js";
import { UpCloudProvider } from "../cluster/adapters/upcloud.js";
import { UpCloudOpslag } from "../cluster/adapters/upcloud-opslag.js";
import { getAdapter } from "../cluster/adapters.js";
import type { Kwijt } from "../cluster/kwijt.js";
import type { RaftStatus } from "../cluster/raft.js";
import type { HoofdStand } from "../cluster/reserve.js";
import { adminProof, BACKUP_ROUTE, prepareStore, provisionFirstNode, readManifest, saveAdminCopy } from "../cluster/admin.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { pickSize } from "./catalog.js";
import { sleutelWerkt } from "../cluster/opslagmaken.js";
import { opslagBij } from "./opslagbij.js";
import { eigenOf, geefServersAccount, KOPIE, koppelKopie } from "./kopie.js";
import { laatAdresVolgen, vergelijkDns } from "./adresvolgt.js";
import { dunBackupsUit } from "./backupsuitdunnen.js";
import { wisWeggegooid } from "./weggegooidwissen.js";
import { kijkOpslagsoorten } from "./opslagsoorten.js";
import { proefOvername } from "./overname.js";
import { laatVerbruikLezen } from "./rekeninglezen.js";
import { APP, zetReserveAan } from "./reserve.js";
import { scw, scwProject } from "./extras.js";
import { inlogbewijs, EXTRA, SLEUTEL, TWEEDE, TWEEDE_BUCKET, metGeduld, openSleutel, slot, tweedeConfig, verpakSleutel, vraagServer, webserverKlaar, zoekExtra, type Actie, type Antwoord, type Opties } from "./mijncloud-basis.js";

type Plek = "upcloud" | "scaleway";
const NAAM = { upcloud: "UpCloud", scaleway: "Scaleway" };
const CLUSTER = "mijn-cloud", ZONE = "nl-ams-1";
const stad = (region: string | null) => ["scaleway", "hetzner", "upcloud"].flatMap((a) => getAdapter(a)!.servers!.regions).find((r) => r.id === region)?.city ?? "Amsterdam";
/** Alles wat met een reserve ernaast nog kan. */
const MET_RESERVE: Actie[] = ["status", "reserve-herstarten", "reserve-herstellen", "reserve-vervangen", "reserve-schone-schijf", "oude-schijf-weg", "hoofd-bijwerken", "servers-bijwerken", "reserve", "reserve-upcloud", "tweede-opslag", "kopie-upcloud", "overname-proef", "adres-volgt", "dns-vergelijken", "opslagsoorten", "verbruik-lezen", "back-ups-uitdunnen", "pasje-aan", "noodsleutel-aan"];
type Uitkomst = { domein: string | null; draait: boolean; wachtOpDns?: boolean; ip?: string; reserveIp?: string; gezondheid?: string[] };

/** Staat er in de kopie bij Scaleway meer dan één server? Dan kan de hoofdcloud ook bij UpCloud staan. */
const heeftReserve = async (o: Opties) => {
  const c = (await zoekExtra(o).catch(() => null))?.c, m = c && await readManifest(c).catch(() => null);
  return !!m && m.nodes.filter((n) => n.status !== "removed").length > 1;
};

/** `null`: je cloud draait niet bij Scaleway en je wisselt niet, dus mijncloud.ts gaat gewoon verder. */
export async function wissel(actie: Actie, o: Opties): Promise<Uitkomst | null> {
  const naar: Plek | null = actie === "naar-scaleway" ? "scaleway" : actie === "naar-upcloud" ? "upcloud" : null;
  const sleutel = o.backup!, wacht = o.wachtMs ?? 5000, vraag = metGeduld(o.vraag ?? vraagServer, wacht), webserver = o.webserver ?? webserverKlaar, met = o.overleg ?? overleg;
  const stap = (s: string) => o.log(`✓ ${s}`);
  /** Rechtstreeks en niet via `list`: die slaat een zone met een fout over, en hier moet een fout een fout zijn. */
  const bijScaleway = async (alleenAan = false) => ((await scw("GET", `/instance/v1/zones/${ZONE}/servers?tags=${encodeURIComponent(`cluster=${CLUSTER}`)}&per_page=100`, sleutel.secretKey))?.servers ?? [])
    .filter((s: { state?: string }) => !alleenAan || s.state !== "stopped").map((s: { id: string; public_ips?: { id: string }[] }) => `${ZONE}/${s.id}/${s.public_ips?.[0]?.id ?? ""}`) as string[];
  if (!naar) {
    // Alleen kijken of er bij Scaleway iets draait. Is Scaleway er even niet, dan mag er bij UpCloud niets nieuws beginnen.
    let daar: string[];
    try { daar = await bijScaleway(true); } catch (e) {
      if (actie === "opzetten" || actie === "opnieuw" || actie === "vernieuwen") throw new Error(`Bij Scaleway is niet na te gaan of je cloud daar draait; er is niets veranderd. Is alles daar voorgoed weg en antwoordt je cloud niet, kies dan 'terug-uit-upcloud'. ${(e as Error).message}`);
      return null;
    }
    if (!daar.length && actie !== "oude-server-weg" && !(await heeftReserve(o))) return null;
  }

  const project = await scwProject(sleutel.accessKey, sleutel.secretKey);
  const upVelden = { token: o.upcloudToken, disk: "50" }, scwVelden = { secretKey: sleutel.secretKey, projectId: project, disk: "25" };
  const kant = {
    upcloud: { velden: upVelden as Record<string, string>, regio: o.regio || "nl-ams1", beheer: new UpCloudProvider(upVelden), servers: async () => (await new UpCloudProvider(upVelden).list(CLUSTER)).map((s) => s.serverId) },
    scaleway: { velden: scwVelden as Record<string, string>, regio: ZONE, beheer: new ScalewayProvider(scwVelden), servers: () => bijScaleway() },
  };

  const gevonden = await zoekExtra(o);
  if (!gevonden) throw new Error("Bij Scaleway staat nog geen kopie van je cloud. Kies eerst 'back-up'.");
  const { masterKey, c } = gevonden, extra = c.stores.find((s) => s.name === EXTRA)!;
  const manifest = await readManifest(c);
  const actief = manifest?.nodes.filter((n) => n.status !== "removed") ?? [];
  if (!manifest || !actief.length) throw new Error("In de kopie staat niet waar je cloud draait. Kies eerst 'back-up'.");
  // Met een reserve telt de server die nu leidt.
  const metReserve = actief.length > 1, hoofd = actief.find((n) => n.id === manifest.leader) ?? actief[0];
  if (metReserve && !MET_RESERVE.includes(actie)) throw new Error("Je cloud heeft een reserve. Wisselen doe je dan in de app, bij je servers, met 'Hoofdcloud maken'. Er is niets veranderd.");
  if (!(hoofd.provider in kant)) throw new Error("Wisselen kan alleen als je cloud bij UpCloud of bij Scaleway draait");
  const van = hoofd.provider as Plek, oudIp = hoofd.ipv4, domein = c.domain!, host = `cloud.${domein}`;
  /** Er kunnen er meer zijn, bij verschillende aanbieders. */
  const reserves = (bij: Plek) => actief.filter((n) => n !== hoofd && n.kind === "data" && n.provider === bij);
  const leeft = async (ip: string | null) => !!ip && (await vraag(ip, host, "/healthz").catch(() => null))?.status === 200;
  const dnsKlopt = async (ip: string) => (await (o.zoekAdres ?? resolve4)(host).catch(() => [] as string[])).includes(ip);
  const dnsUitleg = () => {
    o.log(`○ Nu nog de DNS-regel: laat het A-record *.<domein van je cloud> naar je server bij ${NAAM[naar ?? van]} wijzen. Het adres staat daar bij Servers of Instances.`);
    o.log("  Je cloud haalt daarna zelf zijn certificaat op. Duurt dat lang, kies dan 'herstarten'.");
  };

  if (actie === "oude-server-weg") {
    if (!(await leeft(oudIp))) throw new Error("Je cloud antwoordt niet. Dan blijft de oude server voor de zekerheid staan.");
    const ander: Plek = van === "scaleway" ? "upcloud" : "scaleway", lijst = await kant[ander].servers();
    for (const s of lijst) await kant[ander].beheer.destroy(s);
    if (lijst.length) stap(`De oude server bij ${NAAM[ander]} is weg; de opslag daar blijft`); else stap("Er is geen oude server meer");
    return { domein, draait: true };
  }
  if (!naar) {
    if (van !== "scaleway" && !metReserve) throw new Error("Bij Scaleway staat een server van een wissel die niet af is. Kies 'naar-upcloud' of 'naar-scaleway' om hem af te maken.");
    const ok = await leeft(oudIp);
    if (actie === "status") {
      o.log(`  Je cloud draait bij ${NAAM[van]} in ${stad(hoofd.region)}`);
      for (const n of actief) if (n !== hoofd) o.log(`  ${n.kind === "witness" ? "Getuige" : "Reserve"} in ${stad(n.region)}: ${n.status === "ready" ? "klaar" : "wordt aangesloten"}`);
      o.log(`  Laatste back-up: ${new Date(manifest.updated).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" })}`);
      const versie = ok ? (await vraag(oudIp!, host, "/api/login/info").catch(() => null))?.json?.version : null;
      if (versie) o.log(`  Versie ${versie}`);
      if (ok) o.log("✓ Je cloud draait");
      else if (oudIp && await webserver(oudIp, host)) { if (await dnsKlopt(oudIp)) o.log("○ De DNS-regel klopt, maar het certificaat is er nog niet. Met 'herstarten' gaat dat meteen."); else dnsUitleg(); }
      else o.log("✗ Je server antwoordt niet. Kies 'naar-scaleway' om hem te vervangen, of 'naar-upcloud'.");
      const reserveIp = actief.find((n) => n !== hoofd && n.kind === "data")?.ipv4;
      if (reserveIp) o.log(await leeft(reserveIp) ? "✓ De reserve antwoordt ook zelf, met een geldig certificaat" : "○ De reserve heeft nog geen eigen certificaat. Dat komt vanzelf; tot die tijd is hij nog niet rechtstreeks te bereiken.");
      const gezondheid: string[] | undefined = ok && o.metGezondheid ? o.wachtwoord ? await standVoorEigenaar(vraag, oudIp!, host, o.wachtwoord, masterKey, Date.now(), async () => (await met.stand(c)).live) : [] : undefined;
      if (gezondheid && reserveIp) {
        const pagina = await vraag(reserveIp, host, "/healthz").then((a) => String(a.status), (e) => (e as Error).message);
        gezondheid.unshift(`reserve: /healthz geeft ${pagina}, webserver ${await webserver(reserveIp, host) ? "antwoordt" : "antwoordt niet"}, clusterpoort ${await met.leeft(`http://${reserveIp}:${c.clusterPort}`)}`);
        // Ruimte en wat hij nog moet ophalen: dat weet alleen de reserve zelf; zijn webadres geeft het antwoord van de leider.
        const eigen = await rpc<NodeInfo>(keysFor(c).cluster, `http://${reserveIp}:${c.clusterPort}`, { type: "nodeInfo" }, 5000).catch(() => null);
        gezondheid.unshift(`reserve meet zelf: ${JSON.stringify({ ruimte: eigen?.ruimte, mist: eigen?.mist, kwijt: eigen?.kwijt, slot: eigen?.slot, aan: eigen?.aan })}`);
        const leider = await rpc<NodeInfo>(keysFor(c).cluster, `http://${oudIp}:${c.clusterPort}`, { type: "nodeInfo" }, 5000).catch(() => null);
        gezondheid.unshift(`hoofdcloud meet zelf: ${JSON.stringify({ ruimte: leider?.ruimte, mist: leider?.mist, kwijt: leider?.kwijt, slot: leider?.slot, aan: leider?.aan })}`);
        // Hoelang draait elke server al, en wanneer stond hij stil (met de vraag aan de database waar het door kwam)?
        for (const [naam, ip] of [["hoofdcloud", oudIp], ["reserve", reserveIp]]) {
          const st = await rpc<RaftStatus>(keysFor(c).cluster, `http://${ip}:${c.clusterPort}`, { type: "status" }, 5000).catch(() => null);
          gezondheid.unshift(`${naam} draait ${st?.draaitMs === undefined ? "?" : Math.round(st.draaitMs / 1000)} s, stond stil: ${JSON.stringify(st?.haperingen ?? null)}`);
        }
        const kwijt = await rpc<{ lijst?: Kwijt[] }>(keysFor(c).cluster, `http://${oudIp}:${c.clusterPort}`, { type: "kwijt" }, 10_000).catch(() => null);
        for (const k of kwijt?.lijst ?? []) gezondheid.push(`kwijt: ${JSON.stringify(k)}`);
        const scwReserve = actief.find((n) => n !== hoofd && n.kind === "data" && n.provider === "scaleway");
        if (scwReserve && !(await leeft(reserveIp))) gezondheid.unshift(...await Promise.all([
          poorten(reserveIp, [22, 25, 80, 443, 993, c.clusterPort, 9]).then((p) => `reserve poorten: ${p}`),
          verslagWeg(c.stores.map((st) => makeStore(st))).then((v) => `reserve verslagweg: ${v}`),
          kant.scaleway.servers().then((l) => Promise.all(l.map((s) => kant.scaleway.beheer.kijk(s)))).then((l) => `reserve bij Scaleway: ${JSON.stringify(l)}`),
        ].map((p) => p.catch((e: Error) => `reserve: ${e.message}`))));
        // Hoeveel een server moet ophalen als hij zijn database uit de opslag terughaalt, en hoe lang alleen al de lijst duurt.
        for (const st of c.stores) {
          const t0 = Date.now(), k = await listChain(makeStore(st)).catch(() => null), nieuwste = k?.snapshots[0];
          gezondheid.unshift(k ? `opslag ${st.name}: ${k.snapshots.length} volledige back-ups (laatste ${nieuwste ? new Date(nieuwste.ts).toISOString().slice(5, 16) : "geen"}, stand ${nieuwste?.seq}), ${k.segments.length} delen, ${k.segments.filter((x) => x.end > (nieuwste?.seq ?? 0)).length} daarna (tot ${k.segments.at(-1)?.end}); lijst duurde ${Date.now() - t0} ms` : `opslag ${st.name}: niet te lezen`);
        }
      }
      return { domein, draait: ok, ...(gezondheid ? { gezondheid } : {}), ...(oudIp ? { ip: oudIp } : {}), ...(reserveIp ? { reserveIp } : {}) };
    }
    if (actie === "noodsleutel-aan") {
      if (!o.noodsleutel) throw new Error("Zet eerst NOODSLEUTEL bij de omgeving 'noodgeval' in GitHub; er is niets veranderd");
      // Eerst overal wegzetten en teruglezen. Gaat er iets mis, dan openen de oude en de nieuwe allebei nog; daarna kan het gewoon opnieuw.
      for (const s of c.stores) {
        const st = makeStore(s);
        await st.put(SLEUTEL, verpakSleutel(masterKey, o.noodsleutel));
        const terug = await st.getBuffer(SLEUTEL);
        if (!terug || openSleutel(terug, { wachtwoord: "", noodsleutel: o.noodsleutel }) !== masterKey) throw new Error("De noodsleutel staat nog niet overal goed. Laat CLOUD_WACHTWOORD staan en kies opnieuw 'noodsleutel-aan'.");
      }
      await oudeOpslagUpcloud();
      stap(`De noodsleutel opent nu je back-ups, op alle ${c.stores.length} plekken`);
      o.log("○ CLOUD_WACHTWOORD mag nu weg uit GitHub. Kies daarna in de app een nieuw wachtwoord.");
      return { domein, draait: ok, ...(oudIp ? { ip: oudIp } : {}) };
    }
    if (actie === "pasje-aan") {
      if (!o.wachtwoord) throw new Error("Hiervoor is één keer CLOUD_WACHTWOORD nodig; er is niets veranderd");
      // Eén keer met het wachtwoord; daarna is dat voor kijken en bijwerken niet meer nodig.
      if (!o.repo) throw new Error("Het is niet bekend welke repository dit is; er is niets veranderd");
      const token = (await vraag(oudIp!, host, "/api/login", { password: o.wachtwoord }, undefined, inlogbewijs(masterKey))).json?.token as string | undefined;
      if (!token) throw new Error("Inloggen met CLOUD_WACHTWOORD lukt niet; er is niets veranderd");
      try {
        const r = await vraag(oudIp!, host, "/api/onderhoud", { stand: "regel", github: o.repo, password: o.wachtwoord }, token);
        if (r.status !== 200) throw new Error(`Aanzetten lukte niet: ${r.json?.error ?? r.status}`);
      } finally { await vraag(oudIp!, host, "/api/logout", {}, token).catch(() => {}); }
      stap("Je cloud accepteert het tijdelijke pasje van GitHub, en Onderhoud staat op 'Regel het voor mij'");
      return { domein, draait: true };
    }
    if (actie === "hoofd-bijwerken") {
      await hoofdBijwerken({ c, met, stores: c.stores.map((st) => makeStore(st)), zoek: o.nieuwste, log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 15 * 60_000 });
      return { domein, draait: await leeft(oudIp), ip: oudIp! };
    }
    if (actie === "servers-bijwerken") {
      await serversBijwerken({ c, met, stores: c.stores.map((st) => makeStore(st)), zoek: o.nieuwste, log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 15 * 60_000, rustMs: o.wachtMs === undefined ? undefined : 0 });
      return { domein, draait: await leeft(oudIp), ip: oudIp! };
    }
    if (actie === "oude-schijf-weg") {
      if (!ok) throw new Error("Je cloud antwoordt niet. Dan blijft de oude schijf voor de zekerheid staan.");
      const schijven = await kant.upcloud.beheer.looseDisks(oudeSchijf(CLUSTER));
      for (const s of schijven) await kant.upcloud.beheer.deleteDisk(s);
      stap(schijven.length ? "De oude schijf is weg" : "Er is geen oude schijf meer");
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "reserve-schone-schijf") {
      const reserve = reserves("upcloud")[0];
      if (!reserve) throw new Error("Er is geen reserve bij UpCloud; er is niets veranderd. Leidt die nu zelf, kies dan eerst in de app bij je servers 'Hoofdcloud maken' voor de andere.");
      if (!ok) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      await schoneSchijf({
        c, met, stores: c.stores.map((st) => makeStore(st)), nodeId: reserve.id, info: async (url) => (await rpc(keysFor(c).cluster, url, { type: "nodeInfo" }, 5000)) as NodeInfo,
        dnsKlopt: () => dnsKlopt(oudIp!), losseSchijven: () => kant.upcloud.beheer.looseDisks(oudeSchijf(CLUSTER)), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 60 * 60_000,
      });
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "reserve-herstarten" || actie === "reserve-herstellen" || actie === "reserve-vervangen") {
      // Uit en weer aan met dezelfde schijf. Alleen de reserve, en alleen als die niet antwoordt terwijl de hoofdcloud het werk doet.
      const daar = reserves("scaleway").filter((n) => n.ipv4), stil = (await Promise.all(daar.map(async (n) => ((await leeft(n.ipv4)) ? null : n)))).find((n) => n);
      const reserve = stil ?? daar[0];
      if (!reserve?.ipv4) throw new Error("Er is geen reserve bij Scaleway; er is niets veranderd");
      if (!ok) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      if (await leeft(reserve.ipv4)) throw new Error("De reserve antwoordt gewoon; herstarten is niet nodig");
      const alle = (await scw("GET", `/instance/v1/zones/${ZONE}/servers?tags=${encodeURIComponent(`cluster=${CLUSTER}`)}&per_page=100`, sleutel.secretKey))?.servers ?? [];
      const juist = alle.filter((s: { public_ips?: { address?: string }[] }) => s.public_ips?.some((p) => p.address === reserve.ipv4)) as { id: string }[];
      if (juist.length !== 1) throw new Error("De server van de reserve is bij Scaleway niet te vinden; er is niets veranderd");
      const server = `${ZONE}/${juist[0].id}`, beheer = kant.scaleway.beheer;
      if (actie === "reserve-vervangen") {
        const { size } = await beheer.kijk(server);
        const nieuw = await vervangReserve({
          c, met, stores: c.stores.map((st) => makeStore(st)), nodeId: reserve.id, naar: { provider: "scaleway", region: ZONE, size, country: beheer.country(ZONE) },
          bewaar: () => beheer.bewaarSchijven(server, kopieNaam(reserve.id), wacht), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 45 * 60_000,
        });
        o.log("○ Nu nog de DNS-regel: vervang bij je domein het adres van de oude reserve door dat van de nieuwe. Het staat bij Scaleway bij Instances.");
        return { domein, draait: true, ip: oudIp!, ...(nieuw.ipv4 ? { reserveIp: nieuw.ipv4 } : {}) };
      }
      if (actie === "reserve-herstellen") {
        const zoek = o.nieuwste ?? resolveImage, laatste = (ref: string) => ref.replace(/@sha256:[0-9a-f]{64}$/, "").replace(/:[^/:]+$/, "") + ":latest", ref = c.image.ref, caddyRef = (c.image as { caddyRef?: string }).caddyRef;
        if (!ref) throw new Error("Het is niet bekend welke software je cloud gebruikt; er is niets veranderd");
        const app = await zoek(laatste(ref)), caddy = caddyRef ? await zoek(laatste(caddyRef)) : null;
        o.log(`  De server in ${stad(reserve.region)} herstelt zichzelf met versie ${app.version}`);
        const r = await herstelServer({
          app: app.pinned, caddy: caddy?.pinned ?? null, versie: app.version ?? "nieuwste", stores: c.stores.map((st) => makeStore(st)), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 28 * 60_000,
          door: { ip: oudIp!, host },
          zet: (u) => beheer.setUserData(server, u), herstart: () => beheer.restart(server), wis: () => beheer.clearUserData(server), leeft: () => leeft(reserve.ipv4),
        });
        if (r.ok) stap("De reserve antwoordt weer"); else o.log("○ De reserve antwoordt nog niet. Je hoofdcloud werkt door; het verslag van de server zegt waarom.");
        return { domein, draait: true, ip: oudIp!, ...(o.metGezondheid ? { gezondheid: r.verslag } : {}) };
      }
      const vers = await verseBackup({ c, met, stores: c.stores.map((st) => makeStore(st)), wachtMs: wacht, maxWachtMs: Math.min(o.maxWachtMs ?? Infinity, 6 * 60_000) });
      if (vers) stap("Je hoofdcloud maakte eerst een verse volledige back-up"); else o.log("○ Een verse volledige back-up lukte nu niet; de reserve haalt straks de losse delen op");
      await beheer.restart(server);
      stap(`De server in ${stad(reserve.region)} start opnieuw, met dezelfde schijf`);
      for (const eind = Date.now() + (o.maxWachtMs ?? 10 * 60_000); !(await leeft(reserve.ipv4)); await sleep(wacht)) {
        if (Date.now() > eind) { o.log("○ De server is herstart, maar antwoordt nog niet. Je hoofdcloud werkt door; kies over een kwartier 'status'."); return { domein, draait: true, ip: oudIp! }; }
      }
      stap("De reserve antwoordt weer");
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "herstarten") {
      if (ok) throw new Error("Je cloud draait gewoon; herstarten is niet nodig.");
      if (!c.dns.length && !(await dnsKlopt(oudIp!))) { dnsUitleg(); return { domein, draait: false, wachtOpDns: true, ip: oudIp! }; }
      for (const s of await bijScaleway()) await kant.scaleway.beheer.restart(s);
      stap("Server herstart; hij vraagt nu meteen een nieuw certificaat aan");
      const eind = Date.now() + (o.maxWachtMs ?? 15 * 60_000);
      while (!(await leeft(oudIp))) {
        if (Date.now() > eind) throw new Error("Je server is herstart, maar je cloud antwoordt nog niet met een geldig certificaat. Kies over een half uur 'status'.");
        await sleep(wacht);
      }
      stap("Je cloud antwoordt, met een geldig certificaat");
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "formaat") {
      if (!ok) throw new Error("Je cloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      const maat = pickSize(await getAdapter("scaleway")!.servers!.fetchSizes(scwVelden, ZONE), "data");
      const [server] = await bijScaleway(true);
      if (maat?.monthly == null) throw new Error("De prijzen van Scaleway zijn nu niet op te vragen; er is niets veranderd");
      if (await kant.scaleway.beheer.size(server) === maat.size) { stap("Je server heeft al het goedkoopste passende formaat"); return { domein, draait: true, ip: oudIp! }; }
      o.log("  Je cloud gaat een paar minuten uit om van formaat te wisselen");
      await kant.scaleway.beheer.resize(server, maat.size);
      const eind = Date.now() + (o.maxWachtMs ?? 15 * 60_000);
      while (!(await leeft(oudIp))) {
        if (Date.now() > eind) throw new Error("Je server heeft het nieuwe formaat, maar je cloud antwoordt nog niet. Kies over een paar minuten 'status'.");
        await sleep(wacht);
      }
      stap(`Je server heeft nu ${maat.label} en je cloud draait weer`);
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "kopie-upcloud") {
      if (!ok) throw new Error("Je cloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      await koppelKopie({ c, masterKey, wachtwoord: slot(o), velden: upVelden, naam: `eigen-cloud-${CLUSTER}`, url: o.opslagUrl, vraag: (body) => vraag(oudIp!, host, BACKUP_ROUTE, body), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 45 * 60_000 });
      await geefServersAccount({ c, masterKey, velden: upVelden, vraag: (body) => vraag(oudIp!, host, BACKUP_ROUTE, body), log: o.log, wachtMs: wacht });
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "reserve" || actie === "reserve-upcloud") {
      if (!ok) throw new Error("Je cloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      if (!c.stores.some((s) => s.name === TWEEDE)) throw new Error("Kies eerst 'tweede-opslag', zodat je gegevens ook in Parijs staan");
      const bijUpcloud = actie === "reserve-upcloud";
      // Je cloud ruimt bij UpCloud straks zelf servers op die hij niet kent; een oude haal je dus eerst zelf weg.
      if (bijUpcloud && !metReserve && (await kant.upcloud.servers()).length) throw new Error("Bij UpCloud staat nog een oude server. Kies eerst 'oude-server-weg'.");
      const [server] = metReserve ? [] : await bijScaleway(true);
      await zetReserveAan({
        c, masterKey, geheim: sleutel.secretKey, project, hoofdRegio: ZONE, size: server ? await kant.scaleway.beheer.size(server) : "",
        reserve: bijUpcloud ? { provider: "upcloud", region: "de-fra1", velden: upVelden } : { provider: "scaleway", region: "fr-par-1", velden: {} },
        getuige: o.hetznerToken ? { provider: "hetzner", region: "hel1", velden: { token: o.hetznerToken } } : { provider: "scaleway", region: "pl-waw-1", velden: {} },
        vraag: (body) => vraag(oudIp!, host, BACKUP_ROUTE, body), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 45 * 60_000,
      });
      return { domein, draait: true, ip: oudIp! };
    }
    if (actie === "adres-volgt" || actie === "dns-vergelijken") {
      if (!o.dnsSleutels) throw new Error("Zet eerst DNS_DESEC en DNS_OVH bij de geheimen in GitHub");
      if (actie === "dns-vergelijken") return { domein, draait: await vergelijkDns({ domein, sleutels: o.dnsSleutels, log: o.log }) };
      if (!ok) throw new Error("Je cloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      await laatAdresVolgen({ adres: o.adres, c, masterKey, sleutels: o.dnsSleutels, vraag: (body) => vraag(oudIp!, host, BACKUP_ROUTE, body), log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 10 * 60_000 });
      return { domein, draait: true };
    }
    if (actie === "verbruik-lezen") {
      await laatVerbruikLezen({ geheim: sleutel.secretKey, project, cloud: (c.providers.scaleway as { secretKey?: string } | undefined)?.secretKey, app: APP, log: o.log, wachtMs: wacht });
      return { domein, draait: ok };
    }
    if (actie === "opslagsoorten") return { domein, draait: await kijkOpslagsoorten(c.stores, o.log) };
    if (actie === "back-ups-uitdunnen") {
      const eigenaar = async (s: StoreConfig) => (opslagBij(s) === "scaleway" ? sleutel : getAdapter("upcloud")!.storage!.maken!.eigenaar!(upVelden, s.accessKey!, s.endpoint));
      const uitgedund = await dunBackupsUit({ stores: c.stores, eigenaar, opruimen: manifest.opruimen, log: o.log });
      return { domein, draait: await wisWeggegooid({ stores: c.stores, eigenaar, sleutel: keysFor(c).manifest!, keuze: manifest.weggegooid, log: o.log }) && uitgedund };
    }
    if (actie === "overname-proef") {
      const data = actief.filter((n) => n.kind === "data" && n.ipv4 && n.status === "ready"), thuis = data.find((n) => n.provider === "scaleway"), ander = data.find((n) => n !== thuis);
      const [server] = await bijScaleway();
      if (!thuis || !ander || !server) throw new Error("Deze proef heeft een hoofdcloud in Amsterdam en een reserve nodig; er is niets veranderd");
      const opdracht = async (ip: string, hoofd: { id?: string }) => { const a = await vraag(ip, host, BACKUP_ROUTE, { hoofd, proof: adminProof(masterKey, { hoofd }) }).catch(() => null); return a?.status === 200 ? a.json as HoofdStand : null; };
      await proefOvername({
        stand: (ip) => opdracht(ip, {}), maakHoofd: async (ip, id) => !!(await opdracht(ip, { id })), leeft, power: (aan) => kant.scaleway.beheer.power(server, aan),
        hoofd: { id: thuis.id, ip: thuis.ipv4! }, reserve: { id: ander.id, ip: ander.ipv4! }, log: o.log, wachtMs: wacht, maxWachtMs: o.maxWachtMs ?? 15 * 60_000,
      });
      return { domein, draait: true, ip: thuis.ipv4! };
    }
    if (actie === "tweede-opslag") {
      if (!ok) throw new Error("Je cloud antwoordt nu niet; er is niets veranderd. Kies 'status'.");
      const bucket = TWEEDE_BUCKET + crypto.createHmac("sha256", Buffer.from(masterKey, "hex")).update("tweede-opslag").digest("hex").slice(0, 12);
      const beheer = tweedeConfig(o, bucket);
      for (const s of await prepareStore(beheer)) {
        if (s.ok) continue;
        if (!/^(Versiebeheer|Onveranderbaar)/.test(s.label)) throw new Error("De opslag bij Scaleway in Parijs werkt niet; er is niets veranderd");
        o.log(`! ${s.label}: niet gelukt; de opslag werkt wel`);
      }
      // Dezelfde sleutel als de opslag in Amsterdam: die kan lezen en toevoegen, niet wissen.
      const tweede: StoreConfig = { ...beheer, accessKey: extra.accessKey, secretKey: extra.secretKey };
      if (!(await sleutelWerkt(tweede, wacht, 24))) throw new Error("De sleutel van je cloud werkt niet bij de opslag in Parijs; er is niets veranderd");
      await makeStore(tweede).put(SLEUTEL, verpakSleutel(masterKey, slot(o)));
      c.stores = [...c.stores.filter((s) => s.name !== TWEEDE), tweede];
      stap("Opslag klaargezet bij Scaleway in Parijs");
      const koppel = () => vraag(oudIp!, host, BACKUP_ROUTE, { store: tweede, proof: adminProof(masterKey, tweede) });
      let a: Antwoord | null = await koppel();
      if (a.status !== 200) throw new Error(`Koppelen lukte niet (${a.status}). Probeer het over een paar minuten opnieuw.`);
      // Alleen die bij UpCloud; een kopie die je zelf ergens anders hebt, blijft.
      const oude = c.stores.filter((s) => s.name.startsWith("upcloud-") && s.name !== KOPIE);
      const eind = Date.now() + (o.maxWachtMs ?? 45 * 60_000);
      const wachten = async (klaar: () => Promise<boolean>) => {
        while (!(await klaar().catch(() => false))) {
          if (Date.now() > eind) throw new Error("Het kopiëren loopt nog; je cloud gaat vanzelf door. Kies later opnieuw 'tweede-opslag'.");
          await sleep(wacht);
        }
      };
      if (!oude.length) await wachten(async () => (a = await koppel()).status === 200 && !!a.json?.complete);
      // Eerst moet alles op twee plekken bij Scaleway staan; je cloud weigert het anders zelf.
      for (const s of oude) await wachten(async () => {
        const r = await vraag(oudIp!, host, BACKUP_ROUTE, { weg: s.name, proof: adminProof(masterKey, { weg: s.name }) });
        return r.status === 200 && !!r.json?.ok;
      });
      c.stores = c.stores.filter((s) => !oude.includes(s));
      if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in beide opslagplaatsen worden bewaard. Kies opnieuw 'tweede-opslag'.");
      stap("Alles staat in Amsterdam en in Parijs");
      if (oude.length) stap("Je cloud gebruikt de opslag bij UpCloud niet meer; daar is niets gewist");
      return { domein, draait: true, ip: oudIp! };
    }
    throw new Error(`Je cloud draait nu bij Scaleway; '${actie}' werkt alleen bij UpCloud. Er is niets veranderd.`);
  }

  // ───────── Wisselen ─────────
  const oud = kant[van], nieuw = kant[naar], alAan = await leeft(oudIp);
  if (van === naar && alAan) { stap(`Je cloud draait al bij ${NAAM[naar]}`); return { domein, draait: true, ip: oudIp! }; }

  // Eerst alles nakijken wat kan misgaan, terwijl je cloud nog draait.
  const maat = pickSize(await getAdapter(naar)!.servers!.fetchSizes(nieuw.velden, nieuw.regio), "data");
  if (!maat) throw new Error(`${NAAM[naar]} heeft geen geschikt formaat voor de server; er is niets veranderd`);
  stap(`Ingelogd bij ${NAAM[naar]}`);
  let oudeServers: string[] | null = null;
  try { oudeServers = await oud.servers(); } catch (e) {
    // Is het account opgeheven, dan is de server er ook niet meer. Bij elke andere fout kan hij nog draaien.
    if (alAan || !(/→ 40[13] /.test((e as Error).message) || [401, 403].includes((e as { status?: number }).status ?? 0))) throw new Error(`Bij ${NAAM[van]} is niet na te gaan of je oude server uit is; er is niets veranderd. Probeer het later opnieuw.`);
    o.log(`! ${NAAM[van]} laat ons niet meer binnen en je cloud antwoordt daar niet; we gaan verder met de kopie`);
  }
  c.stores = await opslagplaatsen();

  if (alAan) {
    o.log("  Nakijken of alles in beide opslagplaatsen staat");
    const koppel = () => vraag(oudIp!, host, BACKUP_ROUTE, { store: extra, proof: adminProof(masterKey, extra) }).catch(() => null);
    const eind = Date.now() + (o.maxWachtMs ?? 45 * 60_000);
    for (let a: Antwoord | null = await koppel(); !(a?.status === 200 && a.json?.complete); a = await koppel()) {
      if (Date.now() > eind) throw new Error("Nog niet alles staat bij Scaleway; er is niets veranderd. Probeer het later opnieuw.");
      await sleep(wacht);
    }
    stap("Alles staat in beide opslagplaatsen");
  } else o.log(`! Je cloud antwoordt nu niet. Hij komt terug zoals hij was op ${new Date(manifest.updated).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" })}`);

  // Wat er op de nieuwe plek nog staat, is van een eerdere wissel die niet af kwam; je cloud draait daar niet.
  if (van !== naar) for (const s of await nieuw.servers()) await nieuw.beheer.destroy(s);
  o.log("  Je cloud gaat nu uit; meestal is hij binnen tien minuten terug");
  for (const s of oudeServers ?? []) await oud.beheer.power(s, false);
  if (oudeServers?.length) stap(`De server bij ${NAAM[van]} staat uit`);

  let gestart: Awaited<ReturnType<typeof provisionFirstNode>>;
  try {
    // De laatste stand van vóór het uitzetten.
    const laatste = await readManifest(c) ?? manifest;
    // Je cloud ruimt servers op die hij niet kent bij aanbieders waarvan hij de sleutel heeft; de oude, uitgezette server hoort te
    // blijven. Bij Scaleway krijgt hij daarom geen enkele sleutel. De sleutel van Scaleway komt sowieso nooit op je server.
    // Had je cloud bij UpCloud al een eigen account voor zijn servers, dan houdt hij dat.
    c.providers = naar === "upcloud" ? { upcloud: await eigenOf(c.providers.upcloud, upVelden) } : {};
    c.policy = { ...c.policy, minDataNodes: 1, witnesses: 0, placement: [{ provider: naar, region: nieuw.regio, size: maat.size, country: nieuw.beheer.country(nieuw.regio), kind: "data" }] };
    gestart = await provisionFirstNode(c, {
      provider: naar, region: nieuw.regio, size: maat.size, country: nieuw.beheer.country(nieuw.regio),
      // Ruim boven de oude termijn, zodat wijzigingen van de oude server nooit voorgaan.
      term: laatste.term + 20, adminOverride: { settings: {} },
      vernieuw: (nodeId, script) => nieuw.beheer.create({ cluster: CLUSTER, nodeId, kind: "data", region: nieuw.regio, size: maat.size, userData: script }),
    });
  } catch (e) {
    // De nieuwe server heeft zijn configuratie nog niet en kan dus niets geschreven hebben: de oude mag weer aan.
    // Alleen als zeker is dat hij weg is; anders zouden er toch twee aan kunnen staan.
    try { for (const s of await nieuw.servers()) if (!oudeServers?.includes(s)) await nieuw.beheer.destroy(s); } catch {
      throw new Error(`Bij ${NAAM[naar]} ging iets mis en de nieuwe server is niet weg te halen. Je cloud staat uit; je gegevens staan veilig in de opslag. Kies opnieuw 'naar-${naar}' of 'naar-${van}'.`);
    }
    for (const s of oudeServers ?? []) await oud.beheer.power(s, true);
    throw new Error(`Bij ${NAAM[naar]} lukte het maken van de server niet${oudeServers?.length ? `; je cloud start weer bij ${NAAM[van]}` : ""}. ${(e as Error).message}`);
  }
  const ip = gestart.info.ipv4;
  if (!ip) throw new Error("De server kreeg geen IP-adres");
  c.console.firstLaunch = { at: Date.now(), nodeId: gestart.nodeId, provider: naar, region: nieuw.regio, clusterUrl: gestart.clusterUrl, apiUrl: `https://${ip}` };
  await saveAdminCopy(c);
  for (const s of c.stores) await makeStore(s).put(SLEUTEL, verpakSleutel(masterKey, slot(o))).catch(() => {});
  stap(`Server gemaakt bij ${NAAM[naar]} (${maat.label})`);

  // De nieuwe server schrijft pas in het register als hij alles heeft teruggehaald en leidt. Dat is het bewijs, ook zonder certificaat.
  const eind = Date.now() + (o.maxWachtMs ?? 25 * 60_000);
  for (;;) {
    const m = await readManifest(c).catch(() => null);
    if (m?.nodes.some((n) => n.id === gestart.nodeId) && m.lastSeq >= manifest.lastSeq) break;
    if (Date.now() > eind) throw new Error(`De server bij ${NAAM[naar]} is gemaakt maar meldt zich nog niet. Kies over een kwartier opnieuw 'naar-${naar}'. Je gegevens staan veilig in de opslag.`);
    await sleep(wacht);
  }
  stap(`Je cloud draait bij ${NAAM[naar]} en heeft alles teruggehaald`);
  if (naar === "scaleway") await kant.scaleway.beheer.clearUserData(gestart.info.serverId).catch(() => {});
  // Bij dezelfde aanbieder is de oude, kapotte server vervangen; twee met dezelfde naam zou later verwarren.
  if (van === naar) for (const s of oudeServers ?? []) await oud.beheer.destroy(s).catch(() => o.log("! De vervangen server staat uit, maar kon niet worden weggehaald. Haal hem zelf weg, want hij kost geld."));
  else if (oudeServers?.length) o.log(`○ De oude server bij ${NAAM[van]} staat uit en blijft bewaard. Zet hem nooit weer aan. Hij kan geld kosten tot je 'oude-server-weg' kiest.`);

  if (!c.dns.length && !(await dnsKlopt(ip)) && !(await leeft(ip))) { dnsUitleg(); return { domein, draait: false, wachtOpDns: true, ip }; }
  while (!(await leeft(ip))) {
    if (Date.now() > eind) { o.log("○ Het certificaat is er nog niet. Kies over een kwartier 'status'."); return { domein, draait: false, wachtOpDns: true, ip }; }
    await sleep(wacht);
  }
  stap("Je cloud antwoordt, met een geldig certificaat");
  return { domein, draait: true, ip };

  /** Bij UpCloud kan nog opslag staan van de tijd dat je cloud daar draaide, die je cloud zelf niet meer gebruikt. Ook daar mag het oude wachtwoord niets meer openen. */
  async function oudeOpslagUpcloud() {
    const opslag = new UpCloudOpslag(upVelden, wacht), naam = `eigen-cloud-${CLUSTER}`, bucket = `${CLUSTER}-gegevens`;
    if (c.stores.some((s) => s.bucket === bucket) || !(await opslag.zoek(naam))) return;
    const p = await opslag.zorgVoor(naam);
    if (!(await opslag.heeftBucket(p.uuid, bucket))) return;
    try {
      const plek: StoreConfig = { name: "upcloud-oud", type: "s3", purpose: "backup", country: p.land, endpoint: (o.opslagUrl ?? ((a) => `https://${a}`))(p.adres), region: p.regio, bucket, ...(await opslag.nieuweSleutel(p.uuid, "beheer")) };
      if (!(await sleutelWerkt(plek, wacht, 24))) throw new Error("De oude opslag bij UpCloud antwoordt niet. Laat CLOUD_WACHTWOORD staan en kies opnieuw 'noodsleutel-aan'.");
      const st = makeStore(plek), buf = await st.getBuffer(SLEUTEL);
      // Hoort hij bij een andere, vorige cloud, dan blijft hij zoals hij is.
      if (buf && openSleutel(buf, o) === masterKey) await st.put(SLEUTEL, verpakSleutel(masterKey, slot(o)));
    } finally { await opslag.sleutelsWeg(p.uuid, "beheer").catch(() => o.log("! De tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog.")); }
  }

  /** De opslag bij Scaleway, en die bij UpCloud als hij werkt. Ga je naar UpCloud en is hij er niet meer, dan komt er een nieuwe. */
  async function opslagplaatsen(): Promise<StoreConfig[]> {
    const up = c.stores.filter((s) => s.name.startsWith("upcloud-")), werkt: StoreConfig[] = [];
    for (const s of up) if (await sleutelWerkt(s, wacht, 3)) werkt.push(s);
    if (!werkt.length && naar === "upcloud") {
      const opslag = new UpCloudOpslag(upVelden, wacht), bucket = `${CLUSTER}-gegevens`;
      o.log("  Opslag klaarzetten bij UpCloud (dat kan een halfuur duren)");
      const p = await opslag.zorgVoor(`eigen-cloud-${CLUSTER}`);
      await opslag.zorgVoorBucket(p.uuid, bucket);
      const s: StoreConfig = { name: `upcloud-${p.regio}`, type: "s3", purpose: "replica", country: p.land, endpoint: (o.opslagUrl ?? ((a) => `https://${a}`))(p.adres), region: p.regio, bucket, ...(await opslag.nieuweSleutel(p.uuid, "cloud")) };
      if (!(await sleutelWerkt(s, wacht, 24))) throw new Error("De nieuwe opslag bij UpCloud werkt nog niet; er is niets veranderd. Probeer het over een paar minuten opnieuw.");
      werkt.push(s);
    } else if (up.length && !werkt.length) {
      if (alAan) throw new Error("De opslag bij UpCloud antwoordt niet, terwijl je cloud nog draait; er is niets veranderd. Probeer het later opnieuw.");
      o.log("! De opslag bij UpCloud antwoordt niet; je cloud gaat verder met alleen de opslag bij Scaleway");
    }
    return [...werkt, extra, ...c.stores.filter((s) => s.name !== EXTRA && !up.includes(s))];
  }
}
