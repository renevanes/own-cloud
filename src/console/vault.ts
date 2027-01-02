import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { open, seal } from "../cluster/crypto.js";
import type { ClusterConfig } from "../cluster/config.js";
import { opPapier } from "./herstelsleutel.js";

/**
 * De kluis: de beheerconfiguratie (hoofdsleutel, tokens) versleuteld met een wachtwoordzin.
 * scrypt (N=2^15, r=8) → AES-256-GCM. Het bestand mag gerust in een synchronisatiemap of back-up staan.
 */

export interface ConsoleState {
  /** Bij het herstellen kwam er een nieuwe opslagsleutel; die gaat bij het wekken vóór wat in de back-up staat. */
  opslagNieuw?: boolean;
  step: string;
  done: boolean;
  keyConfirmed: boolean;
  /** Welke groep (1–8) de controle van de herstelsleutel vraagt; gekozen door de server, weg na de controle. */
  keyAsk?: number;
  /** "Later controleren" gekozen: de stappen gaan door, het overzicht herinnert eraan. Weg na de controle. */
  keyCheckLater?: boolean;
  /**
   * Kluis alleen voor een Eigen Cloud Dienst (aanbieder worden zonder eigen cloud): geen domein, opslag of servers van een
   * cloud. Later kan er een cloud bij (POST /api/setup/cloud); dan gaat deze vlag weg.
   */
  alleenDienst?: boolean;
  /** "manual", "dienst" of de id van een DNS-adapter (desec, hetzner, scaleway, exoscale, ovh, …). */
  dnsMode?: string;
  /** Hoe je aan je domein komt: eigen domein, gratis naam.dedyn.io, nieuw via de dienst, of een gratis adres van de dienst (sub). */
  domainMode?: "own" | "free" | "buy" | "sub";
  /** Account bij deSEC dat de console zelf heeft aangemaakt. */
  desec?: { email: string; password: string; at: number };
  /** Eigen Cloud Dienst (centrale betaalde dienst). */
  /** url = de gekozen aanbieder (zijn Eigen Cloud Dienst); invite = uitnodigingscode van die aanbieder. */
  dienst?: { url?: string; invite?: string; email?: string; token?: string; orderId?: string; bundle?: string; mode?: string; applied?: boolean; transferCode?: string; hulp?: string;
    /** Een ander pakket gekozen: de draaiende cloud moet nog servers bijbouwen of weghalen (bundel.ts). */
    serversAanpassen?: boolean;
    /** Welke toegang de cloud heeft; na opschorten geeft de Dienst een nieuwe. */
    toegang?: number };
  /** Overstappen naar een andere aanbieder of naar zelf beheren (zie overstap.ts). */
  overstap?: import("./overstap.js").OverstapState;
  /** Aantal gebruikers in de cloud volgens het abonnement (0 = onbeperkt). */
  maxUsers?: number;
  /** Je pakket heeft geen derde server: je opslag beslist mee (de instelling `opslag_scheids` van je cloud). */
  opslagBeslist?: boolean;
  preset?: string;
  /** Sinds wanneer er gestart wordt; weg zodra de eerste server er is of het mislukte. */
  startPoging?: number;
  firstLaunch?: { at: number; nodeId: string; provider: string; region: string; clusterUrl?: string; apiUrl?: string };
  appPasswordHash?: string;
  /** De sleutel op het herstelblad, als die een andere is dan de hoofdsleutel (herstelsleutel.ts). Alleen hier; je servers kennen hem niet. */
  herstel?: import("./herstelsleutel.js").Herstel;
  /** Hoe het stond toen deze kluis en de cloud voor het laatst gelijk waren (gelijk.ts). */
  gelijk?: import("../cluster/beheerstand.js").Basis;
  /** Alleen in de kopie in de opslag: met welk herstelblad de kluis daar op slot zit. */
  kluisVan?: { id: string; at: number };
  /** Op een ander toestel kwam er een nieuwer herstelblad; het blad van dit toestel opent de kluis in de opslag niet meer. */
  bladElders?: boolean;
  /** Sleutels waarmee Beheer bij een aanbieder iets kan maken (sterk.ts). Alleen hier; je cloud krijgt ze nooit. */
  sterk?: Record<string, import("./sterk.js").Sterk>;
  /** Een back-up kreeg een nieuwe sleutel (opslot.ts), en de vorige moet nog weg: naam van de opslag en het nummer van die sleutel. */
  vorigeSleutels?: Record<string, string>;
  /** Na een inbraak met alles nieuw verder (nieuwesleutels.ts): wat er klaarstaat, en waar je cloud eerder zijn opslag had. Je servers krijgen dit niet. */
  nieuweStart?: import("./nieuwesleutels.js").NieuweStart;
  vorige?: import("./nieuwesleutels.js").Vorige[];
  /** Wat eruit kwam toen Beheer je back-ups van buiten nakeek (nakijken.ts), en tot wanneer je van gewiste bestanden al weet. Alleen hier; je servers zien dit niet. */
  nagekeken?: import("./nakijken.js").Uitslag;
  gewistBekend?: number;
  /** Een nieuw herstelblad dat al gemaakt is, maar nog niet bevestigd. */
  herstelNieuw?: import("./herstelsleutel.js").Klaargezet;
  /** Wachtwoorden die de console maakte en bewaart (zie wachtwoorden.ts), later op te vragen. */
  wachtwoorden?: import("./wachtwoorden.js").Wachtwoord[];
  /**
   * Beperkte kluis van het technisch beheer: geen hoofdsleutel, geen herstelblad, geen sterke sleutels. Alleen als de eigenaar
   * dat apart aanzette. De volle kluis blijft van de eigenaar.
   */
  techniek?: import("./techniekkluis.js").TechniekStandInKluis;
  alertEmail?: string;
  /** Budget in euro per maand voor de kostenschatting (Kosten op het overzicht); weg = geen budget. */
  budget?: number;
  mailRelay?: string;
  spfExtra?: string;
  /** Extra DNS-records die de cloud zelf beheert (bijv. de DKIM-sleutel van de mail-relay van Scaleway). */
  extraDns?: { sub: string; type: "TXT"; value: string }[];
  /** "Eén sleutel"-route: alles bij Scaleway door de console zelf ingericht. */
  quick?: "scaleway";
  /** Maildomein bij Scaleway (om bij opnieuw beginnen op te ruimen). */
  temDomainId?: string;
  nameservers?: string[];
  catalog?: Record<string, Record<string, { data?: import("./catalog.js").SizeOption; witness?: import("./catalog.js").SizeOption }>>;
}

