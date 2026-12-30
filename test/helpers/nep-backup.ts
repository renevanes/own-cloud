/** Een back-up in een nagebootste opslag, met bestanden, volledige back-ups en wijzigingen van de afgelopen dagen, en wat iemand die erbij kan er dan mee doet. */
import crypto from "node:crypto";
import { DEFAULT_POLICY, keysFor, type ClusterConfig } from "../../src/cluster/config.js";
import { CHUNK, encryptBuffer } from "../../src/cluster/crypto.js";
import { pad } from "../../src/cluster/keten.js";
import type { StoreConfig } from "../../src/cluster/stores.js";
import type { AdminConfig } from "../../src/console/vault.js";
import type { fakeS3 } from "./fake-s3.js";

export const UUR = 3600e3, DAG = 24 * UUR;
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

let nr = 0;
/** Een back-up met `aantal` bestanden uit de afgelopen dagen. */
export async function nepBackup(s3: ReturnType<typeof fakeS3>, aantal = 40, o: { versies?: boolean; vast?: boolean; masterKey?: string } = {}) {
  const NU = Date.now(), nep = `http://127.0.0.1:${await s3.listening}`;
  const bucket = `nakijk-${++nr}`, b = { lock: false, versioning: o.versies ?? true, retentionDays: 0, objects: new Map() } as NonNullable<ReturnType<typeof s3.buckets.get>>; s3.buckets.set(bucket, b);
  const st: StoreConfig = { name: bucket, type: "s3", purpose: "backup", country: "NL", endpoint: nep, region: "x", bucket, accessKey: "k", secretKey: "g", ...(o.vast === false ? {} : { alleenToevoegen: true }) };
  const c = { cluster: "proef", masterKey: o.masterKey ?? "ab".repeat(32), stores: [st], providers: {}, dns: [], policy: DEFAULT_POLICY, console: { step: "klaar", done: true, keyConfirmed: true } } as unknown as AdminConfig, keys = keysFor(c as ClusterConfig);
  /** Zet iets in de opslag alsof dat op `at` gebeurde. */
  const zet = async (key: string, inhoud: Buffer | null, at: number) => { const v = { id: `x${++nr}`, body: inhoud, lockedUntil: 0, at }; b.objects.set(key, b.versioning ? [...(b.objects.get(key) ?? []), v] : [v]); };
  const mappen = [(h: string) => `mail/raw/${h.slice(0, 2)}/${h}.eml`, (h: string) => `files/${h.slice(0, 2)}/${h}`, (h: string) => `photos/originals/2026/0${1 + (parseInt(h[0], 16) % 9)}/${h}.jpg`], namen: string[] = [];
  for (let i = 0; i < aantal; i++) { const inhoud = Buffer.from(`bestand ${bucket} ${i}`), key = `blobs/${mappen[i % 3](sha(inhoud))}`; namen.push(key); await zet(key, await encryptBuffer(keys.blobs!, inhoud), NU - 10 * DAG + i * 1000); }
  for (const d of [3, 2, 1]) await zet(`db/snapshots/${pad(100 - d * 10)}-1-${NU - d * DAG}.snap`, await encryptBuffer(keys.db!, crypto.randomBytes(d === 1 ? CHUNK + 50 : 90)), NU - d * DAG);
  await zet(`db/segments/${pad(91)}-${pad(95)}-1-1.seg`, await encryptBuffer(keys.db!, Buffer.from("wijziging")), NU - UUR);
  return { c, st, b, keys, zet, namen };
}
