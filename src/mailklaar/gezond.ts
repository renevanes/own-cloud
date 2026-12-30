/** Klopt het beleid voor mail over een veilige verbinding nog? Voor de gezondheidscontrole (health.ts), die elk kwartier kijkt. */
import type { Resolver } from "node:dns/promises";
import type { Check } from "../health.js";
import { beleidId, modus, stsRegels } from "./beleid.js";
import { samenvatting } from "./verslagen.js";

/** `binnen`: komt de mail van dit domein hier binnen? */
export async function stsCheck(domein: string, dns: Pick<Resolver, "resolveTxt">, binnen: boolean, fix?: Check["fix"]): Promise<Check | null> {
  const m = modus(domein);
  if (!m || m === "none") return null;
  const basis = { id: "mail.sts", group: "Mail" as const, title: "Mail naar jou over een veilige verbinding" };
  if (!binnen) return { ...basis, status: "skip", detail: "Ligt klaar. Dit werkt zodra je mail hier binnenkomt." };
  const er = (await dns.resolveTxt(`_mta-sts.${domein}`).catch(() => [] as string[][])).map((p) => p.join("")).filter((v) => v.startsWith("v=STSv1"));
  const manual = fix ? undefined : stsRegels(domein).map((r) => ({ name: r.naam, type: r.type, value: r.waarde }));
  if (!er.length) return { ...basis, status: "warn", detail: "De regel hiervoor staat nog niet in je DNS", fix, manual };
  if (er.length > 1 || !er[0].includes(`id=${beleidId(domein)}`)) return { ...basis, status: "warn", detail: "In je DNS staat nog een oudere regel. Andere mailservers merken je wijziging daardoor later.", fix, manual };
  const { goed, mis } = samenvatting(7, Date.now(), domein);
  if (mis > 0 && mis * 50 > goed) return { ...basis, status: "warn", detail: `Andere mailservers meldden de afgelopen week ${mis} keer dat het niet veilig lukte. Wat er misging staat bij Klaar voor mail naar buiten.` };
  return { ...basis, status: "ok", detail: m === "enforce" ? "Streng: wie jou mailt, bezorgt alleen over een veilige verbinding" : "Op proef: andere mailservers melden wat er misgaat, en bezorgen altijd" };
}
