/**
 * Het adapter-raamwerk: elke cloudaanbieder is één `ProviderAdapter`-object in src/cluster/adapters/<id>.ts en staat
 * in de registry (src/cluster/adapters.ts). Een adapter beschrijft wat de aanbieder kan — servers, opslag (S3) en/of
 * DNS — met pure gegevens (velden, regio's, uitleg) plus de code om die dingen te doen.
 *
 * De gegevens-delen (alles behalve functies) gaan ongewijzigd naar de console (ook die in de Android-app) en de
 * documentatie. Houd ze dus Nederlands, in gewone taal, en zonder geheimen.
 *
 * Zie PROVIDERS.md voor het stappenplan om een aanbieder toe te voegen.
 */
import type { KeyCheck } from "./check.js";
import type { Stuk } from "../onderdelen/bij/weg.js";
import type { Lees } from "../onderdelen/soorten.js";
export type { KeyCheck } from "./check.js";

// ───────── Servers ─────────

export interface CreateSpec {
  cluster: string;
  nodeId: string;
  kind: "data" | "witness";
  region: string;
  size: string;
  /** Schijf in GB, bij een aanbieder waar je die zelf kiest; anders de grootte uit de instellingen. */
  disk?: number;
  userData: string;
  /** Alleen local-provider: extra omgeving voor het proces. */
  env?: Record<string, string>;
}

export interface ServerInfo {
  serverId: string;
  ipv4?: string;
  ipv6?: string;
  monthlyCost?: number;
  country?: string;
  /** Overschrijft de standaard http://<ipv4>:7946 (local-provider). */
  clusterUrl?: string;
  apiUrl?: string;
}

/** Wat het cluster met servers bij een aanbieder doet. */
export interface Provider {
  readonly name: string;
  /** Server maken met het cloud-init-script `userData` en labels/namen waarmee `list` hem terugvindt. */
  create(spec: CreateSpec): Promise<ServerInfo>;
  /** Server (en wat erbij hoort, zoals een los IP-adres) verwijderen. Bestaat hij al niet meer: geen fout. */
  destroy(serverId: string): Promise<void>;
  /** De server weg, maar de schijf blijft los in het account staan onder deze naam. Alleen samen met `looseDisks` (welke er staan) en `deleteDisk`. */
  destroyKeepDisk?(serverId: string, naam: string): Promise<void>;
  looseDisks?(naam: string): Promise<string[]>;
  deleteDisk?(disk: string): Promise<unknown>;
  /** Kopieën van de schijf van deze vervangen servers (console/reservevervangen.ts). Weg met `deleteDisk`. */
  oudeKopieen?(nodeIds: string[]): Promise<string[]>;
  /**
   * Opnieuw starten zonder iets te wissen, voor een server die niet meer antwoordt (stil.ts). `hard`: de gewone manier hielp niet, dus
   * zonder het systeem eerst af te sluiten.
   */
  restart?(serverId: string, hard?: boolean): Promise<void>;
  /** Aan- of uitzetten, en wachten tot het zover is. */
  power?(serverId: string, on: boolean): Promise<void>;
  /**
   * Dezelfde server en hetzelfde adres met een schone schijf en een nieuw opstartscript. Geeft de id van de oude schijf, die los bewaard
   * blijft; mislukt het, dan zit de oude er weer in. Alleen samen met `restoreDisk` (de oude terug) en `schijf` (wat er nu in zit).
   */
  rebuild?(serverId: string, nodeId: string, userData: string): Promise<string>;
  restoreDisk?(serverId: string, disk: string): Promise<void>;
  schijf?(serverId: string): Promise<string>;
  /** Alleen als `rebuild` de server zelf ook vervangt (Scaleway): welke server heeft dit adres nu, en de oude weg als de nieuwe meedoet. */
  opAdres?(serverId: string): Promise<string | null>;
  naRebuild?(serverId: string, naam: string): Promise<unknown>;
  renameDisk?(disk: string, title: string): Promise<unknown>;
  /** Alle servers van dit cluster (om vergeten servers op te ruimen). Een fout bij inloggen moet een fout geven. */
  list(cluster: string): Promise<{ serverId: string; nodeId: string }[]>;
  /** Reverse DNS (PTR) van de IP-adressen zetten, als de aanbieder dat via de API kan. */
  setPtr?(server: ServerInfo, hostname: string): Promise<void>;
  /**
   * Het cloud-init-script (met geheimen) bij de aanbieder weghalen zodra de server draait, als de aanbieder het via
   * de API laat lezen en wissen (Scaleway). Bestaat de server niet meer: geen fout.
   */
  clearUserData?(serverId: string): Promise<void>;
  /**
   * De firewall van de aanbieder zelf, vóór de server: van buiten komt alleen `tcp` (poorten) binnen. Doet niets als alles
   * al zo staat. "open" = iemand heeft hem met opzet opengezet (label eigen-firewall=open); dan blijft hij zo. "proef" = een
   * proefaccount: de aanbieder houdt de firewall dan zelf dicht en laat er niets aan wijzigen.
   * Alleen bij aanbieders waar dit is ingebouwd; op elke server draait daarnaast ufw.
   */
  protect?(serverId: string, tcp: number[]): Promise<"dicht" | "open" | "proef">;
  country(region: string): string;
}

