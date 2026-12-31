/**
 * Wat Kosten kan noemen onder "Kan het goedkoper?". Alleen kijken en doorverwijzen: dit bestand voert niets uit.
 * Bedragen zonder btw, per maand, behalve een dure dag: dat is wat die dag extra kostte.
 */
import { getAdapter } from "./adapters.js";
import { r2, verkeerKost } from "./costs.js";
import { dubbelDagen } from "./dubbel.js";
import { dagenBewaard } from "./kostendag.js";
import { adviesVoorKosten, voorkeur } from "./profiel.js";
import { besteld, STANDAARD } from "./schijfmaat.js";
import { schijfNodig } from "./schijfnodig.js";
import type { ClusterService } from "./service.js";
import { maat, nodeInfos } from "./updates.js";

export interface GoedkoperFeit {
  id: string; naam: string; uitleg: string; scheelt: number | null;
  /** Eenmalig, zonder btw. */ eenmalig?: number | null;
  /** Twee besparingen in dezelfde groep sluiten elkaar uit: alleen de beste telt. */
  groep?: "servers" | "opslag";
  /** false: staat apart en telt niet mee, bijvoorbeeld met een back-up minder. */
  telt: boolean;
  naar: string;
  /** Een dure dag is geen besparing per maand. */
  dag?: true;
}

const CACHE = 10 * 60_000;
let cache: { at: number; feiten: GoedkoperFeit[] } | null = null;

function schijfVan(svc: ClusterService, id: string) {
  return id === svc.self?.id ? maat().schijf : nodeInfos(svc)[id]?.maat?.schijf;
}

/** Dagen die duidelijk meer kostten dan een gewone dag. */
function dureDag(svc: ClusterService): GoedkoperFeit | null {
  if (!svc.db || dagenBewaard(svc.db) < 3) return null;
  const rijen = svc.db.prepare("SELECT dag, SUM(bedrag) AS bedrag FROM cost_dagen WHERE bedrag IS NOT NULL GROUP BY dag ORDER BY dag DESC LIMIT 35").all() as { dag: string; bedrag: number }[];
  if (rijen.length < 3) return null;
  const gesorteerd = rijen.map((r) => r.bedrag).sort((a, b) => a - b), midden = gesorteerd[Math.floor(gesorteerd.length / 2)];
  const duur = rijen.filter((r) => r.bedrag > midden * 1.5 && r.bedrag - midden >= 0.05).sort((a, b) => b.bedrag - a.bedrag)[0];
  if (!duur) return null;
  const extra = r2(duur.bedrag - midden);
  return { id: "dag", naam: "Een dure dag", uitleg: `Op ${duur.dag} kwam er meer bij dan op een gewone dag, bijvoorbeeld een oefening of een update.`, scheelt: extra, telt: false, naar: "#instellingen/kosten", dag: true };
}

