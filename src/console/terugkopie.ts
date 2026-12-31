// taal: niet vertalen (alleen voor het logboek in GitHub)
/**
 * 'terug-uit-upcloud': voor als er niets anders meer is. Al je servers zijn weg en bij Scaleway is niets meer te halen; met alleen het token van UpCloud
 * en de noodsleutel komt je cloud terug op een nieuwe server, uit de kopie bij UpCloud.
 *
 * Er mogen nooit twee servers leiden, en of de oude bij een andere aanbieder echt weg is valt dan niet na te vragen. Daarom gaat het alleen door als
 * geen enkele server antwoordt én er al een tijd niets nieuws in de kopie komt: een cloud die leeft schrijft daar elke wijziging in.
 */
import { resolve4 } from "node:dns/promises";
import { getAdapter } from "../cluster/adapters.js";
import { sleep } from "../cluster/adapters/http.js";
import { UpCloudProvider, zonderVragen } from "../cluster/adapters/upcloud.js";
import { provisionFirstNode, readManifest, saveAdminCopy } from "../cluster/admin.js";
import { oudeSchijf } from "../cluster/zelfdeserver.js";
import { makeStore } from "../cluster/stores.js";
import { pickSize } from "./catalog.js";
import { sleutelWerkt } from "../cluster/opslagmaken.js";
import { eigenOf, KOPIE, openKopie } from "./kopie.js";
import { metGeduld, SLEUTEL, slot, vraagServer, webserverKlaar, type Opties, verpakSleutel } from "./mijncloud-basis.js";

const CLUSTER = "mijn-cloud";
/** Zo lang moet het stil zijn in de kopie. */
const STIL = 20 * 60_000;
const tijd = (ts: number) => new Date(ts).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" });

