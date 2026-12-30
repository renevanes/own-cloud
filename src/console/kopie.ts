/**
 * 'kopie-upcloud': een kopie van alles bij UpCloud, naast de twee opslagplaatsen bij Scaleway. Zo blijft je cloud bestaan als er
 * bij Scaleway niets meer is, en heeft een reserve bij UpCloud zijn gegevens dichtbij. Een eigen bucket: wat er nog stond van de
 * tijd dat je cloud bij UpCloud draaide, blijft zoals het is. Elke stap kan opnieuw.
 */
import { sleep } from "../cluster/adapters/http.js";
import { getAdapter } from "../cluster/adapters.js";
import { ALLEEN_LEZEN, UpCloudOpslag } from "../cluster/adapters/upcloud-opslag.js";
import { adminProof, prepareStore, readManifest, recoverAdminConfig, saveAdminCopy } from "../cluster/admin.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { sleutelWerkt, zetOpSlot, type OpSlot } from "../cluster/opslagmaken.js";
import type { AdminConfig } from "./vault.js";
import { openSleutel, SLEUTEL, verpakSleutel, type Antwoord, type Opties } from "./mijncloud-basis.js";

/** Begint met de aanbieder, voor de kosten in de app; 'tweede-opslag' laat deze staan. */
export const KOPIE = "upcloud-kopie";
export const KOPIE_BUCKET = "mijn-cloud-kopie";
const GEBRUIKER = "kopie";

export async function koppelKopie(x: {
  c: AdminConfig; masterKey: string; wachtwoord: string; velden: Record<string, string>; naam: string; url?: (adres: string) => string;
  vraag: (body: unknown) => Promise<Antwoord>; log: (s: string) => void; wachtMs: number; maxWachtMs: number;
}) {
  const { c, log } = x, stap = (s: string) => log(`✓ ${s}`);
  const huidig = c.stores.find((s) => s.name === KOPIE);
  let kopie = huidig && await sleutelWerkt(huidig) ? huidig : null;
  const upcloud = getAdapter("upcloud")!, opslag = new UpCloudOpslag(x.velden, x.wachtMs);
  if (!kopie) {
    log("  Opslag klaarzetten bij UpCloud (nieuwe opslag kan een halfuur duren)");
    const p = await opslag.zorgVoor(x.naam);
    kopie = { name: KOPIE, type: "s3", purpose: "backup", country: p.land, endpoint: (x.url ?? ((a) => `https://${a}`))(p.adres), region: p.regio, bucket: KOPIE_BUCKET, ...(await opslag.nieuweSleutel(p.uuid, GEBRUIKER)) };
    await opslag.zorgVoorBucket(p.uuid, KOPIE_BUCKET);
    if (!(await sleutelWerkt(kopie, x.wachtMs, 24))) throw new Error("De opslag bij UpCloud werkt nog niet; er is niets veranderd. Probeer het over een paar minuten opnieuw.");
    for (const s of await prepareStore(kopie)) if (!s.ok) log(`! ${s.label}: niet gelukt; de opslag werkt wel`);
  }
  // Je cloud krijgt een sleutel waarmee hij hier alleen iets kan toevoegen. Lukt dat niet, dan blijft het zoals het was: een kopie is er dan nog steeds.
  let slot: OpSlot | null = null;
  if (!kopie.alleenToevoegen) try { slot = await zetOpSlot(upcloud, x.velden, kopie, { wachtMs: x.wachtMs, maxMs: 24 * x.wachtMs }); kopie = slot.store; } catch (e) { log(`! ${(e as Error).message}`); }
  await makeStore(kopie).put(SLEUTEL, verpakSleutel(x.masterKey, x.wachtwoord));
  const store = kopie, koppel = () => x.vraag({ store, proof: adminProof(x.masterKey, store) });
  let a: Antwoord | null = await koppel();
  // Na een storing weten we niet of je cloud de nieuwe sleutel al heeft: dan blijven ze allebei.
  if (a.status !== 200) { if (a.status < 500) await slot?.terug().catch(() => {}); throw new Error(`Koppelen lukte niet (${a.status}). Probeer het over een paar minuten opnieuw.`); }
  c.stores = [...c.stores.filter((s) => s.name !== KOPIE), store];
  if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Kies opnieuw 'kopie-upcloud'.");
  stap("Je cloud gebruikt nu ook de opslag bij UpCloud");
  if (kopie.alleenToevoegen) { await slot?.klaar(); stap("Je cloud kan daar alleen iets toevoegen, en niets wissen"); }
  const eind = Date.now() + x.maxWachtMs;
  for (; !(a?.status === 200 && a.json?.complete); a = await koppel().catch(() => null)) {
    if (Date.now() > eind) throw new Error("Het kopiëren loopt nog; je cloud gaat vanzelf door. Kies later opnieuw 'kopie-upcloud'.");
    await sleep(x.wachtMs);
  }
  stap("Alles staat nu ook bij UpCloud");
}

/** Had je cloud bij UpCloud al een eigen account voor zijn servers, en werkt dat nog, dan houdt hij dat. Anders `sterk`. */
export async function eigenOf(nu: unknown, sterk: Record<string, string>): Promise<Record<string, string>> {
  const f = nu as Record<string, string> | undefined, s = getAdapter("upcloud")!.servers!;
  return f && s.isEigenAccount!(f) && await s.create(f).list("eigen-cloud").then(() => true, () => false) ? f : sterk;
}

