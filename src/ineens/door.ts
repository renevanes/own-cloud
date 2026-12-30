/** Waardoor iets gebeurt: door een vaste ronde van de cloud zelf, of door een programma met een eigen sleutel (een computer, een gekoppelde map). Zonder iets deed iemand het zelf in de app. */
import { AsyncLocalStorage } from "node:async_hooks";

export interface Programma { soort: "computer" | "wachtwoord"; id: string; naam: string; /** Van wie de sleutel is. */ user: number }
const als = new AsyncLocalStorage<Programma | "vanzelf">();
/** Werk dat de cloud zelf doet, zoals de prullenbak legen: daar hoeft niemand van te weten. */
export const vanzelf = <T>(doe: () => T): T => als.run("vanzelf", doe);
export const alsProgramma = <T>(p: Programma, doe: () => T): T => als.run(p, doe);
export const isVanzelf = () => als.getStore() === "vanzelf";
export const programma = (): Programma | null => { const s = als.getStore(); return s && s !== "vanzelf" ? s : null; };
