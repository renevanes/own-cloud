/**
 * Wat de eigenaar zelf aan de aanbieders verandert: locaties aan, uit of erbij, servertypes en prijzen, en een aanbieder die wij niet kennen maar
 * die een open standaard gebruikt (OpenStack voor servers, S3 voor opslag).
 *
 * Alles staat in één gedeelde instelling en wordt over de ingebouwde aanbieders heen gelegd (registerAdapter). De rest van de code vraagt een
 * aanbieder op met getAdapter en krijgt dus vanzelf de aangepaste. Elke server past het zelf toe (applyAdminConfig in service.ts); een oudere
 * server kent de instelling niet en slaat hem over.
 *
 * Iets uitzetten geldt alleen voor wat er nieuw bij komt: het krijgt `uit`, zodat wat er al staat zijn naam en prijs houdt.
 * Het adres om in te loggen en de sleutel van een eigen aanbieder staan hier niet in, maar bij de sleutels (clouds.ts): die wijzig je alleen met wachtwoord.
 */
import { getAdapter, registerAdapter, type Field, type Provider, type ProviderAdapter, type RegionInfo, type StorageRegion } from "./adapters.js";
import { openstackServers, type Haal } from "./adapters/openstack.js";
import { stuur } from "../veiligophalen.js";

export const EIGEN_INST = "aanbieders_eigen";
export type Type = { size: string; ramGb: number; cpus: number };
/** Per aanbieder; wat er niet in staat, blijft zoals wij het kennen. */
export interface Aanpassing {
  /** Locaties en types die niet meer gebruikt worden voor iets nieuws. */
  uit?: string[]; opslagUit?: string[]; typesUit?: string[];
  /** Eigen locaties en types. Een opslaglocatie met een bestaande id vervangt die (een ander adres). */
  bij?: RegionInfo[]; opslagBij?: StorageRegion[]; typesBij?: Type[];
  /** Eigen prijs per maand per servertype, alles bij elkaar, en per GB opslag. */
  prijzen?: Record<string, number>; opslagPrijs?: number;
}
export interface EigenAanbieder { id: string; naam: string; land: string; url: string; /** Hoe je er inlogt voor servers; leeg = alleen opslag. */ inloggen?: "wachtwoord" | "sleutel"; opslag: boolean }
export interface Eigen { aanpassing: Record<string, Aanpassing>; zelf: EigenAanbieder[] }

export function leesEigen(raw: string | null | undefined): Eigen {
  try {
    const v = JSON.parse(raw || "{}") as Partial<Eigen>;
    return { aanpassing: v.aanpassing ?? {}, zelf: Array.isArray(v.zelf) ? v.zelf : [] };
  } catch { return { aanpassing: {}, zelf: [] }; }
}
export const eigenVan = (svc: { getSetting(k: string): string | null | undefined }) => leesEigen(svc.getSetting(EIGEN_INST));
export const isZelf = (id: string) => id.startsWith("zelf-");
/** Voor het oordeel over de eigenaar op de schermen (web/shared/soevereiniteit.js, zetZelf). */
export const zelfLijst = (svc: { getSetting(k: string): string | null | undefined }) => eigenVan(svc).zelf.map(({ id, naam, land }) => ({ id, naam, land }));

/** Verzoeken aan een zelf ingevuld adres: nooit naar het eigen netwerk, ook niet als de aanbieder zo'n adres opgeeft. */
const buitenom: Haal = async (url, o) => {
  const r = await stuur(url, { methode: o.method, kop: o.headers, inhoud: o.body, tijd: 60_000 });
  return { status: r.status, tekst: r.data.toString("utf8"), kop: (n) => r.kop[n.toLowerCase()] ?? null };
};

const VELDEN: Record<"wachtwoord" | "sleutel", Field[]> = {
  wachtwoord: [
    { key: "project", label: "Project", help: "De naam of het ID van je project." },
    { key: "username", label: "Gebruikersnaam" },
    { key: "password", label: "Wachtwoord van die gebruiker", secret: true },
    { key: "domein", label: "Domein", optional: true, help: "Staat er bij de aanbieder niets over een domein, laat dit dan leeg." },
  ],
  sleutel: [
    { key: "appId", label: "ID van de sleutel" },
    { key: "appSecret", label: "Geheim van de sleutel", secret: true },
  ],
};
const ADRES: Field = { key: "authUrl", label: "Adres om in te loggen", placeholder: "Bijvoorbeeld https://identity.aanbieder.eu/v3", help: "Bij de aanbieder heet dit Auth URL, Identity of Keystone." };
const NETWERK: Field = { key: "netwerk", label: "Netwerk", optional: true, help: "Laat leeg. Vul alleen iets in als je cloud het juiste netwerk niet zelf vindt." };