export type AdminConfig = ClusterConfig & { console: ConsoleState };

/** `lock: "herstelsleutel"`: de kluis gaat open met de sleutel op je herstelblad (en in de app met je vingerafdruk), niet met een wachtwoordzin. */
interface VaultFile { v: 1; salt: string; N: number; r: number; p: number; data: string; lock?: "herstelsleutel" }

/** Een herstelsleutel zoals iemand hem overtypt (spaties, hoofdletters, o/i/l) → 64 tekens 0–9 en a–f. */
export const normKey = (x: string) => x.replace(/\s|-/g, "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");

/**
 * Voor nieuwe kluizen. Elk bestand onthoudt zijn eigen waarden. Zwaarder (p=3) kan later: versies tot en met december 2026 schreven bij het
 * bewaren altijd deze waarden terug en zouden een zwaardere kluis daarmee onbruikbaar maken.
 */
const PARAMS = { N: 1 << 15, r: 8, p: 1 };

function derive(pass: string, salt: Buffer, N = PARAMS.N, r = PARAMS.r, p = PARAMS.p) {
  return crypto.scryptSync(pass.normalize("NFKC"), salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 });
}

export class Vault {
  private key: Buffer | null = null;
  private salt: Buffer | null = null;
  private params = PARAMS;
  private keyLock = false;
  /** Met welke herstelsleutel hij nu op slot gaat (alleen bij keyLock). */
  private slotzin = "";
  config: AdminConfig | null = null;
  constructor(readonly file: string) {}

  exists() {
    return fs.existsSync(this.file);
  }
  unlocked() {
    return !!this.config;
  }

  /** `keyLock`: de sleutel op het herstelblad is de sleutel van de kluis; er is geen wachtwoordzin. */
  create(pass: string, cfg: AdminConfig, keyLock = false) {
    this.slotzin = keyLock ? normKey(opPapier(cfg) ?? "") : ""; // ook leegmaken: anders denkt save() dat er een nieuw herstelblad is
    if (keyLock) pass = this.slotzin;
    if (pass.length < 12) throw new Error("Kies een wachtwoordzin van minstens 12 tekens");
    this.keyLock = keyLock;
    this.salt = crypto.randomBytes(16);
    this.params = PARAMS;
    this.key = derive(pass, this.salt);
    this.config = cfg;
    this.save();
  }

  /** Opnieuw beginnen: kluisbestand weg (de herstelsleutel is daarmee ook van dit toestel weg). */
  destroy() {
    this.lock();
    fs.rmSync(this.file, { force: true });
  }

  /** Gaat de kluis open met de herstelsleutel (in plaats van een wachtwoordzin)? Werkt ook als hij op slot is. */
  lockedWithKey() {
    try { return (JSON.parse(fs.readFileSync(this.file, "utf8")) as VaultFile).lock === "herstelsleutel"; } catch { return false; }
  }

  unlock(pass: string) {
    const f = JSON.parse(fs.readFileSync(this.file, "utf8")) as VaultFile;
    const keyLock = f.lock === "herstelsleutel";
    if (keyLock) pass = normKey(pass);
    const salt = Buffer.from(f.salt, "base64");
    const key = derive(pass, salt, f.N, f.r, f.p);
    try {
      this.config = JSON.parse(open(key, Buffer.from(f.data, "base64"), "vault").toString("utf8"));
    } catch {
      throw new Error(keyLock ? "Dat is niet je herstelsleutel" : "Wachtwoordzin klopt niet");
    }
    this.keyLock = keyLock;
    this.slotzin = keyLock ? normKey(opPapier(this.config!)) : "";
    this.key = key;
    this.salt = salt;
    this.params = { N: f.N, r: f.r, p: f.p };
  }

  lock() {
    this.key = null;
    this.config = null;
    this.slotzin = "";
  }

  save() {
    if (!this.key || !this.salt || !this.config) throw new Error("Kluis is op slot");
    // Een nieuw herstelblad: voortaan gaat hij daarmee open.
    const zin = this.keyLock ? normKey(opPapier(this.config)) : "";
    if (zin !== this.slotzin) { if (zin.length < 12) throw new Error("Herstelsleutel ontbreekt"); this.slotzin = zin; this.salt = crypto.randomBytes(16); this.params = PARAMS; this.key = derive(zin, this.salt); }
    const f: VaultFile = { v: 1, salt: this.salt.toString("base64"), ...this.params, data: seal(this.key, JSON.stringify(this.config), "vault").toString("base64"), ...(this.keyLock ? { lock: "herstelsleutel" as const } : {}) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(f), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
