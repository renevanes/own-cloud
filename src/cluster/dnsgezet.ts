/**
 * Wat deze server al bij de DNS-aanbieders heeft gezet. De hoofdcloud kijkt elke tien minuten of de DNS nog klopt; zo sturen we alleen wat
 * anders is. Aanbieders staan een beperkt aantal vragen toe (deSEC: 300 per dag per domein), en alle klanten van een Dienst delen die.
 * Eén keer per dag gaat alles opnieuw, voor als iemand het bij de aanbieder zelf veranderde.
 */
import type { DnsProvider, DnsRecordType, DnsRegel } from "./adapters/types.js";

const DAG = 86400_000, UUR = 3600_000;
const sleutel = (r: Pick<DnsRegel, "sub" | "type">) => `${r.type} ${r.sub}`, inhoud = (r: DnsRegel) => JSON.stringify([r.ttl, [...r.values].sort()]);

export class DnsGezet {
  private bij = new Map<string, Map<string, { inhoud: string; at: number }>>();
  private sinds: number | null = null;
  private laatstAlles = 0;
  /** Zo vaak achter elkaar ging het mis. */
  mis = 0;

  /** Was een andere server intussen hoofdcloud, dan kan die er iets anders hebben gezet. */
  leiderSinds(t: number | null) { if (t !== this.sinds) { this.bij.clear(); this.sinds = t; } }
  /** Klopt de DNS van buiten gezien niet, dan zetten we vanzelf alles opnieuw, maar niet elk kwartier: vaak moet er eerst elders iets gebeuren. */
  magAllesWeer(nu = Date.now()) { return nu - this.laatstAlles >= 6 * UUR; }
  /** Wanneer het na een fout weer mag: na een minuut, en steeds later. */
  wacht(e?: unknown) { return Math.max(60_000 * 2 ** Math.min(Math.max(this.mis - 1, 0), 5), Math.min((e as { wachtMs?: number } | undefined)?.wachtMs ?? 0, 6 * UUR)); }

  /** Dezelfde aanbieder, die alleen doorstuurt wat anders is. `wie` hoort bij deze koppeling; `alles`: ook wat er al zo staat. */
  bijAanbieder(d: DnsProvider, wie: string, alles = false, nu = Date.now()): DnsProvider & Required<Pick<DnsProvider, "setAll">> {
    const staat = this.bij.get(wie) ?? new Map<string, { inhoud: string; at: number }>();
    this.bij.set(wie, staat);
    if (alles) this.laatstAlles = nu;
    const setAll = async (regels: DnsRegel[]) => {
      const nieuw = regels.filter((r) => { const s = staat.get(sleutel(r)); return alles || !s || s.inhoud !== inhoud(r) || nu - s.at >= DAG; });
      if (!nieuw.length) return;
      const zet = async (r: DnsRegel[], doe: () => Promise<void>) => {
        // Komt er geen antwoord, dan weten we niet of het gelukt is: dus eerst vergeten.
        for (const x of r) staat.delete(sleutel(x));
        await doe();
        for (const x of r) staat.set(sleutel(x), { inhoud: inhoud(x), at: nu });
      };
      if (d.setAll && nieuw.length > 1) {
        // Weigert de aanbieder de lijst om één regel, dan houdt die de andere niet tegen.
        try { return await zet(nieuw, () => d.setAll!(nieuw, alles)); } catch (e) { if ((e as { status?: number }).status !== 400) throw e; }
      }
      let fout: unknown = null;
      for (const r of nieuw) {
        try { await zet([r], () => (d.setAll ? d.setAll([r], alles) : d.setRecords(r.sub, r.type, r.values, r.ttl))); }
        catch (e) { fout ??= e; if ((e as { status?: number }).status !== 400) throw e; }
      }
      if (fout) throw fout;
    };
    return { name: d.name, setAll, setRecords: (sub: string, type: DnsRecordType, values: string[], ttl: number) => setAll([{ sub, type, values, ttl }]) };
  }
}
