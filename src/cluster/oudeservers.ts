/**
 * Viel je cloud uit en ging hij ergens anders verder, dan staan de oude servers er misschien nog. Ze doen niets meer (opvolging.ts), maar er kan iets op
 * staan dat niet meer in de back-up kwam. Je cloud gooit ze daarom niet vanzelf weg, zoals hij met vergeten servers wel doet: dat beslist de eigenaar.
 */
import { getAdapter } from "./adapters.js";
import type { ClusterService } from "./service.js";

const NAAM = "oude_servers";
export interface OudeServer { id: string; provider: string; region: string | null; country: string | null; serverId: string; sinds: number; /** Wanneer de aanbieder hem voor het laatst noemde. */ gezien?: number; /** Je cloud zette hem uit. */ uit?: boolean }

export function oudeServers(svc: ClusterService): OudeServer[] {
  try { return JSON.parse(svc.getSetting(NAAM) ?? "[]") as OudeServer[]; } catch { return []; }
}
const zet = (svc: ClusterService, l: OudeServer[]) => svc.setSettingRaw(NAAM, JSON.stringify(l));

/** Bij het begin op de nieuwe plek, vlak voordat de oude servers uit de lijst gaan. Sliep de cloud, dan waren ze al weg. */
export function onthoudOude(svc: ClusterService, nu = Date.now()) {
  if (svc.getSetting("cluster_mode") === "sleeping") return;
  const al = oudeServers(svc), mijn = svc.cfg.selfInfo?.serverId;
  const erbij = svc.nodes("status != 'removed'").filter((n) => n.id !== svc.self.id && n.server_id && n.server_id !== mijn && n.provider !== "manual" && !al.some((x) => x.id === n.id));
  if (erbij.length) zet(svc, [...al, ...erbij.map((n) => ({ id: n.id, provider: n.provider, region: n.region, country: n.country, serverId: n.server_id!, sinds: nu }))]);
}
export const bewaardeServers = (svc: ClusterService) => new Set(oudeServers(svc).map((x) => x.id));

const klein = (x: unknown) => String(x).toLowerCase();
/** Is dit onderdeel uit het account zo'n oude server? Sommige aanbieders zetten de plek voor het nummer. */
export const oudeVan = (svc: ClusterService, r: { soort: string; aanbieder: string; nummer: string }) =>
  (r.soort === "server" ? oudeServers(svc).find((x) => x.provider === r.aanbieder && klein(x.serverId).split("/").pop() === klein(r.nummer).split("/").pop()) : undefined);

/**
 * Kijken of ze er nog zijn. Is er een, dan gaat hij uit: hij neemt al niets meer aan, en zo kan ook een heel oude versie niet meer meedoen. Aanzetten
 * kan altijd weer bij de aanbieder. Is hij weg, dan hoeft de eigenaar er niets meer van te horen.
 */
export async function oudeRonde(svc: ClusterService, nu = Date.now()) {
  const l = oudeServers(svc);
  if (!l.length) return;
  const weg = new Set<string>(), er = new Map<string, Partial<OudeServer>>();
  for (const naam of new Set(l.map((x) => x.provider))) {
    if (!svc.cfg.providers[naam]) continue;
    try {
      const p = svc.provider(naam), staat = new Set((await p.list(svc.cfg.cluster)).map((s) => s.nodeId));
      for (const x of l.filter((y) => y.provider === naam)) {
        if (!staat.has(x.id)) { weg.add(x.id); continue; }
        const uit = x.uit ?? (p.power ? await p.power(x.serverId, false).then(() => true, () => undefined) : undefined);
        er.set(x.id, { gezien: nu, ...(uit ? { uit } : {}) });
      }
    } catch { /* de aanbieder antwoordt nog niet: later opnieuw */ }
  }
  if (!weg.size && !er.size) return;
  const na = oudeServers(svc).filter((x) => !weg.has(x.id)).map((x) => ({ ...x, ...er.get(x.id) }));
  if (JSON.stringify(na.map(({ gezien, ...x }) => [x, !!gezien])) !== JSON.stringify(oudeServers(svc).map(({ gezien, ...x }) => [x, !!gezien]))) zet(svc, na);
}
/** De eigenaar haalt hem weg (onderdelen/opruimen.ts). */
export async function haalWeg(svc: ClusterService, x: OudeServer) {
  await svc.provider(x.provider).destroy(x.serverId);
  zet(svc, oudeServers(svc).filter((y) => y.id !== x.id));
}
/** Bij welke aanbieders er nu nog een staat, voor Gezondheid. */
export const oudeStaanBij = (svc: ClusterService) => [...new Set(oudeServers(svc).filter((x) => x.gezien).map((x) => getAdapter(x.provider)?.name ?? x.provider))];