/**
 * `uit`: de eigenaar wil dit niet meer voor iets nieuws (aanbiedereigen.ts). Wat er al staat houdt zijn naam en prijs.
 * `alles`: een prijs van de eigenaar zelf, met het adres en de gewone schijf er al in.
 */
export interface SizeOption { size: string; label: string; ramGb: number; cpus: number; monthly: number | null; uit?: boolean; alles?: boolean; /** Met een langzamere schijf dan de gewone servers van deze aanbieder. Je cloud kiest zo'n formaat niet uit zichzelf, ook niet bij Zuinig (schijfsnelheid.ts). */ traag?: boolean }

export interface RegionInfo { id: string; label: string; country: string; city: string; uit?: boolean; /** Waarom hier geen nieuwe server komt. Wat er al staat houdt zijn naam. */ geenNieuw?: string }

// ───────── Opslag ─────────

export interface StorageRegion { id: string; label: string; country: string; endpoint: string; uit?: boolean }

// ───────── DNS ─────────

export type DnsRecordType = "A" | "AAAA" | "MX" | "TXT";

export interface DnsProvider {
  readonly name: string;
  /**
   * Zet alle records van één naam en type (vervangt wat er stond). `values` in zonebestand-notatie:
   * A/AAAA een adres, MX "10 mail.voorbeeld.nl.", TXT tussen aanhalingstekens (lange waarden als "…" "…").
   * Een lege lijst haalt de records weg.
   */
  setRecords(sub: string, type: DnsRecordType, values: string[], ttl: number): Promise<void>;
  /** Alles in één vraag, als de aanbieder dat kan. `vers`: ook wat er volgens een tussenstation (de Dienst) al zo staat. */
  setAll?(regels: DnsRegel[], vers?: boolean): Promise<void>;
}
export interface DnsRegel { sub: string; type: DnsRecordType; values: string[]; ttl: number }

// ───────── Adapter ─────────

/** Een invoerveld voor inloggegevens (de console toont het, de kluis bewaart het). */
export interface Field {
  key: string;
  label: string;
  /** Geheim: gemaskeerd tonen, nooit in logboeken. */
  secret?: boolean;
  help?: string;
  /** Mag leeg blijven. */
  optional?: boolean;
  placeholder?: string;
}

