/** Kijkt van buitenaf of een mailprogramma zijn instellingen kan vinden, zoals het programma dat zelf doet. */
import { grens } from "../grens.js";
import { maakAgent, request } from "../verkeer.js";
import { PROGRAMMAS, vergeet, wijstHier, type Programma } from "./namen.js";

export type Vindt = "ja" | "nee" | "bezig";
const PAD: Record<Programma, string> = { thunderbird: "/mail/config-v1.1.xml", outlook: "/autodiscover/autodiscover.xml" };

/** Te vervangen in tests. Geeft null als de server er niet is; de eerste keer duurt het langer, want dan wordt het certificaat gehaald. */
export const kijker = {
  haal: async (naam: string, ip: string, pad: string): Promise<{ status: number; tekst: string } | null> => {
    const agent = maakAgent({ connect: { timeout: 40_000, lookup: (_h, o, cb) => ((o as { all?: boolean }).all ? (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4)) } });
    try {
      const r = await request(`https://${naam}${pad}`, { dispatcher: agent, signal: grens(45_000) });
      return { status: r.statusCode, tekst: (await r.body.text()).slice(0, 5000) };
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) return null;
      return { status: 0, tekst: "" };
    } finally { void agent.close().catch(() => {}); }
  },
};

async function zoek(programma: Programma, domein: string): Promise<boolean> {
  const naam = `${PROGRAMMAS[programma]}.${domein}`;
  // Elke server heeft zijn eigen certificaat; een programma kan bij elk ervan uitkomen. Een server die even weg is telt niet mee.
  const antwoorden = (await Promise.all((await wijstHier(naam)).map((ip) => kijker.haal(naam, ip, PAD[programma])))).filter((a) => a !== null);
  return antwoorden.length > 0 && antwoorden.every((a) => a.status === 200 && a.tekst.includes(programma === "outlook" ? "<Autodiscover" : "<clientConfig"));
}

const JA_MS = 3600_000, NEE_MS = 30_000;
type Stand = { vindt: Vindt; tot: number };
const stand = new Map<string, Stand>();
/** Geeft meteen antwoord; is het nog niet bekend, dan "bezig" en kijkt hij op de achtergrond. */
export function vindt(programma: Programma, domein: string, nu = Date.now()): Vindt {
  const sleutel = `${programma}.${domein}`, oud = stand.get(sleutel);
  if (oud && (oud.vindt === "bezig" || nu < oud.tot)) return oud.vindt;
  if (stand.size > 200) stand.clear();
  const deze: Stand = { vindt: "bezig", tot: 0 };
  stand.set(sleutel, deze);
  // `deze` is niet meer de laatste als er intussen iets veranderde: dan telt deze uitkomst niet.
  void zoek(programma, domein).catch(() => false).then((ja) => Object.assign(deze, { vindt: ja ? "ja" : "nee", tot: Date.now() + (ja ? JA_MS : NEE_MS) }));
  return "bezig";
}
/** Na een wijziging opnieuw kijken. */
export function opnieuw() { vergeet(); stand.clear(); }
