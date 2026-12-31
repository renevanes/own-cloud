/**
 * Alles uit een Google-export (Takeout) dat een bestand is: je hele Google Drive met zijn mappen, plaatjes en geluid bij notities, en wat er
 * verder in de export zit en geen eigen plek heeft (filmpjes van YouTube, plaatsen uit Maps). Dat komt in Bestanden, zodat er niets
 * achterblijft bij Google.
 *
 * Opnieuw importeren kan altijd: wat er al staat slaan we over, en wat in Google nieuwer is komt ervoor in de plaats (de vorige inhoud blijft bij
 * Oude versies). Wat iemand hier zelf veranderde, blijft staan.
 */
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import sharp from "sharp";
import { binnenIn } from "../omgevingen/binnen.js";
import { alOud } from "../opslag/gebruik.js";
import { addFile, childByName, createFolder } from "../bestanden/store.js";
import { heeftFoto, metFoto } from "../contacten/foto.js";
import { db } from "../db.js";
import { bestandErbij } from "../delen/erbij.js";
import { spoolUpload } from "../work.js";
import { NOTITIE_BIJLAGE } from "./keep.js";
import { blocked, type FileRow } from "../bestanden/basis.js";

export interface BestandenStand { added: number; updated: number; skipped: number; failed: number }

/** De mappen in Bestanden. */
export const DRIVE_MAP = "Google Drive", KEEP_MAP = "Google Keep", OVERIG_MAP = "Google overig";
const DRIVE = /^(?:Takeout\/)?(?:Google )?Drive\/(.+)$/i, OVERIG = /^Takeout\/([^/]+\/.+)$/i;
const DRIVE_WEG = /^(trash|bin|prullenbak)\//i;
export const inDrive = (name: string) => DRIVE.test(name);
export const uitDrivePrullenbak = (name: string) => DRIVE_WEG.test(DRIVE.exec(name)?.[1] ?? "");

/** In welke map hoort dit, en waar daarin? null = dit is geen export van Google. */
export function plekVoor(name: string, map = DRIVE_MAP): { soort: string; map: string[]; rel: string } | null {
  // Een tweede Google-account heeft een eigen map; de andere twee mappen staan daar dan in.
  const bij = (soort: string) => (map === DRIVE_MAP ? [soort] : [map, soort]);
  const drive = DRIVE.exec(name); if (drive) return { soort: DRIVE_MAP, map: [map], rel: drive[1] };
  if (NOTITIE_BIJLAGE.test(name)) return { soort: KEEP_MAP, map: bij(KEEP_MAP), rel: path.posix.basename(name) };
  const overig = OVERIG.exec(name); return overig ? { soort: OVERIG_MAP, map: bij(OVERIG_MAP), rel: overig[1] } : null;
}