/** Een zelf toegevoegde aanbieder als gewone adapter. De locaties komen er met de aanpassing bij. */
function adapterVan(z: EigenAanbieder, plekken: RegionInfo[]): ProviderAdapter {
  return {
    id: z.id, name: z.naam, owner: z.naam, home: z.land, signupUrl: z.url, keyHelp: "",
    fields: z.inloggen ? [ADRES, ...VELDEN[z.inloggen], NETWERK] : [],
    ...(z.inloggen ? { servers: { ...openstackServers({
      id: z.id, naam: z.naam, plekken, haal: buitenom, adres: (f) => f.authUrl ?? "",
      inlog: (f) => (z.inloggen === "sleutel" ? { appId: f.appId ?? "", appSecret: f.appSecret ?? "" } : { username: f.username ?? "", password: f.password ?? "", domein: f.domein || "Default", project: f.project ?? "" }),
    }), regions: [] } } : {}),
    ...(z.opslag ? { storage: { name: z.naam, regions: [], keyHelp: "", pricePerGbMonth: null } } : {}),
  };
}

const leg = <T extends { id: string }>(l: T[], bij: T[] = [], uit: string[] = []) =>
  [...l.map((x) => bij.find((b) => b.id === x.id) ?? x), ...bij.filter((b) => !l.some((x) => x.id === b.id))].map((x) => (uit.includes(x.id) ? { ...x, uit: true } : x));

/** De aanbieder met de aanpassingen eroverheen. */
export function pasAan(a: ProviderAdapter, x: Aanpassing): ProviderAdapter {
  const uit = { ...a };
  if (a.servers) {
    const s = a.servers, regions = leg(s.regions, x.bij, x.uit);
    /** Een locatie die wij niet kennen heeft het land dat de eigenaar koos. */
    const metLand = (p: Provider) => { const land = p.country.bind(p); p.country = (r) => x.bij?.find((b) => b.id === r)?.country ?? land(r); return p; };
    uit.servers = { ...s, regions, create: (f) => metLand(s.create(f)),
      fetchSizes: async (f, region) => {
        const l = await s.fetchSizes(f, region), eigen = (x.typesBij ?? []).filter((t) => !l.some((y) => y.size === t.size));
        return [...l, ...eigen.map((t) => ({ ...t, label: `${t.cpus} vCPU, ${t.ramGb} GB`, monthly: null }))]
          .map((t) => ({ ...t, ...(x.prijzen?.[t.size] === undefined ? {} : { monthly: x.prijzen[t.size], alles: true }), ...(x.typesUit?.includes(t.size) ? { uit: true } : {}) }));
      } };
  }
  if (a.storage) {
    const { priceStep, priceInfo, fetchPrijzen, ...rest } = a.storage;
    uit.storage = { ...rest, regions: leg(rest.regions, x.opslagBij, x.opslagUit), ...(x.opslagPrijs === undefined ? { ...(priceStep ? { priceStep } : {}), ...(priceInfo ? { priceInfo } : {}), ...(fetchPrijzen ? { fetchPrijzen } : {}) } : { pricePerGbMonth: x.opslagPrijs }) };
  }
  return uit;
}

let nu = "", terug: (() => void)[] = [];
const basis = new Map<string, ProviderAdapter>();
/** De aanbieder zoals wij hem kennen, zonder wat de eigenaar aanpaste. */
export const zonderAanpassing = (id: string) => basis.get(id) ?? getAdapter(id);
/** Neemt de instelling over. Geeft of er iets veranderde: dan moeten bewaarde verbindingen opnieuw gemaakt worden. */
export function pasToe(raw: string | null | undefined): boolean {
  if ((raw ?? "") === nu) return false;
  for (const t of terug.reverse()) t();
  terug = []; nu = raw ?? ""; basis.clear();
  const e = leesEigen(raw);
  for (const z of e.zelf) terug.push(registerAdapter(adapterVan(z, e.aanpassing[z.id]?.bij ?? [])));
  for (const [id, x] of Object.entries(e.aanpassing)) { const a = getAdapter(id); if (a) { basis.set(id, a); terug.push(registerAdapter(pasAan(a, x))); } }
  return true;
}

/** De plekken waar een nieuwe server mag komen, zonder locaties die uit staan. Blijft er niets over, dan telt dat niet: een cloud zonder reserve is erger. */
export function plekkenAan<P extends { provider: string; region: string }>(l: P[]): P[] {
  const aan = l.filter((p) => !getAdapter(p.provider)?.servers?.regions.find((r) => r.id === p.region)?.uit);
  return aan.length ? aan : l;
}
