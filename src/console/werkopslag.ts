/**
 * 'werkopslag': een gewone opslagplaats bij Scaleway in Amsterdam naast de back-ups. In een back-up blijft elk bestand staan zoals het is; hier kan een
 * bestand dat er al staat naar een goedkopere soort, en weer terug (src/cluster/verdelen.ts). Je cloud moet er dus ook kunnen wissen. Daarom staat hij in
 * een eigen project, met een sleutel die alleen daar iets mag: bij de back-ups kan die sleutel niet komen. Elke stap kan opnieuw.
 */
import crypto from "node:crypto";
import { sleep } from "../cluster/adapters/http.js";
import { getAdapter } from "../cluster/adapters.js";
import { adminProof, prepareStore, saveAdminCopy } from "../cluster/admin.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { scw } from "./extras.js";
import type { AdminConfig } from "./vault.js";
import type { Antwoord } from "./mijncloud-basis.js";

const REGIO = "nl-ams", NAAM = "eigen-cloud-werk";
export const WERK = `scaleway-${REGIO}`;
/** Meer mag het niet kosten zonder dat de eigenaar het eerst weet (keuze van Rene, 29-12-2026). */
export const HOOGUIT_EURO = 1;

/** Een eigen project en een sleutel die alleen daarin alles mag met opslag. */
async function eigenProject(geheim: string, project: string): Promise<{ accessKey: string; secretKey: string }> {
  const q = encodeURIComponent, org = (await scw("GET", `/account/v3/projects/${q(project)}`, geheim))?.organization_id as string, omschrijving = "Werkopslag van je eigen cloud";
  try {
    const lijst = await scw("GET", `/account/v3/projects?organization_id=${q(org)}&name=${NAAM}`, geheim);
    const werk = (lijst?.projects ?? []).find((x: { name: string }) => x.name === NAAM)?.id ?? (await scw("POST", "/account/v3/projects", geheim, { name: NAAM, organization_id: org, description: omschrijving })).id;
    if (!werk || werk === project) throw new Error("Scaleway gaf geen apart project; er is niets veranderd");
    const apps = await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${NAAM}`, geheim);
    const app = (apps?.applications ?? []).find((x: { name: string }) => x.name === NAAM)?.id ?? (await scw("POST", "/iam/v1alpha1/applications", geheim, { name: NAAM, organization_id: org, description: omschrijving })).id;
    const beleid = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
    if (!(beleid?.policies ?? []).some((x: { application_id?: string }) => x.application_id === app))
      await scw("POST", "/iam/v1alpha1/policies", geheim, { name: NAAM, organization_id: org, application_id: app, description: "Alleen de werkopslag, niet de back-ups", rules: [{ permission_set_names: ["ObjectStorageFullAccess"], project_ids: [werk] }] });
    const k = await scw("POST", "/iam/v1alpha1/api-keys", geheim, { application_id: app, default_project_id: werk, description: omschrijving });
    return { accessKey: k.access_key, secretKey: k.secret_key };
  } catch (e) {
    if ((e as { status?: number }).status === 403) throw new Error("De sleutel van Scaleway mag geen apart project met een eigen sleutel maken. Er is niets veranderd.");
    throw e;
  }
}
/** Werkt het echt? Een klein bestand erin, goedkoper zetten, naar het diepe archief, en weer weg. */
async function proefKlassen(store: StoreConfig) {
  const s = makeStore(store), key = `test/${crypto.randomBytes(6).toString("hex")}`;
  try { await s.put(key, crypto.randomBytes(200_000)); for (const klasse of ["ONEZONE_IA", "GLACIER"]) await s.zetKlasse!(key, klasse); } finally { await s.delete(key).catch(() => {}); }
}

export async function koppelWerkopslag(x: {
  c: AdminConfig; masterKey: string; geheim: string; project: string; url?: string;
  vraag: (body: unknown) => Promise<Antwoord>; log: (s: string) => void; wachtMs: number; maxWachtMs: number;
}) {
  const { c, log } = x, stap = (s: string) => log(`✓ ${s}`), huidig = c.stores.find((s) => s.name === WERK);
  let store = huidig && (await prepareStore(huidig)).every((s) => s.ok) ? huidig : null;
  if (!store) {
    // Eerst wat het gaat kosten. Hoeveel er staat komt niet in het logboek: dat is openbaar.
    const bron = c.stores.find((s) => s.purpose === "backup"), prijs = getAdapter("scaleway")!.storage!.pricePerGbMonth;
    if (!bron || !prijs) throw new Error("Wat dit gaat kosten is nu niet uit te rekenen; er is niets veranderd");
    const gb = (await makeStore(bron).list("")).reduce((n, o) => n + o.size, 0) / 1e9;
    if (gb * prijs > HOOGUIT_EURO) throw new Error(`Deze opslagplaats gaat meer kosten dan € ${HOOGUIT_EURO} per maand. Er is niets veranderd; dat wil de eigenaar eerst weten.`);
    stap(`Kost naar schatting minder dan € ${HOOGUIT_EURO} per maand, zonder btw`);
    const sleutel = await eigenProject(x.geheim, x.project);
    const bucket = `${NAAM}-${crypto.createHmac("sha256", Buffer.from(x.masterKey, "hex")).update("werkopslag").digest("hex").slice(0, 12)}`;
    store = { name: WERK, type: "s3", purpose: "replica", country: "NL", endpoint: x.url ?? `https://s3.${REGIO}.scw.cloud`, region: REGIO, bucket, ...sleutel };
    // De rechten van een nieuwe sleutel gelden bij Scaleway soms pas na vijf minuten.
    for (let i = 1; !(await prepareStore(store)).every((s) => s.ok); i++) { if (i >= 70) throw new Error("De nieuwe opslag bij Scaleway werkt nog niet; je cloud gebruikt hem nog niet. Probeer het over een paar minuten opnieuw."); await sleep(x.wachtMs); }
    stap("Opslag klaargezet bij Scaleway in Amsterdam, los van je back-ups");
  }
  try { await proefKlassen(store); stap("Een bestand goedkoper zetten en in het diepe archief zetten werkt"); } catch { throw new Error("Bij deze opslag kan een bestand niet goedkoper worden gezet. Je cloud gebruikt hem niet."); }
  const werk = store, koppel = () => x.vraag({ store: werk, proof: adminProof(x.masterKey, werk) });
  let a: Antwoord | null = await koppel();
  if (a.status === 400) throw new Error("Je cloud kent deze soort opslag nog niet. Kies eerst 'bijwerken'.");
  if (a.status !== 200) throw new Error(`Koppelen lukte niet (${a.status}). Probeer het over een paar minuten opnieuw.`);
  c.stores = [...c.stores.filter((s) => s.name !== WERK), werk];
  if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Kies opnieuw 'werkopslag'.");
  stap("Je cloud gebruikt de nieuwe opslagplaats");
  const eind = Date.now() + x.maxWachtMs;
  for (; !(a?.status === 200 && a.json?.complete); a = await koppel().catch(() => null)) {
    if (Date.now() > eind) { log("○ Het kopiëren loopt nog; je cloud gaat vanzelf door."); return; }
    await sleep(x.wachtMs);
  }
  stap("Alles staat er nu ook. Wat je archiveert wordt hier vanzelf goedkoper.");
}