export interface BeperktAccount { /** Wat je cloud voortaan gebruikt. */ velden: Record<string, string>; /** Je cloud gebruikt het: eerdere accounts voor deze cloud kunnen weg. */ klaar(): Promise<void>; /** Toch niet. */ terug(): Promise<void> }
export interface ServersCapability {
  regions: RegionInfo[];
  /** Een Provider met de ingevulde velden (config.providers[id]). */
  create(fields: Record<string, string>): Provider;
  /** Live formaten en prijzen in een regio (prijs per maand in euro, of null als onbekend). */
  fetchSizes(fields: Record<string, string>, region: string): Promise<SizeOption[]>;
  /** Welke plekken dit account heeft, zoals ze in `regions` staan ("REGIO" of "REGIO@ZONE"). Alleen lezen. */
  vindPlekken?(fields: Record<string, string>): Promise<string[]>;
  /**
   * Een eigen account voor je servers, gemaakt met de sterke sleutel van de eigenaar: het kan bij de servers en niet bij de opslag. Bewijst zelf dat dat zo is, en
   * laat anders niets achter. Alleen waar de gewone sleutel van de servers overal bij kan.
   */
  eigenAccount?(fields: Record<string, string>, w: { cluster: string; wachtMs?: number }): Promise<BeperktAccount>;
  /** Is dit zo'n eigen account? Dan kan je cloud er geen opslag mee maken of openen. */
  isEigenAccount?(fields: Record<string, string>): boolean;
  /** De schijf van een server in GB, zover bekend. Ontbreekt dit, dan weten we het niet. */
  schijf?: {
    /** Wat er per formaat bij zit; met `kies` erbij is dat het meeste wat zonder extra kosten kan. */
    inbegrepen?(fields: Record<string, string>, region: string): Promise<Record<string, number>>;
    /** Je kiest de grootte zelf bij het maken (CreateSpec.disk). */
    kies?: boolean;
    /** Euro per GB per maand voor wat er boven de 25 GB komt, als er niets is inbegrepen. */
    prijsGb?: number;
  };
  /**
   * "Sleutels controleren": ALLEEN lezende verzoeken (nooit iets maken of wijzigen). Geeft een lijstje controles
   * (inloggen, servers bekijken, prijzen, rechten …; zie check.ts). Zonder check gebruikt de console een algemene
   * controle (servers opsommen en formaten ophalen).
   */
  check?(fields: Record<string, string>): Promise<KeyCheck[]>;
  /**
   * Wat het account bij deze aanbieder echt verbruikte in een maand ("2026-12") en welk tegoed er nog is, in euro. ALLEEN
   * lezende verzoeken. Geldt voor het hele account, dus ook voor wat er buiten deze cloud op draait. null = niet te lezen.
   * Mag de sleutel het niet lezen, geef dan `uitleg` en `magNiet`. Lukt het even niet, gooi dan een fout: de vorige stand blijft staan.
   */
  account?(fields: Record<string, string>, month: string): Promise<AccountCosts>;
  /** Zonder `account`: waarom deze aanbieder het verbruik niet laat zien. */
  accountUitleg?: string;
  /** Wat een server hier kost bovenop de prijs van het formaat (een vast adres), in euro per maand. null = weet hij niet. */
  fetchBij?(fields: Record<string, string>, region: string): Promise<number | null>;
  /** Alles wat er in dit account staat (servers, schijven, adressen …), voor "Alle onderdelen". ALLEEN lezende verzoeken; de lezers staan in onderdelen/bij. */
  onderdelen?(fields: Record<string, string>, lees: Lees): Promise<void> | void;
  /**
   * Een losse schijf, een kopie of een los adres weghalen. `plek` geeft waar het staat (onderdelen/bij/weg.ts), of null als dat hier niet kan.
   * Wordt alleen gebruikt als de eigenaar het met zijn wachtwoord vraagt en het vlak ervoor nog eens is nagekeken (onderdelen/opruimen.ts).
   */
  opruimen?: { plek(x: Stuk): string | null; weg(fields: Record<string, string>, plek: string): Promise<unknown> };
  /** Wat verkeer naar buiten hier kost: euro per GB, en per formaat hoeveel GB per maand gratis is. Zonder dit geldt tarieven.ts. */
  fetchVerkeer?(fields: Record<string, string>, region: string): Promise<{ gb: number; vrij: Record<string, number> } | null>;
}

export interface Kostenpost { naam: string; bedrag: number }
/** Eén server of opslagplek, zoals de aanbieder die noemt. */
export interface Kostendeel { id: string; naam: string; bedrag: number }
export interface AccountCosts { spent: number | null; balance: number | null; /** Het verbruik per soort (rekening.ts). */ posten?: Kostenpost[]; /** Per onderdeel, als de aanbieder dat geeft. */ delen?: Kostendeel[]; /** Wat de aanbieder zelf verwacht voor het einde van deze maand. */ verwacht?: number | null; /** Waarom het er niet is, en wat eraan te doen is. */ uitleg?: string; /** Het ligt aan de rechten van de sleutel. Het scherm Aanbieders zegt dat meteen bij het invullen. */ magNiet?: boolean }

/** Prijzen per GB per maand per soort opslag (lagen.ts), en per GB die eruit gaat of uit het archief komt. Wat ontbreekt is niet gevonden. */
export interface OpslagPrijzen { gewoon?: number; zuinig?: number; archief?: number; verkeer?: number; ophalen?: number }

