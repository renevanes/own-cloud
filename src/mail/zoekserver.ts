import dns from "node:dns/promises";
import tls from "node:tls";
import { privateIp } from "../net.js";
import { AANBIEDERS } from "./aanbieders.js";

/**
 * Bij welke aanbieder staat een e-mailadres? Eerst het domein zelf, dan het MX-record (een eigen domein bij Google of
 * Microsoft), dan het SRV-record voor IMAP (RFC 6186), en anders de gebruikelijke namen. Een gevonden server telt alleen
 * als hij op poort 993 antwoordt met een geldig certificaat voor precies die naam: daar mag je wachtwoord heen.
 */
export type Vondst =
  | { provider: string; host?: string; ownDomain: boolean }
  /** Een aanbieder die geen andere programma's toelaat: daar kan het alleen met een bestand. */
  | { file: string; ownDomain: boolean };

const MX: [RegExp, string][] = [
  [/(^|\.)(google|googlemail)\.com$/, "gmail"], [/\.(protection\.outlook\.com|mx\.microsoft)$/, "microsoft"], [/(^|\.)icloud\.com$/, "icloud"],
  [/(^|\.)yahoodns\.net$/, "yahoo"], [/(^|\.)messagingengine\.com$/, "fastmail"],
];
const DICHT: [RegExp, string][] = [[/(^|\.)(protonmail\.ch|proton\.me|protonmail\.com|pm\.me)$/, "Proton"], [/(^|\.)(tutanota\.(de|com)|tuta\.(com|io)|tutamail\.com|keemail\.me)$/, "Tuta"]];

/** Voor de tests te vervangen. */
export const zoek = {
  mx: async (d: string) => (await dns.resolveMx(d)).sort((a, b) => a.priority - b.priority).map((m) => m.exchange),
  srv: async (d: string) => (await dns.resolveSrv(`_imaps._tcp.${d}`)).filter((s) => s.port === 993).sort((a, b) => a.priority - b.priority).map((s) => s.name),
  answers: async (host: string): Promise<boolean> => {
    const ip = (await dns.lookup(host, { all: true }).catch(() => [])).find((a) => !privateIp(a.address))?.address;
    if (!ip) return false;
    return new Promise((done) => {
      const s = tls.connect({ host: ip, port: 993, servername: host, rejectUnauthorized: true });
      const end = (ok: boolean) => { s.destroy(); done(ok); };
      s.setTimeout(4000, () => end(false)); s.on("error", () => end(false)); s.on("close", () => done(false));
      s.once("data", (d) => end(/^\* (OK|PREAUTH)/i.test(d.toString("latin1"))));
    });
  },
};

const later = <T>(p: Promise<T[]>): Promise<T[]> => Promise.race([p.catch(() => []), new Promise<T[]>((r) => setTimeout(() => r([]), 4000).unref())]);
const net = (h: string) => h.toLowerCase().replace(/\.$/, "");

export async function zoekAanbieder(address: string): Promise<Vondst> {
  const domain = address.split("@")[1].toLowerCase();
  const known = AANBIEDERS.find((a) => a.domains.includes(domain));
  if (known) return { provider: known.id, ownDomain: false };
  const closed = DICHT.find(([re]) => re.test(domain));
  if (closed) return { file: closed[1], ownDomain: false };
  const [mx, srv] = await Promise.all([later(zoek.mx(domain)), later(zoek.srv(domain))]).then((l) => l.map((x) => x.map(net)));
  for (const m of mx) {
    const p = MX.find(([re]) => re.test(m))?.[1], c = DICHT.find(([re]) => re.test(m))?.[1];
    if (p) return { provider: p, ownDomain: true };
    if (c) return { file: c, ownDomain: true };
  }
  const parent = mx[0]?.split(".").slice(1).join(".");
  const names = [...srv, `imap.${domain}`, `mail.${domain}`, ...(parent?.includes(".") ? [`imap.${parent}`, `mail.${parent}`] : []), ...mx.slice(0, 1)];
  const tries = [...new Set(names)].filter((h) => /^[a-z0-9.-]+$/.test(h)).slice(0, 7);
  const ok = await Promise.all(tries.map((h) => zoek.answers(h).catch(() => false)));
  return { provider: "anders", host: tries[ok.indexOf(true)], ownDomain: true };
}