/** Een naam uit de zip die in Bestanden mag: vreemde tekens eruit, en niet te lang (het achtervoegsel blijft). */
export function netteNaam(naam: string): string {
  // eslint-disable-next-line no-control-regex
  let n = naam.normalize("NFC").replace(/[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_").trim();
  if (!n || n === "." || n === "..") n = "_";
  const ext = path.extname(n).length <= 12 ? path.extname(n) : "";
  let begin = [...n.slice(0, n.length - ext.length)];
  while (Buffer.byteLength(begin.join("") + ext) > 200) begin = begin.slice(0, -1);
  return begin.join("").trimEnd() + ext;
}

/** Google zet naast een bestand uit Drive soms "naam-info.json", met wie erbij mag en wanneer het veranderde. Dat is geen bestand van jou. */
export class DriveGegevens {
  private datums = new Map<string, number>(); private info = new Set<string>();
  static mogelijk = (name: string) => inDrive(name) && /-info\.json$/i.test(name);
  voeg(name: string, tekst: string) {
    let j: Record<string, unknown>; try { j = JSON.parse(tekst); } catch { return; }
    if (!j || typeof j !== "object" || typeof j.title !== "string" || !Array.isArray(j.permissions)) return;
    this.info.add(name);
    const op = Date.parse(String(j.content_last_modified ?? j.last_modified_by_any_user ?? ""));
    if (op > 0) this.datums.set(name.replace(/-info\.json$/i, ""), op);
  }
  is(name: string) { return this.info.has(name); }
  datum(name: string) { return this.datums.get(name) ?? this.datums.get(name.slice(0, name.length - path.posix.extname(name).length)); }
}

export class BestandenImport {
  /** Hier zelf veranderd, dus niet overschreven. */
  behouden = 0;
  private mappen = new Map<string, number>(); private gehad = new Map<string, number>();
  constructor(private userId: number, private staging: string, private stand: BestandenStand, private binnen = binnenIn(userId)) {}

  /** De map met dit pad; staat er een bestand met die naam, dan krijgt de map een volgnummer. */
  private map(delen: string[]): number | null {
    let ouder: number | null = null, sleutel = "";
    for (const deel of delen) {
      sleutel += `/${deel}`;
      let id = this.mappen.get(sleutel);
      if (id === undefined) {
        for (let i = 1; id === undefined; i++) {
          const naam = i === 1 ? deel : `${deel} (${i})`, er: FileRow | undefined = childByName(this.userId, ouder, naam);
          if (!er) { id = createFolder(this.userId, ouder, naam).id; if (ouder === null) this.binnen.zet("bestand", id); } else if (er.is_folder) id = er.id;
        }
        this.mappen.set(sleutel, id);
      }
      ouder = id;
    }
    return ouder;
  }

  async zet(plek: { map: string[]; rel: string }, inhoud: Readable, datum?: number) {
    const dicht = blocked(); if (dicht) { inhoud.destroy(); throw new Error(`IMPORT_WACHT ${dicht}`); }
    const delen = [...plek.map, ...plek.rel.split("/").map(netteNaam)], kaal = delen.pop()!, tmp = path.join(this.staging, "bestand");
    try {
      const { size, sha256, release } = await spoolUpload(inhoud, tmp, this.userId, { rij: "import-bestanden", voor: "oud" });
      try {
        const parent = this.map(delen), ext = path.extname(kaal), begin = kaal.slice(0, kaal.length - ext.length), sleutel = `${parent}/${kaal}`;
        // In Drive mogen twee bestanden in een map hetzelfde heten. Het tweede heet hier altijd "(2)", dus ook bij een volgende import.
        let i = (this.gehad.get(sleutel) ?? 0) + 1, naam = "", er: FileRow | undefined;
        for (; ; i++) { naam = i === 1 ? kaal : `${begin} (${i})${ext}`; er = childByName(this.userId, parent, naam); if (!er?.is_folder) break; }
        this.gehad.set(sleutel, i);
        const meta = { owner: this.userId, parent, name: naam, size, sha256, updated: datum };
        if (er && er.sha256 === sha256 && er.size === size) { this.stand.skipped++; return; }
        if (!er) { const r = addFile(tmp, meta); bestandErbij(r.file.id, this.userId); alOud(r.file.path, datum); this.stand.added++; return; }
        // Na het importeren is er hier zelf aan gewerkt als het later veranderde dan het binnenkwam.
        if (er.updated > er.created) { this.behouden++; this.stand.skipped++; return; }
        if (datum && datum < er.updated) { this.stand.skipped++; return; }
        const r = addFile(tmp, meta, true);
        db.prepare("UPDATE files SET created=? WHERE id=?").run(Math.max(Date.now(), r.file.updated), r.file.id);
        alOud(r.file.path, datum); this.stand.updated++;
      } finally { release(); }
    } finally { fs.rmSync(tmp, { force: true }); }
  }
}

const CONTACTFOTO = /^Takeout\/(?:Contacts|Contacten)\/.+\.(?:jpe?g|png)$/i;
export const isContactfoto = (name: string) => CONTACTFOTO.test(name);
/** Google zet de foto van een contact los naast de kaart, met de naam van het contact. false = we weten niet bij wie hij hoort. */
export async function zetContactfoto(name: string, beeld: Buffer, userId: number): Promise<boolean> {
  const naam = path.posix.basename(name).replace(/\.[^.]+$/, "").normalize("NFC").trim();
  const wie = db.prepare("SELECT id, vcard FROM contacts WHERE user_id=? AND name=? LIMIT 2").all(userId, naam) as { id: string; vcard: string }[];
  if (wie.length !== 1) return false;
  if (heeftFoto(wie[0].vcard)) return true;
  const klein = await sharp(beeld, { limitInputPixels: 50_000_000 }).rotate().resize(360, 360, { fit: "cover" }).jpeg({ quality: 80 }).toBuffer();
  db.prepare("UPDATE contacts SET vcard=?, revision=revision+1, updated=? WHERE id=?").run(metFoto(wie[0].vcard, klein.toString("base64")), Date.now(), wie[0].id);
  return true;
}