export interface StorageCapability {
  /** Naam in de keuzelijst, bijv. "Hetzner Object Storage". */
  name: string;
  /** S3-endpoints per regio (https). Bij `customEndpoint` vult de gebruiker het endpoint zelf in. */
  regions: StorageRegion[];
  customEndpoint?: boolean;
  /** Waar maak je de S3-sleutels aan (Nederlands). */
  keyHelp: string;
  /** Maakt met de inloggegevens van de servers een S3-sleutel in hetzelfde account, zodat de eigenaar dat niet zelf hoeft te doen. */
  maakSleutel?(fields: Record<string, string>): Promise<{ toegang: string; geheim: string }>;
  /** De opslag helemaal klaarzetten met een sterke sleutel van de eigenaar (../opslagmaken.ts). */
  maken?: OpslagMaken;
  /** Anders dan de signupUrl van de adapter (leeg = geen). */
  signupUrl?: string;
  /**
   * Lijstprijs in euro per GB (10^9 bytes) per maand voor wat er in de bucket staat, of null (of weggelaten) als we
   * hem niet betrouwbaar weten; de console toont dan "onbekend". Zie `priceInfo` voor btw, bron en datum.
   * Gebruikt voor de kostenschatting (src/cluster/costs.ts); wat verkeer kost staat in tarieven.ts.
   */
  pricePerGbMonth?: number | null;
  /** Prijs in euro per maand voor elke aangebroken stap van `gb` GB (minstens één stap), in plaats van een prijs per GB. */
  priceStep?: { gb: number; price: number };
  /** De prijzen van nu in deze regio, als de aanbieder een openbare prijslijst heeft. Er is geen sleutel voor nodig. */
  fetchPrijzen?(region: string): Promise<OpslagPrijzen>;
  priceInfo?: StoragePriceInfo;
}

/**
 * Een aanbieder waar je cloud zelf een opslagplaats kan maken. Daar is een sterke sleutel voor nodig, die ook bij je back-ups zou kunnen. Die wordt
 * één keer gebruikt; bewaard wordt alleen de beperkte sleutel die eruit komt. Geen bestanden of instellingen: dit moet ook op de telefoon kunnen draaien.
 */
export interface OpslagMaken {
  /** De sterke sleutel. Hoe de eigenaar die maakt staat in web/shared/cloudstappen.js. */
  velden: Field[];
  /** Locaties, als dat er meer of andere zijn dan bij `regions`. */
  plekken?: StorageRegion[];
  /** Kan de sleutel die je cloud al heeft voor zijn servers dit ook? */
  metServers?: boolean;
  /** Duurt het klaarzetten bij de aanbieder zelf lang? */
  traag?: boolean;
  /** Nog eens met dezelfde gegevens gebruikt wat er al staat. */
  maak(velden: Record<string, string>, w: { doel: "backup" | "replica"; plek: StorageRegion; bucket: string; naam: string; wachtMs: number }): Promise<NieuweOpslag>;
  /** Alles wat `maak` onder deze naam maakte weer weg, met wat erin staat. Alleen voor de opslag van een oefening (oefening/overstap.ts). true = er is niets meer van. */
  weg?(velden: Record<string, string>, w: { bucket: string; naam: string }): Promise<boolean>;
  /**
   * Bij een opslagplaats waar je cloud niets mag wissen: de sleutel van de eigenaar in de vorm die daar werkt. Alleen Beheer vraagt dit, om oude back-ups weg te
   * halen (console/opruimen.ts). `sleutel`: de toegangssleutel die je cloud er heeft. `klaar` trekt hem weer in, als hij alleen hiervoor gemaakt is.
   */
  eigenaar?(velden: Record<string, string>, sleutel: string, endpoint?: string): Promise<{ accessKey: string; secretKey: string; klaar?: () => Promise<void> }>;
  /**
   * Een back-up die er al is op slot: een nieuwe sleutel voor je cloud die lezen en toevoegen kan, en niets wissen (../opslagmaken.ts). `klaar` trekt de vorige
   * sleutel in, en `terug` de nieuwe. `beheer` is alleen om in te stellen en te proberen, en gaat met `beheerWeg`.
   */
  opSlot?(velden: Record<string, string>, w: { endpoint: string; bucket: string; accessKey: string; wachtMs: number }): Promise<{ accessKey: string; secretKey: string; beheer: { accessKey: string; secretKey: string }; beheerWeg(): Promise<void>; klaar(): Promise<void>; terug(): Promise<void> }>;
}
export interface NieuweOpslag { endpoint: string; region: string; accessKey: string; secretKey: string; /** Mag de beperkte sleutel geen bucket maken of instellen, dan gaat dat hiermee. */ beheer?: { accessKey: string; secretKey: string };
  /** `beheer` is alleen hiervoor gemaakt en gaat hiermee weer weg. */ klaar?: () => Promise<void>; /** Je cloud kan hier niets wissen. */ alleenToevoegen?: boolean }

