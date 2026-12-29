/**
 * Wat je cloud, de AI of iemand met één knop deed. Zo is altijd te zien wat een mens besliste en wat vanzelf ging. Wat iemand zelf vastlegt staat al bij het
 * onderwerp en in de lijst; hier staat alleen wat voor iemand gedaan is.
 */
import crypto from "node:crypto";
import { logboekDagen } from "../bewaren.js";
import { db } from "../db.js";
import { getUser } from "../users.js";
import { DAG } from "./basis.js";

export type Wie = "cloud" | "ai" | "jij";
export const WIE: Record<Wie, string> = { cloud: "Je cloud", ai: "AI", jij: "Jij" };
export interface Gedaan { at: number; wie: Wie; naam: string; wat: string; detail: string }
/** `door`: wie er ja op zei. Zonder ging het vanzelf. */
export const schrijfOp = (wie: Wie, wat: string, detail = "", door?: number, nu = Date.now()) =>
  void db.prepare("INSERT INTO compliance_gedaan (id, at, wie, naam, wat, detail) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), nu, wie, door === undefined ? "" : getUser(door)?.name ?? "", wat, detail.slice(0, 600));
export const gedaan = (aantal = 100) => db.prepare("SELECT at, wie, naam, wat, detail FROM compliance_gedaan ORDER BY at DESC, id LIMIT ?").all(aantal) as Gedaan[];
/** Net zo lang als het logboek van de cloud, maar minstens drie jaar: zo lang geldt een certificaat. */
export const houdTot = (nu: number) => nu - Math.max(logboekDagen(), 3 * 365) * DAG;
export const ruimGedaanOp = (nu: number) => void db.prepare("DELETE FROM compliance_gedaan WHERE at < ?").run(houdTot(nu));
