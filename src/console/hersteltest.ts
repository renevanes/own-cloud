// taal: niet vertalen (alleen voor het logboek in GitHub)
/**
 * Een back-up is pas een back-up als je cloud eruit terugkomt. `oefen` huurt een tijdelijke lege server, laat die je cloud terughalen uit één opslag
 * (cluster/herstelproef.ts), wacht op de uitkomst en haalt de server altijd weer weg.
 *
 * 'hersteltest-upcloud' doet dat met de kopie bij UpCloud, zoals het zou gaan als al je servers en alles bij Scaleway weg zijn: met alleen het token
 * van UpCloud en de noodsleutel. De tijdelijke server krijgt een sleutel die alleen kan lezen, dus de kopie kan er niet door veranderen; de uitkomst
 * komt in een eigen bucket, die daarna weg is. Je echte cloud wordt nergens naar gevraagd; hij krijgt alleen na afloop de uitslag (`meld`), voor in de app.
 */
import crypto from "node:crypto";
import { getAdapter } from "../cluster/adapters.js";
import type { Buitenuitslag } from "../cluster/buitentest.js";
import { sleep } from "../cluster/adapters/http.js";
import { keysFor } from "../cluster/config.js";
import { openUitkomst, type ProefUitkomst, proefUserData, verpakOpdracht } from "../cluster/herstelproef.js";
import { makeProvider } from "../cluster/providers.js";
import { makeStore, type ObjectStore, type StoreConfig } from "../cluster/stores.js";
import { vasteImages } from "../cluster/uitgave.js";
import { pickSize } from "./catalog.js";
import { openKopie, tot } from "./kopie.js";
import type { Opties } from "./mijncloud-basis.js";

const PROEF = "herstelproef";
/** Het postvak voor de opdracht en de uitkomst. Wordt na afloop met alles erin verwijderd: hier mag nooit iets anders in staan. */
const POSTVAK = "mijn-cloud-proef";
const tijd = (ts: number) => new Date(ts).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam" });
const min = (ms?: number) => `${Math.max(1, Math.round((ms ?? 0) / 60_000))} min`;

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
  /** Tot en met deze wijziging hoort alles erin te zitten. */
  minstens?: number;
}): Promise<ProefUitkomst> {
  const { o, post } = x, stap = (s: string) => o.log(`✓ ${s}`), wacht = o.wachtMs ?? 5000;
  const servers = makeProvider("upcloud", x.velden), keys = keysFor({ masterKey: x.masterKey });
  const opruimen = async () => { for (const s of await servers.list(PROEF)) await servers.destroy(s.serverId); };
  await opruimen();
  const maat = pickSize(await getAdapter("upcloud")!.servers!.fetchSizes(x.velden, x.regio), "data");
  if (!maat) throw new Error("UpCloud heeft geen geschikt formaat voor de server");
  if (maat.monthly === null) throw new Error("UpCloud geeft de prijs van de tijdelijke server niet door. Daarom is er niets gemaakt.");
  const id = crypto.randomBytes(6).toString("hex"), token = crypto.randomBytes(32).toString("hex");
  // Deze server krijgt je hele cloud te zien, dus alleen met software die echt van ons is.
  const ref = x.image ?? "ghcr.io/renevanes/eigen-cloud:latest", image = (await vasteImages({ ref })).appImage ?? ref;
  const opdracht = `proef/${id}.enc`, uitkomst = `proef/${id}-uit.enc`, logboek = `proef/${id}-log.txt`, begin = Date.now();
  let uitslag: Omit<Buitenuitslag, "run"> | null = null;
  try {
    await post.put(opdracht, verpakOpdracht(token, { store: x.bron, dbKey: keys.db!.toString("hex"), blobKey: keys.blobs!.toString("hex"), uitkomstUrl: post.presignPut!(uitkomst, 7200)! }));
    await servers.create({ cluster: PROEF, nodeId: `p-${id}`, kind: "data", region: x.regio, size: maat.size, disk: x.schijfGb,
      userData: proefUserData({ image, opdrachtUrl: post.presignGet(opdracht, 7200), token, verslagUrl: post.presignPut!(logboek, 7200)! }) });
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
    const u = openUitkomst(token, buf), b = u.bestanden, achter = u.ok && (u.seq ?? 0) < (x.minstens ?? 0);
    uitslag = { opslag: x.bron.name, ok: u.ok && !achter, stap: achter ? "achter" : u.stap, begin, eind: Date.now(), ...(u.lastTs ? { tot: u.lastTs } : {}), ...(b ? { totaal: b.total, mist: b.missing, stuk: b.damaged, bytes: b.bytes ?? 0 } : {}), ...(u.inhoud ? { inhoud: u.inhoud } : {}) };
    if (!u.ok) throw new ProefFout(`Terughalen uit ${x.wat} lukte niet: ${{ database: "de back-up van de gegevens is niet te lezen", bestanden: "er ontbreken bestanden of ze zijn beschadigd", starten: "de app werkt niet met de teruggehaalde gegevens", klaar: "het ging aan het eind mis" }[u.stap]}`, verslag(u)); // u.fout kan namen uit je bestanden bevatten: niet in het openbare logboek
    stap(`Gegevens teruggehaald${u.lastTs ? `, bijgewerkt tot ${tijd(u.lastTs)}` : ""}`);
    stap("Alle bestanden zijn compleet en onbeschadigd");
    stap("De teruggehaalde cloud start, en je mail, agenda en foto's openen");
    return u;
  } finally {
    await opruimen().then(() => stap("Tijdelijke server weggehaald"), () => o.log("! De tijdelijke server kon niet worden weggehaald. Haal hem weg in UpCloud Hub (de naam begint met herstelproef), want hij kost geld."));
    for (const k of [opdracht, uitkomst, logboek]) await post.delete(k).catch(() => {});
    if (uitslag) await o.meld?.(uitslag);
  }
}

