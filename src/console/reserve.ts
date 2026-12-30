/**
 * 'reserve' en 'reserve-upcloud': naast je hoofdcloud in Amsterdam een tweede server (bij Scaleway in Parijs, of bij UpCloud in
 * Frankfurt) die alles bijhoudt en het vanzelf overneemt, en een kleine getuige op een derde plek die meebeslist wie de hoofdcloud is. Je cloud maakt en vervangt ze zelf; hij krijgt daarvoor
 * een eigen sleutel die alleen over servers en schijven gaat, niet over je back-ups. Elke stap kan opnieuw.
 */
import { sleep } from "../cluster/adapters/http.js";
import { getAdapter } from "../cluster/adapters.js";
import { adminProof, saveAdminCopy } from "../cluster/admin.js";
import type { Placement } from "../cluster/config.js";
import type { ReserveOpdracht } from "../cluster/reserve.js";
import { pickSize } from "./catalog.js";
import { scw } from "./extras.js";
import { VERBRUIK, zetVerbruikBeleid } from "./rekeninglezen.js";
import { eigenOf } from "./kopie.js";
import type { AdminConfig } from "./vault.js";
import type { Antwoord } from "./mijncloud-basis.js";

export const APP = "eigen-cloud-servers";
const RECHTEN = ["InstancesFullAccess", "BlockStorageFullAccess"];
/** Zo lang mag een server weg zijn voordat er een nieuwe voor komt. Ruim, want een nieuwe heeft een ander adres. */
const VERVANGEN_NA_MIN = 24 * 60;

const werkt = (geheim: string) => scw("GET", "/instance/v1/zones/fr-par-1/servers?per_page=1", geheim).then(() => true, () => false);

/** Een sleutel die alleen servers en schijven in dit project mag maken en weghalen. */
async function serverSleutel(geheim: string, project: string, wachtMs: number): Promise<string> {
  const q = encodeURIComponent, org = (await scw("GET", `/account/v3/projects/${q(project)}`, geheim))?.organization_id as string;
  const apps = await scw("GET", `/iam/v1alpha1/applications?organization_id=${q(org)}&name=${APP}`, geheim);
  const app = (apps?.applications ?? []).find((x: { name: string }) => x.name === APP)?.id
    ?? (await scw("POST", "/iam/v1alpha1/applications", geheim, { name: APP, organization_id: org, description: "Servers van je eigen cloud" })).id;
  const beleid = await scw("GET", `/iam/v1alpha1/policies?organization_id=${q(org)}&application_ids=${q(app)}`, geheim);
  if (!(beleid?.policies ?? []).some((x: { application_id?: string; name?: string }) => x.application_id === app && x.name !== VERBRUIK)) {
    await scw("POST", "/iam/v1alpha1/policies", geheim, { name: APP, organization_id: org, application_id: app, description: "Alleen servers en schijven", rules: [{ permission_set_names: RECHTEN, project_ids: [project] }] });
  }
  // Handig om te hebben, maar je cloud werkt ook zonder: dan rekent hij je verbruik zelf uit.
  await zetVerbruikBeleid(geheim, org, app).catch(() => null);
  const nieuw = (await scw("POST", "/iam/v1alpha1/api-keys", geheim, { application_id: app, default_project_id: project, description: "Servers van je eigen cloud" })).secret_key as string;
  for (let i = 0; !(await werkt(nieuw)); i++) {
    if (i >= 24) throw new Error("De nieuwe sleutel voor je servers werkt nog niet; er is niets veranderd. Probeer het over een paar minuten opnieuw.");
    await sleep(wachtMs);
  }
  return nieuw;
}

interface Plek { provider: string; region: string; velden: Record<string, string> }

export async function zetReserveAan(x: {
  c: AdminConfig; masterKey: string; geheim: string; project: string; hoofdRegio: string; size: string;
  /** Waar de reserve en de getuige komen. Bij Scaleway maken we zelf een beperkte sleutel. */
  reserve: Plek; getuige: Plek;
  vraag: (body: unknown) => Promise<Antwoord>; log: (s: string) => void; wachtMs: number; maxWachtMs: number;
}) {
  const { c, log } = x, stap = (s: string) => log(`✓ ${s}`);
  const plaats = async (provider: string, region: string, kind: "data" | "witness", velden: Record<string, string>): Promise<Placement> => {
    const a = getAdapter(provider)!.servers!, r = a.regions.find((y) => y.id === region)!, maat = pickSize(await a.fetchSizes(velden, region), kind);
    if (!maat || maat.monthly == null) throw new Error(`De prijzen voor ${r.city} zijn nu niet op te vragen; er is niets veranderd`);
    log(`  ${kind === "data" ? "Server" : "Getuige"} in ${r.city}: ${maat.label}, ongeveer € ${maat.monthly.toFixed(2).replace(".", ",")} per maand zonder adres en schijf`);
    return { provider, region, size: maat.size, country: r.country, kind };
  };
  const eigenaar = { secretKey: x.geheim, projectId: x.project };
  const placement = [
    await plaats("scaleway", x.hoofdRegio, "data", eigenaar),
    await plaats(x.reserve.provider, x.reserve.region, "data", x.reserve.provider === "scaleway" ? eigenaar : x.reserve.velden),
    await plaats(x.getuige.provider, x.getuige.region, "witness", x.getuige.provider === "scaleway" ? eigenaar : x.getuige.velden),
  ];

  const huidig = c.providers.scaleway as { secretKey?: string } | undefined;
  const secretKey = huidig?.secretKey && huidig.secretKey !== x.geheim && await werkt(huidig.secretKey) ? huidig.secretKey : await serverSleutel(x.geheim, x.project, x.wachtMs);
  const providers: AdminConfig["providers"] = { scaleway: { secretKey, projectId: x.project, disk: "25" } as never };
  for (const p of [x.reserve, x.getuige]) if (p.provider !== "scaleway") providers[p.provider] = (p.provider === "upcloud" ? await eigenOf(c.providers.upcloud, p.velden) : p.velden) as never;
  c.providers = { ...c.providers, ...providers };
  c.policy = { ...c.policy, autoHeal: true, minDataNodes: 2, witnesses: 1, placement, autoReplaceAfterMin: VERVANGEN_NA_MIN };
  if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Probeer het opnieuw.");

  const opdracht: ReserveOpdracht = { providers, size: x.size, policy: { minDataNodes: 2, witnesses: 1, placement, autoReplaceAfterMin: VERVANGEN_NA_MIN } };
  const stuur = () => x.vraag({ reserve: opdracht, proof: adminProof(x.masterKey, { reserve: opdracht }) });
  const eerste = await stuur();
  if (eerste.status !== 200 || !eerste.json?.ok) throw new Error(`Je cloud nam de opdracht niet aan (${eerste.status}). Probeer het over een paar minuten opnieuw.`);
  stap("Je cloud maakt nu zelf zijn reserve en de getuige; hij blijft gewoon werken");
  const eind = Date.now() + x.maxWachtMs;
  // Bij het aansluiten van een server kan de hoofdcloud even niet antwoorden; dan gewoon nog eens vragen.
  for (let a: Antwoord | null = eerste; !a?.json?.klaar; a = await stuur().catch(() => null)) {
    if (Date.now() > eind) throw new Error("De reserve is nog niet klaar; je cloud gaat vanzelf door. Kies over een kwartier 'status'.");
    await sleep(x.wachtMs);
  }
  stap("De reserve heeft alles en neemt het vanzelf over als je hoofdcloud uitvalt");
}