export async function goedkoperFeiten(svc: ClusterService, stand: { delen?: { los?: { aantal: number; onbekend: number } | null; oud?: { bytes: number; bedrag: number; onbekend: boolean }; verkeer?: { soort: string; aanbieder: string; uit: number; hele: number; prijs?: { gb: number | null; vrij?: number; per?: string } }[] }; providers?: { los?: number | null }[] } | null): Promise<GoedkoperFeit[]> {
  if (cache && Date.now() - cache.at < CACHE) return cache.feiten;
  const uit: GoedkoperFeit[] = [];
  const los = stand?.delen?.los, losBedrag = (stand?.providers ?? []).reduce((a, p) => a + (p.los ?? 0), 0);
  if (los?.aantal) uit.push({ id: "los", naam: "Schijven, kopieën en adressen die niets meer doen", uitleg: los.aantal === 1 ? "Er is er 1 achtergebleven. Weghalen kan bij Alle onderdelen." : `Er zijn er ${los.aantal} achtergebleven. Weghalen kan bij Alle onderdelen.`, scheelt: los.onbekend === los.aantal ? null : r2(losBedrag), telt: true, naar: "#instellingen/onderdelen/kwijt" });

  const oud = svc.verdeling?.opslag ?? [];
  const goedkoop = oud.reduce((a, x) => a + (x.kosten === null || x.zonder === null ? 0 : x.zonder - x.kosten), 0);
  if (goedkoop >= 0.05) uit.push({ id: "goedkoop", naam: "Oude bestanden in de goedkope soort", uitleg: "Wat je lang niet opent, kan goedkoper staan. Openen kan gewoon.", scheelt: r2(goedkoop), groep: "opslag", telt: true, naar: "#instellingen/opslagsoorten" });

  try {
    const advies = await adviesVoorKosten(svc);
    if (advies) uit.push({ id: "profiel", naam: "Andere of kleinere servers", uitleg: advies.minderVeilig ? "Het advies bij Profiel is goedkoper, maar je houdt minder back-ups. Daarom telt het niet mee." : "Het advies bij Profiel. Kosten voert niets uit: je kiest het daar.", scheelt: advies.scheelt, eenmalig: advies.eenmalig, groep: "servers", telt: !advies.minderVeilig, naar: "#instellingen/profiel" });
  } catch { /* het advies is nu niet te maken */ }

  const versies = stand?.delen?.oud;
  if (versies && versies.bedrag >= 0.05) uit.push({ id: "oud", naam: "Oude versies korter bewaren", uitleg: versies.onbekend ? "Wat ze kosten is niet overal te zien. Weg is weg: daarna kun je ze niet meer terughalen." : "Wat ze nu kosten. Weg is weg: daarna kun je ze niet meer terughalen.", scheelt: versies.onbekend && !versies.bedrag ? null : r2(versies.bedrag), telt: false, naar: "#instellingen/afspraken" });

  if (svc.db) {
    const nodig = schijfNodig(svc)(voorkeur(svc)).nu || STANDAARD;
    let schijfScheelt = 0, schijfEenmalig = 0, teGroot = 0;
    for (const n of svc.nodes("kind = 'data' AND status IN ('syncing','ready')")) {
      const prijsGb = getAdapter(n.provider)?.servers?.schijf?.prijsGb, gemeten = schijfVan(svc, n.id);
      if (!prijsGb || gemeten == null) continue;
      const heeft = besteld(gemeten), wil = Math.max(STANDAARD, nodig);
      if (heeft < wil + 50) continue;
      teGroot++; schijfScheelt += (heeft - wil) * prijsGb;
      const maand = svc.serverKost(n); if (maand) schijfEenmalig += (maand / 30) * dubbelDagen(nodig);
    }
    if (teGroot && schijfScheelt >= 0.05) uit.push({ id: "schijf", naam: "Een veel te grote schijf", uitleg: "Een kleinere schijf vraagt een nieuwe server.", scheelt: r2(schijfScheelt), eenmalig: r2(schijfEenmalig), groep: "servers", telt: true, naar: "#instellingen/onderdelen" });
  }

  const blok = new Map<string, { bytes: number; step: { gb: number; price: number } }>();
  for (const s of svc.opslagMaten) {
    if (!s.step || s.bytes === null) continue;
    const id = s.provider ?? s.name, oudBlok = blok.get(id);
    blok.set(id, { bytes: (oudBlok?.bytes ?? 0) + s.bytes + (s.oud?.bytes ?? 0), step: s.step });
  }
  let blokScheelt = 0;
  for (const b of blok.values()) {
    const betaald = Math.max(1, Math.ceil(b.bytes / (b.step.gb * 1e9))) * b.step.gb;
    if (b.bytes < betaald * 1e9 * 0.2) blokScheelt += (betaald - b.bytes / 1e9) * (b.step.price / b.step.gb);
  }
  if (blokScheelt >= 0.05) uit.push({ id: "blok", naam: "Een vast blok dat bijna leeg is", uitleg: "Je betaalt het hele blok, ook als er weinig in staat. Een andere opslag kan per GB rekenen.", scheelt: r2(blokScheelt), groep: "opslag", telt: true, naar: "#instellingen/clouds" });

  const verkeer = (stand?.delen?.verkeer ?? []).filter((v) => v.soort === "opslag" && v.prijs?.gb);
  let verkeerScheelt = 0;
  for (const v of verkeer) {
    const kost = verkeerKost([{ gb: (v.hele || v.uit) / 1e9 }], v.prijs);
    if (kost) verkeerScheelt += kost;
  }
  if (verkeerScheelt >= 0.05) uit.push({ id: "verkeer", naam: "Servers en opslag dichter bij elkaar", uitleg: "Verkeer naar opslag op een andere plek kost geld. Op dezelfde plek is dat bij sommige aanbieders gratis.", scheelt: r2(verkeerScheelt), telt: true, naar: "#instellingen/profiel" });

  const dag = dureDag(svc); if (dag) uit.push(dag);
  cache = { at: Date.now(), feiten: uit };
  return uit;
}
