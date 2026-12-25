/** Hoe het nu staat met de noodhulp. Los van de rest, want ook de rollen (src/rollen) kijken hiernaar. */
import { db } from "../db.js";

export interface Noodhulp { user_id: number; gekozen: number; gevraagd: number | null; reden: string; vanaf: number | null; tot: number | null; akkoord: number; gemeld: number; gestopt: number | null }
export type Stand = "rust" | "wacht" | "open";

export const noodhulp = () => db.prepare("SELECT * FROM noodhulp ORDER BY gekozen DESC LIMIT 1").get() as Noodhulp | undefined;
export const stand = (n: Noodhulp, nu = Date.now()): Stand => (n.vanaf === null || n.tot === null || nu >= n.tot ? "rust" : nu < n.vanaf ? "wacht" : "open");
/** Mag deze persoon nu helpen bij het beheer? */
export const helptNu = (userId: number, nu = Date.now()) => { const n = noodhulp(); return n?.user_id === userId && stand(n, nu) === "open"; };
