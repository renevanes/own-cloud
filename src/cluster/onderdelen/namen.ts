/**
 * Een eigen naam voor een onderdeel. Die staat alleen in je cloud (instelling onderdeel_namen): bij de aanbieder verandert niets, want daar herkent
 * je cloud zijn servers aan hun naam. Een server heet dan overal in de app zo (`place` in places.ts). Zonder eigen naam heet alles zoals het was.
 */
import { erfServer } from "../../opslag/vanzelf.js";
import { erfMaat } from "../servermaat.js";
import type { ClusterService } from "../service.js";

const SETTING = "onderdeel_namen", LEVEND = "status IN ('provisioning','syncing','ready')";
export const NAAM_MAX = 40;
type Kort = { id: string; soort: string; naam: string; hier: { wie: string } | null };

let rauw = "", kaart: Record<string, string> = {};
/** Sleutel: van een server zijn nummer in je cloud, van de rest zijn nummer in Alle onderdelen. */
export function namen(svc: Pick<ClusterService, "getSetting">): Record<string, string> {
  const nu = svc.getSetting(SETTING) || "{}";
  if (nu !== rauw) { try { kaart = JSON.parse(nu) as Record<string, string>; } catch { kaart = {}; } rauw = nu; }
  return kaart;
}
const sleutel = (r: Kort) => (r.soort === "server" && r.hier ? r.hier.wie : r.id);
export const eigenVan = (svc: Pick<ClusterService, "getSetting">, r: Kort): string | null => namen(svc)[sleutel(r)] ?? null;
export const naamVan = (svc: Pick<ClusterService, "getSetting">, r: Kort) => eigenVan(svc, r) ?? r.naam;

/** Leeg of dezelfde naam als vanzelf: dan heet het weer zoals het was. */
export function geefNaam(svc: ClusterService, r: Kort, naam: string) {
  const er = new Set([...svc.nodes(LEVEND).map((n) => n.id), ...(svc.db!.prepare("SELECT id FROM onderdelen").pluck().all() as string[])]);
  const over = Object.fromEntries(Object.entries(namen(svc)).filter(([k]) => k !== sleutel(r) && er.has(k)));
  svc.setSettingRaw(SETTING, JSON.stringify(naam && naam !== r.naam ? { ...over, [sleutel(r)]: naam } : over));
}
/** Een server wordt vervangen door een nieuwe: die krijgt de naam, en houdt alles op zijn schijf als de oude dat ook deed. */
export function neemNaamMee(svc: ClusterService, oud: string, nieuw: string | undefined) {
  erfServer(svc, oud, nieuw); erfMaat(svc, oud, nieuw);
  const { [oud]: naam, ...over } = namen(svc);
  if (naam && nieuw) svc.setSettingRaw(SETTING, JSON.stringify({ ...over, [nieuw]: naam }));
}
