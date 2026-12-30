/**
 * Verder met helemaal nieuwe sleutels. Wie in je cloud is geweest, kent de hoofdsleutel en de sleutels van je opslag. Je cloud begint dan met een nieuwe
 * hoofdsleutel en een nieuwe, lege opslag. Alles van ervoor staat nog in de oude, op slot met de oude sleutel: dat is de `Herkomst`.
 *
 * Een server leest daar zijn database en bestanden uit alsof het gewone opslag is: `Omgezet` haalt iets met de oude sleutel van het slot en doet het meteen
 * met de nieuwe weer op slot, zodat de rest van de cloud er niets van hoeft te weten. Schrijven of wissen kan er niet. Elk bestand gaat daarna naar de nieuwe
 * opslag, en staat alles daar, dan vergeet elke server de oude sleutel (`herkomstRonde`). In de oude opslag verandert niets.
 */
import crypto from "node:crypto";
import type { Readable } from "node:stream";
import { door } from "../stroom.js";
import { keysFor, writeClusterConfig, type ClusterConfig, type Keys } from "./config.js";
import { lastSeq } from "./changelog.js";
import { DecryptStream, EncryptStream } from "./crypto.js";
import type { ClusterService } from "./service.js";
import { makeStore, toBuffer, type ObjectStore, type StoreConfig } from "./stores.js";

export interface Herkomst { /** De hoofdsleutel van toen (hex). */ masterKey: string; stores: StoreConfig[] }

const alleenLezen = async (): Promise<never> => { throw new Error("In je vorige opslag verandert niets meer"); };
/** Alleen de database en de bestanden: instellingen van toen horen bij de oude sleutels. */
const deel = (key: string) => (key.startsWith("blobs/") ? "blobs" : key.startsWith("db/") ? "db" : null);

class Omgezet implements ObjectStore {
  readonly name: string; readonly config: StoreConfig; readonly purpose = "backup" as const;
  constructor(private oud: ObjectStore, private van: Keys, private naar: Keys) {
    this.name = `vorige ${oud.name}`; this.config = { ...oud.config, name: this.name };
  }
  async get(key: string): Promise<Readable | null> {
    const d = deel(key), r = d && await this.oud.get(key);
    return r ? door(door(r, new DecryptStream(this.van[d!]!)), new EncryptStream(this.naar[d!]!)) : null;
  }
  async getBuffer(key: string) { const r = await this.get(key); return r && toBuffer(r); }
  async head(key: string) { return !!deel(key) && this.oud.head(key); }
  async list(prefix: string, na?: string) { return (await this.oud.list(prefix, na)).filter((o) => deel(o.key)); }
  uitArchief(key: string, dagen: number) { return this.oud.uitArchief ? this.oud.uitArchief(key, dagen) : alleenLezen(); }
  put = alleenLezen; delete = alleenLezen;
  presignGet(): string { throw new Error("Je vorige opslag geeft geen adressen uit"); }
}

/** De opslag van toen, te lezen met de sleutels van nu. */
export const bronnen = (c: ClusterConfig): ObjectStore[] => (c.masterKey ? (c.herkomst ?? []).flatMap((h) => h.stores.map((s) => new Omgezet(makeStore(s), keysFor(h), keysFor(c)))) : []);
/** Alles waar de database uit terug kan komen. Wat de nieuwe cloud al bewaarde heeft een hogere term, en gaat dus vanzelf voor. */
export const voorHerstel = (c: ClusterConfig): ObjectStore[] => [...c.stores.map(makeStore), ...bronnen(c)];

/** Waaraan servers onder elkaar deze herkomst herkennen, zonder dat er een sleutel in de database komt. */
export const merk = (h: Herkomst[]) => crypto.createHash("sha256").update(`herkomst:${h.map((x) => x.masterKey).join()}`).digest("hex").slice(0, 16);
const AF = "herkomst_af";

/** Hoeveel er nog uit de vorige opslag moet komen, of null als er geen is. `kwijt` staat nergens meer, en houdt het niet op. */
export function nogOver(svc: ClusterService): { bestanden: number; klaar: boolean } | null {
  if (!svc.cfg.herkomst?.length || !svc.db) return null;
  const halen = Math.max(0, svc.ontbreekt() - svc.kwijt().length), brengen = svc.blobQueueLength(), seq = lastSeq(svc.db);
  // Eerst moet elke nieuwe opslag een volledige back-up en alles van daarna hebben, en is nagekeken welke bestanden er ontbreken.
  const bij = svc.stores.length > 0 && svc.stores.every((s) => svc.metSnapshot.has(s.name) && !svc.toCheck.has(s.name) && (svc.storeProgress.get(s.name) ?? 0) >= Math.min(seq, svc.lastSnapshotSeq || seq));
  return { bestanden: halen + brengen, klaar: !halen && !brengen && bij };
}

/** Elke minuut, op elke dataserver. De leider kijkt of alles over is; daarna vergeet elke server waar het vandaan kwam. */
export function herkomstRonde(svc: ClusterService, cfgFile: string) {
  const h = svc.cfg.herkomst; if (!h?.length || !svc.db) return;
  if (svc.raft.isLeader() && svc.leaderInit && svc.getSetting(AF) !== merk(h) && nogOver(svc)?.klaar) {
    svc.setSettingRaw(AF, merk(h));
    svc.event("config", "Alles staat nu in je nieuwe opslag, op slot met je nieuwe sleutel. De vorige is niet meer nodig");
  }
  if (svc.getSetting(AF) !== merk(h)) return;
  delete svc.cfg.herkomst; svc.bronnen = [];
  writeClusterConfig(cfgFile, svc.cfg);
}