export async function hersteltestKopie(o: Opties): Promise<{ domein: string; draait: boolean; gezondheid: string[] }> {
  const wacht = o.wachtMs ?? 5000, k = await openKopie(o, "proef-lezen"), { manifest, opslag, plek } = k;
  try {
    await opslag.zorgVoorBucket(plek.uuid, POSTVAK);
    const post = makeStore(k.bij(POSTVAK, await opslag.nieuweSleutel(plek.uuid, "proef-post")));
    await tot(() => post.list(""), wacht);
    const u = await oefen({ o, velden: { token: o.upcloudToken }, regio: k.regio, image: k.c.image.ref, masterKey: k.masterKey, bron: k.bron, wat: "de kopie bij UpCloud", post, maxMs: 60 * 60_000, schijfGb: k.schijfGb, minstens: manifest.lastSeq });
    const details = [`in de kopie ${k.gb.toFixed(2)} GB aan bestanden; je cloud was bij stand ${manifest.lastSeq} om ${tijd(manifest.updated)}`, ...verslag(u)];
    // Een volledige back-up kan heel zijn terwijl de wijzigingen erna ontbreken. De stand is van vóór de proef (hooguit een uur), dus die moet er helemaal in zitten.
    if ((u.seq ?? 0) < manifest.lastSeq) throw new ProefFout("Je cloud komt terug uit de kopie bij UpCloud, maar de laatste wijzigingen ontbreken. Je echte cloud is niet veranderd.", details);
    o.log(`✓ Alles wat je echte cloud om ${tijd(manifest.updated)} had, zit erin`);
    return { domein: k.c.domain!, draait: true, gezondheid: details };
  } finally {
    await opslag.bucketWeg(plek.uuid, POSTVAK).catch(() => o.log("! Het tijdelijke postvak kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
    await k.klaar();
    await opslag.sleutelsWeg(plek.uuid, "proef-post").catch(() => o.log("! Een tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
  }
}