export async function terugUitKopie(o: Opties): Promise<{ domein: string; draait: boolean; wachtOpDns?: boolean; ip?: string }> {
  const wacht = o.wachtMs ?? 5000, vraag = metGeduld(o.vraag ?? vraagServer, wacht), stap = (s: string) => o.log(`✓ ${s}`);
  const k = await openKopie(o, "terughalen"), { c, manifest, masterKey } = k, domein = c.domain!, host = `cloud.${domein}`;
  try {
    const leeft = async (ip: string | null) => !!ip && (await vraag(ip, host, "/healthz").catch(() => null))?.status === 200;
    const levend = (await Promise.all(manifest.nodes.filter((n) => n.status !== "removed" && n.kind === "data").map((n) => leeft(n.ipv4)))).some(Boolean);
    if (levend) throw new Error("Je cloud antwoordt gewoon. Dit is alleen voor als al je servers weg zijn; er is niets veranderd.");
    const laatst = Math.max(manifest.updated, ...(await k.store.list("db/")).map((x) => x.at ?? 0));
    if (Date.now() - laatst < (o.stilMs ?? STIL)) throw new Error(`Je cloud schreef om ${tijd(laatst)} nog in de kopie, dus hij kan nog leven. Wacht 20 minuten en kies het dan opnieuw; er is niets veranderd.`);
    stap(`Geen van je servers antwoordt. De kopie is bijgehouden tot ${tijd(laatst)}`);

    // De server krijgt weer een sleutel waarmee hij ook kan schrijven: de sleutel die in de kopie staat kan met het oude account zijn ingetrokken.
    const oude = c.stores.find((s) => s.name === KOPIE), velden = { token: o.upcloudToken, disk: String(k.schijfGb) };
    const kopie = oude && await sleutelWerkt(oude) ? oude : { ...k.bron, ...(oude ? { country: oude.country } : {}), ...(await k.opslag.nieuweSleutel(k.plek.uuid, "kopie")) };
    if (kopie !== oude && !(await sleutelWerkt(kopie, wacht, 24))) throw new Error("De opslag bij UpCloud laat niet schrijven; er is niets veranderd. Probeer het over een paar minuten opnieuw.");
    const andere = c.stores.filter((s) => s.name !== KOPIE), werkt = await Promise.all(andere.map((s) => sleutelWerkt(s)));
    c.stores = [...andere.filter((_, i) => werkt[i]), kopie];
    if (werkt.includes(false)) o.log(`! ${werkt.filter((w) => !w).length} van je andere opslagplaatsen antwoorden niet meer. Je cloud gaat zonder die verder; daar is niets gewist`);

    const beheer = new UpCloudProvider(velden), maat = pickSize(zonderVragen(await getAdapter("upcloud")!.servers!.fetchSizes(velden, k.regio)), "data");
    if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server; er is niets veranderd");
    // Wat er bij UpCloud nog staat antwoordt niet, maar zou terug kunnen komen en dan ook willen leiden. Weg dus, met behoud van de schijf: daar kan
    // iets op staan dat de kopie net niet haalde.
    const getuige = new Set(manifest.nodes.filter((n) => n.kind === "witness").map((n) => n.id));
    let schijven = 0;
    for (const s of await beheer.list(CLUSTER)) if (getuige.has(s.nodeId)) await beheer.destroy(s.serverId); else { await beheer.destroyKeepDisk(s.serverId, oudeSchijf(CLUSTER)); schijven++; }
    if (schijven) o.log("○ Je oude server bij UpCloud is weg; zijn schijf blijft bewaard en kost geld tot je 'oude-schijf-weg' kiest");
    if (manifest.nodes.some((n) => n.status !== "removed" && n.provider !== "upcloud")) o.log("○ Heb je bij een andere aanbieder nog een server van deze cloud? Zet hem nooit weer aan en haal hem daar zelf weg");

    // Je cloud ruimt servers op die hij niet kent bij aanbieders waarvan hij de sleutel heeft. Alleen UpCloud dus; de rest koppel je later weer in de app.
    c.providers = { upcloud: await eigenOf(c.providers.upcloud, velden) };
    c.policy = { ...c.policy, minDataNodes: 1, witnesses: 0, placement: [{ provider: "upcloud", region: k.regio, size: maat.size, country: beheer.country(k.regio), kind: "data" }] };
    const gestart = await provisionFirstNode(c, {
      provider: "upcloud", region: k.regio, size: maat.size, country: beheer.country(k.regio), adminOverride: { settings: {} },
      term: manifest.term + 20, // ruim boven de oude termijn, zodat wijzigingen van een oude server nooit voorgaan
      vernieuw: (nodeId, userData) => beheer.create({ cluster: CLUSTER, nodeId, kind: "data", region: k.regio, size: maat.size, userData }),
    });
    const ip = gestart.info.ipv4;
    if (!ip) throw new Error("De server kreeg geen IP-adres");
    c.console.firstLaunch = { at: Date.now(), nodeId: gestart.nodeId, provider: "upcloud", region: k.regio, clusterUrl: gestart.clusterUrl, apiUrl: `https://${ip}` };
    await saveAdminCopy(c);
    for (const s of c.stores) await makeStore(s).put(SLEUTEL, verpakSleutel(masterKey, slot(o))).catch(() => {});
    stap(`Nieuwe server gemaakt bij UpCloud (${maat.label})`);
    o.log("  Hij haalt nu alles terug. Met veel foto's en mail kan dat een uur duren");

    // De nieuwe server schrijft pas in het register als hij de gegevens heeft teruggehaald en leidt.
    for (const eind = Date.now() + (o.maxWachtMs ?? 60 * 60_000);; await sleep(wacht)) {
      const m = await readManifest({ ...c, stores: [k.bron] }).catch(() => null);
      if (m?.nodes.some((n) => n.id === gestart.nodeId) && m.lastSeq >= manifest.lastSeq) break;
      if (Date.now() > eind) throw new Error("De nieuwe server is nog bezig met terughalen. Kies over een half uur 'status'. Kies niet nog eens 'terug-uit-upcloud'.");
    }
    stap("Je cloud draait weer, met alles wat in de kopie stond");
    if (await leeft(ip)) return { domein, draait: true, ip };
    const klopt = (await (o.zoekAdres ?? resolve4)(host).catch(() => [] as string[])).includes(ip);
    o.log(klopt || !await (o.webserver ?? webserverKlaar)(ip, host) ? "○ Het certificaat is er nog niet. Je cloud haalt het zelf op; dat duurt meestal een paar minuten."
      : "○ Laat nu het A-record van je cloud wijzen naar je nieuwe server. Het adres staat in UpCloud Hub bij Servers. Daarna haalt je cloud zelf zijn certificaat op.");
    return { domein, draait: false, wachtOpDns: true, ip };
  } finally { await k.klaar(); }
}