export interface StoragePriceInfo {
  /** Afgerekend in stappen van zoveel GB, met minstens één stap (UpCloud: per 250 GB). */
  stepGb?: number;
  /** "excl" = exclusief btw; "onbekend" = de prijslijst zegt het niet. */
  vat: "excl" | "onbekend";
  /** Datum waarop de prijs op de prijslijst is nagekeken (JJJJ-MM-DD). */
  checked: string;
  /** Waar de prijs staat. */
  source: string;
  /** Toelichting (Nederlands). */
  note?: string;
}

export interface DnsCapability {
  /** Anders dan de naam van de adapter, bijv. "Hetzner DNS". */
  name?: string;
  /** Velden voor DNS; standaard dezelfde als voor servers (`fields` van de adapter). */
  fields?: Field[];
  /** Waar maak je het token aan en wat moet er al klaarstaan (Nederlands). Standaard de keyHelp van de adapter. */
  keyHelp?: string;
  /**
   * Controleren dat de sleutel werkt en de zone bestaat (of aanmaken als de aanbieder dat kan).
   * Geeft de nameservers die de gebruiker bij zijn registrar moet invullen. Fouten in gewone taal.
   */
  connect(fields: Record<string, string>, zone: string): Promise<{ nameservers: string[] }>;
  /** De DnsProvider waarmee het cluster records bijwerkt. */
  create(name: string, fields: Record<string, string>, zone: string): DnsProvider;
  /** De zones die deze sleutel mag zien, voor "Alle onderdelen". ALLEEN lezende verzoeken. */
  onderdelen?(fields: Record<string, string>, lees: Lees, zone: string): Promise<void> | void;
  /**
   * "Sleutels controleren" voor DNS: ALLEEN lezen (anders dan connect maakt dit nooit een zone aan). `zone` kan
   * leeg zijn; controleer dan alleen het inloggen en het bekijken van zones.
   */
  check?(fields: Record<string, string>, zone: string): Promise<KeyCheck[]>;
  /**
   * Regel voor Caddy (DNS-01-certificaten), bijv. `dns hetzner <token>`. Alleen als de module in
   * Dockerfile.caddy zit; anders weglaten (Caddy gebruikt dan HTTP-01, zie PROVIDERS.md).
   * Geeft "" als er een veld ontbreekt; dan probeert caddyfile() de volgende DNS-koppeling.
   */
  caddy?(fields: Record<string, string>): string;
}

/** Optioneel: een "snelle route" waarbij de console met één sleutel alles regelt (nu alleen Scaleway). */
export interface QuickCapability {
  title: string;
  signupUrl: string;
  keysUrl: string;
}

export interface ProviderAdapter {
  /** Korte, unieke id (kleine letters): sleutel in config.providers, dns[].type, placement.provider. */
  id: string;
  /** Merknaam, bijv. "Hetzner Cloud". */
  name: string;
  /** Bedrijf en land, bijv. "Hetzner Online GmbH (Duitsland)". */
  owner: string;
  /** Land van het bedrijf (rechtsgebied), ISO-code. */
  home: string;
  /** Waar je een account maakt (leeg = niet van toepassing). */
  signupUrl: string;
  /** Waar maak je de API-sleutel en welke rechten zijn nodig (Nederlands, gewone taal). */
  keyHelp: string;
  /** Inloggegevens voor servers (en standaard ook voor DNS). */
  fields: Field[];
  servers?: ServersCapability;
  storage?: StorageCapability;
  dns?: DnsCapability;
  quick?: QuickCapability;
  /** Alleen in tests (EIGEN_CONSOLE_LOCAL=1) zichtbaar in de console. */
  testOnly?: boolean;
}
