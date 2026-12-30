/**
 * De map met een kopie waar terughalen.ts uit leest: die op een NAS, of een back-up op een eigen machine. Zo'n machine bewaart ook wat overschreven of
 * weggegooid werd (`.oud/<dag>/…`, opslag/s3.ts). Zijn er van één bestand meer versies, dan telt niet de laatste maar de eerste die echt te openen is.
 *
 * Terug naar een eerder moment: dan telt van de database alleen wat hier toen ook al binnen was. De datum in de naam van een back-up schrijft de cloud
 * zelf; wanneer hij binnenkwam houdt dit apparaat bij. Een NAS haalt eens per nacht, dus die krijgt een dag speling; een eigen machine krijgt alles meteen.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BEGIN, beginKlopt, DecryptStream } from "../cluster/crypto.js";
import type { Keys } from "../cluster/config.js";
import { FsStore } from "../cluster/stores.js";
import { OUD } from "../opslag/s3.js";

/** Deze bestanden heten naar hun eigen inhoud, dus die is na te rekenen. */
const OP_INHOUD = /^blobs\/(?:mail\/(?:raw|attachments|outbox)|photos\/originals|files)\/(?:.*\/)?([0-9a-f]{64})(?:\.[a-z0-9]+)?$/;
/** `tot`: terug naar dit moment. `ookLater`: ook wat hier pas later binnenkwam. `heel`: doe alsof er niet is wat niet te openen is, zodat de rest nog aansluit. */
interface Hoe { tot?: number; ookLater?: boolean; heel?: boolean }

export class KopieMap extends FsStore {
  /** Per bestand de dagen waarop de vorige inhoud opzij ging, de oudste eerst. */
  private oud = new Map<string, string[]>();
  private keys?: Pick<Keys, "db" | "blobs">; private o: Hoe = {}; private speling: number;

  constructor(private basis: string) {
    super({ name: "thuis", type: "fs", purpose: "backup", dir: basis });
    this.speling = fs.existsSync(path.join(basis, ".instelling.json")) ? 36e5 : 864e5;
    const top = path.join(basis, OUD);
    for (const dag of fs.existsSync(top) ? fs.readdirSync(top).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort() : []) {
      for (const e of fs.readdirSync(path.join(top, dag), { withFileTypes: true, recursive: true })) {
        if (!e.isFile()) continue;
        const key = path.relative(path.join(top, dag), path.join(e.parentPath, e.name)).split(path.sep).join("/");
        this.oud.set(key, [...(this.oud.get(key) ?? []), dag]);
      }
    }
  }
  lees(keys: Pick<Keys, "db" | "blobs">, o: Hoe = {}) { this.keys = keys; this.o = o; return this; }

  /** Alle versies van een bestand, die het eerst geprobeerd wordt vooraan. */
  versies(key: string): string[] {
    const nu = path.join(this.basis, key), er = fs.existsSync(nu) ? [nu] : [], dagen = this.oud.get(key) ?? [], plek = (l: string[]) => l.map((d) => path.join(this.basis, OUD, d, key)), { tot, ookLater } = this.o;
    // Een back-up van de database krijgt nooit andere inhoud. Staat er toch meer dan één versie, dan is de eerste de echte.
    if (key.startsWith("db/")) { const l = [...plek(dagen), ...er]; return tot === undefined || ookLater ? l : l.filter((f) => fs.statSync(f).mtimeMs <= tot + this.speling); }
    // Wat op die dag of later opzij ging, stond er op dat moment nog.
    const grens = tot === undefined ? "9" : new Date(tot).toISOString().slice(0, 10);
    return [...plek(dagen.filter((d) => d >= grens)), ...er, ...plek(dagen.filter((d) => d < grens).reverse())];
  }
  private async klopt(key: string, file: string): Promise<boolean> {
    const sleutel = key.startsWith("blobs/") ? this.keys?.blobs : key.startsWith("db/") ? this.keys?.db : undefined; if (!sleutel) return true;
    const hoort = OP_INHOUD.exec(key)?.[1], hash = crypto.createHash("sha256");
    try { await pipeline(fs.createReadStream(file), new DecryptStream(sleutel), new Writable({ write(c: Buffer, _e, klaar) { hash.update(c); klaar(); } })); } catch { return false; }
    return !hoort || hash.digest("hex") === hoort;
  }
  private async kies(key: string): Promise<string | null> {
    const l = this.versies(key);
    if (l.length > 1) for (const f of l) if (await this.klopt(key, f)) return f;
    return l[0] ?? null;
  }
  override async get(key: string) { const f = await this.kies(key); return f ? fs.createReadStream(f) : null; }
  override async getBuffer(key: string) { const f = await this.kies(key); return f ? fs.readFileSync(f) : null; }
  override async head(key: string) { return this.versies(key).length > 0; }
  override async list(prefix: string, na?: string) {
    const l = await super.list(prefix, na), sleutel = this.keys?.db; if (!prefix.startsWith("db/")) return l;
    return l.filter((o) => { const v = this.versies(o.key); return this.o.heel && sleutel ? v.some((f) => begint(sleutel, f)) : v.length > 0; });
  }
  /** Past deze sleutel op een van de volledige back-ups? */
  async past(sleutel: Buffer): Promise<boolean> { return (await super.list("db/snapshots/")).some((o) => this.versies(o.key).some((f) => begint(sleutel, f))); }
}

function begint(sleutel: Buffer, file: string): boolean {
  const buf = Buffer.alloc(BEGIN), fd = fs.openSync(file, "r");
  try { return beginKlopt(sleutel, buf.subarray(0, fs.readSync(fd, buf, 0, BEGIN, 0))); } finally { fs.closeSync(fd); }
}
