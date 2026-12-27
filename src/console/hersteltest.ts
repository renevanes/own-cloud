// taal: niet vertalen (alleen voor het logboek in GitHub)
/**
 * Een back-up is pas een back-up als je cloud eruit terugkomt. `oefen` huurt een tijdelijke lege server, laat die je cloud terughalen uit één opslag
 * (cluster/herstelproef.ts), wacht op de uitkomst en haalt de server altijd weer weg.
 *
 * 'hersteltest-upcloud' doet dat met de kopie bij UpCloud, zoals het zou gaan als al je servers en alles bij Scaleway weg zijn: met alleen het token
 * van UpCloud en de noodsleutel. De tijdelijke server krijgt een sleutel die alleen kan lezen, dus de kopie kan er niet door veranderen; de uitkomst
 * komt in een eigen bucket, die daarna weg is. Je echte cloud wordt nergens naar gevraagd.
 */
import crypto from "node:crypto";
import { getAdapter } from "../cluster/adapters.js";
import { sleep } from "../cluster/adapters/http.js";
import { ALLEEN_LEZEN, UpCloudOpslag } from "../cluster/adapters/upcloud-opslag.js";
import { readManifest, recoverAdminConfig } from "../cluster/admin.js";
import { keysFor } from "../cluster/config.js";
import { openUitkomst, type ProefUitkomst, proefUserData, verpakOpdracht } from "../cluster/herstelproef.js";
import { makeProvider } from "../cluster/providers.js";
import { makeStore, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { pickSize } from "./catalog.js";
import { KOPIE, KOPIE_BUCKET } from "./kopie.js";
import { openSleutel, SLEUTEL, type Opties } from "./mijncloud-basis.js";
import type { AdminConfig } from "./vault.js";

const PROEF = "herstelproef";
/** Het postvak voor de opdracht en de uitkomst. Wordt na afloop met alles erin verwijderd: hier mag nooit iets anders in staan. */
const POSTVAK = "mijn-cloud-proef";
const tijd = (ts: number) => new Date(ts).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" });
const min = (ms?: number) => `${Math.max(1, Math.round((ms ?? 0) / 60_000))} min`;
/** De server komt in dezelfde stad als de opslag: dan is het ophalen van alle bestanden snel. */
const DICHTBIJ: Record<string, string> = { "europe-1": "fi-hel1", "europe-2": "de-fra1", "europe-3": "se-sto1" };

/** Een fout met erbij wat er precies misging. Dat kan over je bestanden gaan, dus het komt alleen versleuteld in het logboek (scripts/mijn-cloud.ts). */
export class ProefFout extends Error {
  constructor(tekst: string, readonly details: string[]) { super(tekst); }
}

function verslag(u: ProefUitkomst): string[] {
  const b = u.bestanden;
  return [
    `stap ${u.stap}${u.fout ? `: ${u.fout}` : ""}`,
    `stand ${u.seq ?? "?"}, laatste wijziging ${u.lastTs ? tijd(u.lastTs) : "?"}`,
    ...(b ? [`bestanden ${b.total}, ontbreken ${b.missing}, beschadigd ${b.damaged}, ${((b.bytes ?? 0) / 1e9).toFixed(2)} GB`, ...(b.mis ?? [])] : []),
    ...(u.delen ?? []).map((d) => `${d.id}: ${d.aantal}`),
    `database ${min(u.duur?.database)}, bestanden ${min(u.duur?.bestanden)}`,
  ];
}

export async function oefen(x: {
  o: Opties; velden: Record<string, string>; regio: string; image?: string; masterKey: string;
  /** Hieruit komt je cloud terug, en nergens anders uit. `wat` noemt hem in het logboek. */
  bron: StoreConfig; wat: string;
  /** Voor de opdracht en de uitkomst. De server krijgt hiervan alleen tijdelijke links. */
  post: ObjectStore;
  schijfGb?: number; maxMs?: number;
}): Promise<ProefUitkomst> {
  const { o, post } = x, stap = (s: string) => o.log(`✓ ${s}`), wacht = o.wachtMs ?? 5000;
  const servers = makeProvider("upcloud", x.velden), keys = keysFor({ masterKey: x.masterKey });
  const opruimen = async () => { for (const s of await servers.list(PROEF)) await servers.destroy(s.serverId); };
  await opruimen();
  const maat = pickSize(await getAdapter("upcloud")!.servers!.fetchSizes(x.velden, x.regio), "data");
  if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server");
  const id = crypto.randomBytes(6).toString("hex"), token = crypto.randomBytes(32).toString("hex");
  const opdracht = `proef/${id}.enc`, uitkomst = `proef/${id}-uit.enc`, logboek = `proef/${id}-log.txt`;
  try {
    await post.put(opdracht, verpakOpdracht(token, { store: x.bron, dbKey: keys.db!.toString("hex"), blobKey: keys.blobs!.toString("hex"), uitkomstUrl: post.presignPut!(uitkomst, 7200)! }));
    await servers.create({ cluster: PROEF, nodeId: `p-${id}`, kind: "data", region: x.regio, size: maat.size, disk: x.schijfGb,
      userData: proefUserData({ image: x.image ?? "ghcr.io/renevanes/eigen-cloud:latest", opdrachtUrl: post.presignGet(opdracht, 7200), token, verslagUrl: post.presignPut!(logboek, 7200)! }) });
    stap("Tijdelijke server gemaakt");
    o.log("  Je cloud daar terughalen en elk bestand nakijken");
    const eind = Date.now() + (o.maxWachtMs ?? x.maxMs ?? 50 * 60_000);
    let buf: Buffer | null;
    while (!(buf = await post.getBuffer(uitkomst).catch(() => null))) {
      // Het logboek komt als de server klaar is, dus na de uitkomst. Is er wel een logboek en geen uitkomst, dan komt die ook niet meer.
      const log = await post.getBuffer(logboek).catch(() => null);
      if (log && !(buf = await post.getBuffer(uitkomst).catch(() => null))) throw new ProefFout("De tijdelijke server stopte zonder uitkomst. Je echte cloud is niet veranderd.", [log.toString("utf8").slice(-8000)]);
      if (buf) break;
      if (Date.now() > eind) throw new Error("De tijdelijke server gaf geen uitkomst. Probeer het later opnieuw; je echte cloud is niet veranderd.");
      await sleep(wacht);
    }
    const u = openUitkomst(token, buf);
    if (!u.ok) throw new ProefFout(`Terughalen uit ${x.wat} lukte niet: ${{ database: "de back-up van de gegevens is niet te lezen", bestanden: "er ontbreken bestanden of ze zijn beschadigd", starten: "de app werkt niet met de teruggehaalde gegevens", klaar: "het ging aan het eind mis" }[u.stap]}`, verslag(u)); // u.fout kan namen uit je bestanden bevatten: niet in het openbare logboek
    stap(`Gegevens teruggehaald${u.lastTs ? `, bijgewerkt tot ${tijd(u.lastTs)}` : ""}`);
    stap("Alle bestanden zijn compleet en onbeschadigd");
    stap("De teruggehaalde cloud start, en je mail, agenda en foto's openen");
    return u;
  } finally {
    await opruimen().then(() => stap("Tijdelijke server weggehaald"), () => o.log("! De tijdelijke server kon niet worden weggehaald. Haal hem weg in UpCloud Hub (de naam begint met herstelproef), want hij kost geld."));
    for (const k of [opdracht, uitkomst, logboek]) await post.delete(k).catch(() => {});
  }
}

/** Een nieuwe sleutel bij UpCloud werkt soms pas na een paar tellen. */
async function tot<T>(fn: () => Promise<T>, wachtMs: number, keer = 24): Promise<T> {
  for (let i = 1; ; i++) try { return await fn(); } catch (e) { if (i >= keer) throw e; await sleep(wachtMs); }
}

export async function hersteltestKopie(o: Opties): Promise<{ domein: string; draait: boolean; gezondheid: string[] }> {
  const wacht = o.wachtMs ?? 5000, stap = (s: string) => o.log(`✓ ${s}`), velden = { token: o.upcloudToken };
  const opslag = new UpCloudOpslag(velden, wacht), d = await opslag.zoek("eigen-cloud-mijn-cloud");
  const adres = d?.endpoints?.find((e) => e.type === "public" && (e.mode ?? "api") === "api")?.domain_name;
  if (!d || !adres || !(await opslag.heeftBucket(d.uuid, KOPIE_BUCKET))) throw new Error("Er is nog geen kopie bij UpCloud. Kies eerst 'kopie-upcloud'.");
  const bij = (bucket: string, k: { accessKey: string; secretKey: string }): StoreConfig => ({ name: KOPIE, type: "s3", purpose: "backup", endpoint: (o.opslagUrl ?? ((a) => `https://${a}`))(adres), region: d.region, bucket, ...k });
  const wie = ["proef-lezen", "proef-post"];
  try {
    const bron = bij(KOPIE_BUCKET, await opslag.nieuweSleutel(d.uuid, wie[0], ALLEEN_LEZEN)), kopie = makeStore(bron);
    const verpakt = await tot(() => kopie.getBuffer(SLEUTEL), wacht);
    if (!verpakt) throw new Error("In de kopie bij UpCloud ontbreekt de sleutel van je cloud. Kies 'kopie-upcloud' om hem opnieuw te koppelen.");
    const masterKey = openSleutel(verpakt, o), c = await recoverAdminConfig(masterKey, bron) as AdminConfig;
    stap(`${o.noodsleutel ? "Je noodsleutel" : "Je wachtwoord"} opent de kopie bij UpCloud`);
    const manifest = await readManifest({ ...c, stores: [bron] });
    if (!manifest) throw new Error("In de kopie bij UpCloud staat niet hoe je cloud in elkaar zit. Kies 'kopie-upcloud' om hem opnieuw te koppelen.");
    const gb = (await kopie.list("blobs/")).reduce((n, b) => n + b.size, 0) / 1e9;
    await opslag.zorgVoorBucket(d.uuid, POSTVAK);
    const post = makeStore(bij(POSTVAK, await opslag.nieuweSleutel(d.uuid, wie[1])));
    await tot(() => post.list(""), wacht);
    const u = await oefen({ o, velden, regio: DICHTBIJ[d.region] ?? "de-fra1", image: c.image.ref, masterKey, bron, wat: "de kopie bij UpCloud", post, maxMs: 60 * 60_000,
      schijfGb: Math.max(50, Math.ceil(gb * 1.15 + 25)) }); // plaats voor alles, de database en het programma zelf
    const details = [`in de kopie ${gb.toFixed(2)} GB aan bestanden; je cloud was bij stand ${manifest.lastSeq} om ${tijd(manifest.updated)}`, ...verslag(u)];
    // Een volledige back-up kan heel zijn terwijl de wijzigingen erna ontbreken. De stand is van vóór de proef, dus die moet er helemaal in zitten.
    if ((u.seq ?? 0) < manifest.lastSeq) throw new ProefFout("Je cloud komt terug uit de kopie bij UpCloud, maar de laatste wijzigingen ontbreken. Je echte cloud is niet veranderd.", details);
    stap("Ook de laatste wijzigingen van je echte cloud zitten erin");
    return { domein: c.domain!, draait: true, gezondheid: details };
  } finally {
    await opslag.bucketWeg(d.uuid, POSTVAK).catch(() => o.log("! Het tijdelijke postvak kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
    for (const w of wie) await opslag.sleutelsWeg(d.uuid, w).catch(() => o.log("! Een tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
  }
}
