/**
 * Een cloud die weg leek, op een andere plek verderging en dan toch terugkomt. De oude weet van niets: hij zou in dezelfde opslag schrijven, de adressen
 * terugzetten en de nieuwe servers opruimen, want die kent hij niet. Daarom ligt er in elke opslag een briefje met wanneer je cloud voor het laatst ergens
 * begon. Een leider die een later begin ziet dan het zijne gaat op slot: hij neemt niets meer aan, verandert geen adressen, ruimt niets op, en wist ook niets.
 *
 * Het eigen begin staat in de instellingen van de server zelf en komt met elke hartslag van de leider mee. Nooit in de database: die haalt een oude
 * server uit dezelfde opslag, en dan zou hij het begin van zijn opvolger overnemen.
 */
import fs from "node:fs";
import path from "node:path";
import { openJson, sealJson } from "./crypto.js";
import type { ClusterService } from "./service.js";
import type { ObjectStore } from "./stores.js";

export interface Opvolging { /** Wanneer; bij twee keer tegelijk altijd oplopend. */ nr: number; /** De server die toen begon. */ node: string }
export const BRIEFJE = "opvolging.enc";

/** Het laatste begin dat in de opslag staat. `zonder`: opslag die antwoordt, maar dat briefje nog niet heeft. */
export async function lees(stores: ObjectStore[], sleutel: Buffer, maxMs = 5000): Promise<{ laatste: Opvolging | null; zonder: ObjectStore[] }> {
  let klok: NodeJS.Timeout | undefined;
  const teLang = new Promise<undefined>((r) => { klok = setTimeout(() => r(undefined), maxMs); });
  const l = await Promise.all(stores.map(async (s) => ({ s, o: await Promise.race([teLang, s.getBuffer(BRIEFJE).then((b) => (b ? openJson<Opvolging>(sleutel, b, "opvolging") : null)).catch(() => undefined)]) })));
  clearTimeout(klok);
  const laatste = l.flatMap((x) => (x.o ? [x.o] : [])).sort((a, b) => b.nr - a.nr)[0] ?? null;
  return { laatste, zonder: l.filter((x) => x.o !== undefined && (x.o?.nr ?? 0) < (laatste?.nr ?? 0)).map((x) => x.s) };
}

/** In zoveel mogelijk opslag; een opslag die nu niet werkt krijgt hem later (`magLeiden`). */
export const schrijf = (stores: ObjectStore[], sleutel: Buffer, o: Opvolging) => Promise.all(stores.map((s) => s.put(BRIEFJE, sealJson(sleutel, o, "opvolging")).then(() => true, () => false))).then((l) => l.filter(Boolean).length);

/** Voor een cloud die nu ergens begint. */
export const nieuwBegin = async (stores: ObjectStore[], sleutel: Buffer) => Math.max(Date.now(), ((await lees(stores, sleutel)).laatste?.nr ?? 0) + 1);

/** De servers van een oefening staan los van je cloud. Behalve de proefcloud die van aanbieder wisselt (oefening/overstap.ts): die is er juist om dit te bewijzen. */
const slaOver = (svc: ClusterService) => !!svc.cfg.oefening && svc.cfg.oefening.rol !== "overstap";

/**
 * Mag deze leider (nog) leiden? Zo niet, dan gaat hij op slot. Geeft geen enkele opslag antwoord, dan weten we het niet en gaat hij door: een storing bij
 * je opslag mag je cloud niet stilzetten. Zodra er weer één antwoordt, telt wat daar staat.
 */
export async function magLeiden(svc: ClusterService, maxMs?: number): Promise<boolean> {
  const bestand = path.join(svc.dataDir, "opgevolgd.json"), sleutel = svc.keys.manifest;
  if (!sleutel || slaOver(svc)) return true;
  if (svc.raft.opgevolgd) return false;
  const eigen = svc.cfg.opvolging ?? 0, eerder = () => { try { return JSON.parse(fs.readFileSync(bestand, "utf8")) as Opvolging; } catch { return null; } };
  const { laatste, zonder } = await lees(svc.stores, sleutel, maxMs), l = laatste ?? eerder();
  if (l && l.nr > eigen) {
    fs.writeFileSync(bestand, JSON.stringify(l));
    svc.raft.opSlot();
    console.warn(`🔒 ${svc.self.id}: je cloud ging op ${new Date(l.nr).toISOString()} verder op een andere plek (${l.node}). Deze server neemt niets meer aan.`);
    return false;
  }
  if (laatste && zonder.length) await schrijf(zonder, sleutel, laatste);
  return true;
}

/** De eerste server van een cloud die hier begint. Begon er intussen nog een later, dan gaat die voor. */
export async function begin(svc: ClusterService): Promise<boolean> {
  const sleutel = svc.keys.manifest;
  if (!sleutel || slaOver(svc)) return true;
  fs.rmSync(path.join(svc.dataDir, "opgevolgd.json"), { force: true });
  svc.cfg.opvolging ??= await nieuwBegin(svc.stores, sleutel);
  if (!(await magLeiden(svc))) return false;
  await schrijf(svc.stores, sleutel, { nr: svc.cfg.opvolging, node: svc.self.id });
  return true;
}
