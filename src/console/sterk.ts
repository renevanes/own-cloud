/**
 * Sterke sleutels: waarmee je bij een aanbieder alles mag, zoals opslag maken en nieuwe sleutels uitgeven. Je cloud heeft genoeg aan een beperkte sleutel,
 * en krijgt deze nooit. Ze staan alleen in je kluis en in de kopie die met de sleutel van je herstelblad op slot zit (herstelsleutel.ts). Daarom bewaren
 * we ze pas als er zo'n eigen sleutel is: de hoofdsleutel van je cloud kennen je servers ook.
 */
import { adapters, getAdapter } from "../cluster/adapters.js";
import type { ProviderAdapter } from "../cluster/adapters/types.js";
import { maakPlekken } from "../cluster/opslagmaken.js";
import type { AdminConfig } from "./vault.js";

export interface Sterk { velden: Record<string, string>; at: number }

const kunnen = () => adapters().filter((a) => !a.testOnly && a.storage?.maken && maakPlekken(a).length);
/** Bij welke aanbieders Beheer zelf iets kan maken, en waar je sleutel al staat. Zonder de sleutels zelf. */
export function lijst(c: AdminConfig) {
  const er = c.console.sterk ?? {};
  return {
    kan: !!c.console.herstel,
    aanbod: kunnen().map((a) => {
      const s = a.storage!, m = s.maken!, al = new Set(c.stores.map((s) => s.name));
      return {
        id: a.id, naam: a.name, velden: m.velden, traag: !!m.traag, bewaard: er[a.id]?.at ?? null,
        /** De sleutel voor je servers kan dit hier ook: dan hoef je niets in te vullen. */
        servers: !!m.metServers && !!c.providers[a.id],
        /** Euro per maand voor zoveel GB, zoals op de prijslijst. */
        prijs: s.priceStep ? { gb: s.priceStep.gb, euro: s.priceStep.price } : s.pricePerGbMonth ? { gb: 100, euro: s.pricePerGbMonth * 100 } : null, btw: s.priceInfo?.vat === "excl",
        plekken: maakPlekken(a).map((r) => ({ id: r.id, naam: r.label, er: { backup: al.has(`${a.id}-${r.id}-backup`), werk: al.has(`${a.id}-${r.id}`) } })),
      };
    }),
  };
}
/** Wat er is ingevuld, nagekeken. Vult niemand iets in, dan de sleutel uit de kluis, of die voor je servers als dat hier ook kan. */
export function kiesVelden(c: AdminConfig, a: ProviderAdapter, invoer: Record<string, unknown> | undefined): { velden: Record<string, string>; nieuw: boolean } {
  const m = a.storage!.maken!, uit: Record<string, string> = {};
  for (const v of m.velden) {
    const x = String(invoer?.[v.key] ?? "").trim();
    if (x.length > 20_000) throw new Error(`${v.label} is te lang`);
    if (x) uit[v.key] = x;
  }
  if (!Object.keys(uit).length) {
    const er = c.console.sterk?.[a.id]?.velden ?? (m.metServers ? c.providers[a.id] : undefined);
    if (er) return { velden: { ...er }, nieuw: false };
  }
  const leeg = m.velden.find((v) => !v.optional && !uit[v.key]);
  if (leeg) throw new Error(`Vul nog in: ${leeg.label}`);
  return { velden: uit, nieuw: true };
}
export function bewaar(c: AdminConfig, id: string, velden: Record<string, string>, nu = Date.now()) {
  if (!c.console.herstel) throw new Error("Maak eerst een nieuw herstelblad. Alleen daarmee gaan je sterke sleutels open.");
  c.console.sterk = { ...c.console.sterk, [id]: { velden, at: nu } };
}
export function wis(c: AdminConfig, id: string) {
  if (!c.console.sterk?.[id]) throw new Error("Die sleutel is er niet meer");
  const { [id]: _weg, ...rest } = c.console.sterk;
  c.console.sterk = rest;
}
/** Een aanbieder waar dit kan, of een fout. */
export function kies(id: string): ProviderAdapter {
  const a = getAdapter(id);
  if (!a || !kunnen().includes(a)) throw new Error("Kies een aanbieder");
  return a;
}
/** Wat een aanbieder terugzegt mag de sleutel niet meenemen. */
export const zonderSleutel = (velden: Record<string, string>, tekst: string) => Object.values(velden).filter((v) => v.length > 5).reduce((t, v) => t.replaceAll(v, "…"), tekst);
