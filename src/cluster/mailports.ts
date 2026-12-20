/**
 * Staan de poorten voor mailprogramma's (993 IMAP, 465 versturen) open op elke dataserver?
 *
 * Servers die vóór versie 1.30 zijn gemaakt, hebben in hun firewall (ufw, via cloud-init) alleen 22, 25, 80, 443 en de
 * clusterpoort open. Die regels kan de app zelf niet wijzigen (hij draait in een container zonder rechten op de
 * firewall), en het updatescript op zo'n server is ook nog het oude. Een nieuwe server heeft ze wel open; daarom zoekt
 * de leider uit welke servers het betreft en toont het beheer bij die servers "Vernieuwen" (een move-job naar dezelfde
 * plek, zoals een update dat ook doet bij een server zonder updater).
 *
 * De leider probeert elke 6 uur een TCP-verbinding met poort 993 van de andere dataservers (via het openbare IPv4-adres,
 * dus door de firewall heen). Verbinding of "geweigerd" (er luistert even niets, bijv. nog geen certificaat) = de
 * firewall laat hem door; geen antwoord binnen de tijd = dicht. Zichzelf kan de leider niet zo controleren (verkeer naar
 * het eigen adres gaat niet door de firewall); dat gebeurt na een wissel van leider.
 */
import net from "node:net";
import type { ClusterService } from "./service.js";

export type PortState = "open" | "dicht" | "onbekend";
/** "twijfel": één keer geen antwoord; bij de volgende ronde weer geen antwoord = "dicht". */
export interface MailPortInfo { state: PortState | "twijfel"; at: number }

export const MAIL_PORT = 993;

/** Eén poging: open (verbonden of geweigerd), dicht (geen antwoord binnen `ms`) of onbekend (andere fout). */
export function probePort(host: string, port: number, ms = 4000): Promise<PortState> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (st: PortState) => { s.destroy(); resolve(st); };
    s.setTimeout(ms, () => done("dicht"));
    s.once("connect", () => done("open"));
    s.once("error", (e: NodeJS.ErrnoException) => done(e.code === "ECONNREFUSED" ? "open" : e.code === "ETIMEDOUT" ? "dicht" : "onbekend"));
  });
}

/** Alleen openbare IPv4-adressen: lokale tests en interne adressen gaan niet door de firewall van de aanbieder. */
export function isPublicIpv4(ip: string | null | undefined): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip ?? "");
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 169 && b === 254) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  return true;
}

export const mailPorts = (svc: ClusterService): Record<string, MailPortInfo> => {
  try { return JSON.parse(svc.getSetting("mail_ports") || "{}"); } catch { return {}; }
};

/** Leider: de andere dataservers proberen. Schrijft alleen bij een verandering (rustig voor de replicatie). */
export async function pollMailPorts(svc: ClusterService, probe: (host: string, port: number) => Promise<PortState> = probePort) {
  const cur = mailPorts(svc);
  const next: Record<string, MailPortInfo> = {};
  const nodes = svc.nodes("kind = 'data' AND status = 'ready'");
  for (const n of nodes) {
    const keep = cur[n.id];
    if (n.id === svc.self.id || !isPublicIpv4(n.ipv4)) { if (keep) next[n.id] = keep; continue; }
    const st = await probe(n.ipv4!, MAIL_PORT);
    // Eén keer geen antwoord kan toeval zijn: pas bij de tweede keer op rij "dicht".
    const state: MailPortInfo["state"] = st === "dicht" && keep?.state !== "dicht" && keep?.state !== "twijfel" ? "twijfel" : st;
    next[n.id] = { state, at: keep?.state === state ? keep.at : Date.now() };
  }
  const same = JSON.stringify(Object.entries(cur).map(([k, v]) => [k, v.state]).sort()) === JSON.stringify(Object.entries(next).map(([k, v]) => [k, v.state]).sort());
  if (!same) svc.db!.prepare("INSERT INTO settings (key, value) VALUES ('mail_ports', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return next;
}
