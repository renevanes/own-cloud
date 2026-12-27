/** Wat de app (JsKern.java) voor deze code doet. Alles gaat als tekst; bytes als base64. */
import { Buffer } from "buffer";

interface Brug {
  /** Meteen antwoord: rekenen met sleutels, met wat Android daar zelf voor heeft. */
  reken(wat: string, json: string): string;
  /** Een verzoek naar buiten; het antwoord komt bij `antwoord` met hetzelfde nummer. */
  http(nr: number, json: string): void;
  /** Een mailserver proberen, met of zonder bericht; het antwoord komt net zo. */
  mail(nr: number, json: string): void;
  /** In de kluis zetten wat vraag `nr` veranderde; leeg als het gelukt is, anders wat er mis is. Kan ook nog na `klaar`. */
  bewaar(nr: number, json: string): string;
  klaar(nr: number, json: string): void;
}
declare const EigenKern: Brug;

export const b64 = (b: Uint8Array | string) => Buffer.from(b as Uint8Array).toString("base64");

export function reken(wat: string, args: Record<string, unknown>): Buffer {
  const r = JSON.parse(EigenKern.reken(wat, JSON.stringify(args))) as { uit?: string; fout?: string };
  if (r.uit === undefined) throw new Error(r.fout ?? "Rekenen mislukte");
  return Buffer.from(r.uit, "base64");
}

interface Http { ok?: boolean; status?: number; headers?: Record<string, string>; body?: string; fout?: string }
const wacht = new Map<number, (h: Http) => void>();
let nr = 0;

const stuur = (wat: "http" | "mail", v: Record<string, unknown>) => new Promise<Http>((klaar) => { const n = ++nr; wacht.set(n, klaar); EigenKern[wat](n, JSON.stringify(v)); });
export const http = (v: Record<string, unknown>) => stuur("http", v);
export async function mail(v: Record<string, unknown>) { const r = await stuur("mail", v); if (!r.ok) throw new Error(r.fout ?? "Geen verbinding"); }
export function antwoord(n: number, h: Http) { const k = wacht.get(n); wacht.delete(n); k?.(h); }
export const klaar = (n: number, r: unknown) => EigenKern.klaar(n, JSON.stringify(r));
export const bewaar = (n: number, b: unknown) => { const fout = EigenKern.bewaar(n, JSON.stringify(b)); if (fout) throw new Error(fout); };