/**
 * Een eigen account voor je servers bij UpCloud, dat niet bij de opslag kan. Het token van je hoofdaccount hoeft dan niet meer op je servers te staan. Lukt het
 * niet, dan blijft alles zoals het was: je cloud werkt gewoon door.
 */
export async function geefServersAccount(x: { c: AdminConfig; masterKey: string; velden: Record<string, string>; vraag: (body: unknown) => Promise<Antwoord>; log: (s: string) => void; wachtMs: number }) {
  const { c, log } = x, s = getAdapter("upcloud")!.servers!, nu = c.providers.upcloud as Record<string, string> | undefined;
  if (!nu || nu.api || s.isEigenAccount!(nu)) return;
  try {
    const n = await s.eigenAccount!(x.velden, { cluster: c.cluster, wachtMs: x.wachtMs }), { token: _t, ...rest } = nu, sleutel = { id: "upcloud", velden: { ...rest, ...n.velden } };
    const a = await x.vraag({ sleutel, proof: adminProof(x.masterKey, { sleutel }) }).catch(() => null);
    if (a?.status !== 200 || !a.json?.ok) {
      if (a && a.status < 500) await n.terug().catch(() => {});
      return log(a?.status === 403 ? "! Je servers houden de sleutel die ze hadden, want je cloud draait nog een oudere versie. Kies later opnieuw 'kopie-upcloud'." : "! Je servers houden de sleutel die ze hadden. Kies later opnieuw 'kopie-upcloud'.");
    }
    c.providers = { ...c.providers, upcloud: sleutel.velden as never };
    if ((await saveAdminCopy(c)) < c.stores.length) return log("! De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Kies opnieuw 'kopie-upcloud'.");
    await n.klaar();
    log("✓ Je servers hebben bij UpCloud een eigen account, dat niet bij je opslag kan");
  } catch (e) { log(`! ${(e as Error).message}`); }
}

/** Een nieuwe sleutel bij UpCloud werkt soms pas na een paar tellen. */
export async function tot<T>(fn: () => Promise<T>, wachtMs: number, keer = 24): Promise<T> {
  for (let i = 1; ; i++) try { return await fn(); } catch (e) { if (i >= keer) throw e; await sleep(wachtMs); }
}

/**
 * De kopie openen met alleen het token van UpCloud en de noodsleutel, zonder iets aan je cloud of aan Scaleway te vragen. Met een tijdelijke sleutel die
 * alleen kan lezen; ruim hem daarna op met `sleutelsWeg(plek.uuid, gebruiker)`.
 */
export async function openKopie(o: Opties, gebruiker: string) {
  const wacht = o.wachtMs ?? 5000, opslag = new UpCloudOpslag({ token: o.upcloudToken }, wacht), d = await opslag.zoek("eigen-cloud-mijn-cloud");
  const adres = d?.endpoints?.find((e) => e.type === "public" && (e.mode ?? "api") === "api")?.domain_name;
  if (!d || !adres || !(await opslag.heeftBucket(d.uuid, KOPIE_BUCKET))) throw new Error("Er is nog geen kopie bij UpCloud. Kies eerst 'kopie-upcloud'.");
  const bij = (bucket: string, k: { accessKey: string; secretKey: string }): StoreConfig => ({ name: KOPIE, type: "s3", purpose: "backup", endpoint: (o.opslagUrl ?? ((a) => `https://${a}`))(adres), region: d.region, bucket, ...k });
  const klaar = () => opslag.sleutelsWeg(d.uuid, gebruiker).catch(() => o.log("! Een tijdelijke opslagsleutel kon niet worden weggehaald; de volgende keer gebeurt dat alsnog."));
  try {
    const bron = bij(KOPIE_BUCKET, await opslag.nieuweSleutel(d.uuid, gebruiker, ALLEEN_LEZEN)), store = makeStore(bron);
    const verpakt = await tot(() => store.getBuffer(SLEUTEL), wacht);
    if (!verpakt) throw new Error("In de kopie bij UpCloud ontbreekt de sleutel van je cloud. Kies 'kopie-upcloud' om hem opnieuw te koppelen.");
    const masterKey = openSleutel(verpakt, o), c = await recoverAdminConfig(masterKey, bron) as AdminConfig;
    o.log(`✓ ${o.noodsleutel ? "Je noodsleutel" : "Je wachtwoord"} opent de kopie bij UpCloud`);
    const manifest = await readManifest({ ...c, stores: [bron] });
    if (!manifest) throw new Error("In de kopie bij UpCloud staat niet hoe je cloud in elkaar zit. Kies 'kopie-upcloud' om hem opnieuw te koppelen.");
    const gb = (await store.list("blobs/")).reduce((n, b) => n + b.size, 0) / 1e9;
    return { opslag, plek: d, bij, bron, store, masterKey, c, manifest, gb, klaar,
      /** De server komt in dezelfde stad als de opslag: dan is het ophalen van alle bestanden snel. */
      regio: ({ "europe-1": "fi-hel1", "europe-2": "de-fra1", "europe-3": "se-sto1" } as Record<string, string>)[d.region] ?? "de-fra1",
      /** Plaats voor alles, de database en het programma zelf. */
      schijfGb: Math.max(50, Math.ceil(gb * 1.15 + 25)) };
  } catch (e) { await klaar(); throw e; }
}
