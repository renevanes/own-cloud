/**
 * Eerst vragen: de cloud rekent uit hoeveel er van je servers af kan, en vraagt het pas als het de moeite is. Er gaat niets weg zonder ja: geen antwoord
 * is nee. Hooguit één vraag per week.
 */
import { OWNER_ID } from "../users.js";
import { ruimteOveral, type ServerRuimtestand } from "../cluster/ruimtestand.js";
import { runtime } from "../cluster/runtime.js";
import type { ClusterService } from "../cluster/service.js";
import { getSetting } from "../db.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { ZELF_FEATURE, leesOpdracht, leesVanzelf } from "./vanzelf.js";
import { beheerd, waaromNiet } from "./vanzelfronde.js";

const GEVRAAGD = "opslag_gevraagd", WEEK = 7 * 864e5, MINSTENS = 5e9, DEEL = 0.05;

registreerSoort({ id: "cloud.ruimtevraag", onderdeel: "cloud", naam: "Mag je cloud ruimte maken?", uitleg: "Als er veel van je servers af kan en je koos om het eerst te vragen. Hooguit één keer per week.", eigenaar: true,
  doen: ["Open Opslag en kosten en tik op Ruimte maken.", "Je ziet eerst hoeveel er vrijkomt.", "Wil je het niet? Dan hoef je niets te doen."], knop: "Naar Opslag en kosten", naar: "instellingen/opslagsoorten",
  nu: (m) => {
    if (leesVanzelf({ getSetting })?.stand !== "vraag") return { klaar: true, tekst: "Je koos intussen iets anders. Hier hoef je niets meer mee." };
    const o = leesOpdracht({ getSetting }); return o && o.at >= m.gemaakt ? { klaar: true, tekst: "Je zei ja. Je cloud maakt ruimte." } : null;
  } });

/** Is het de moeite om te vragen? Op één server minstens 5 GB, of 5% van zijn schijf. */
export const genoeg = (l: ServerRuimtestand[]) => l.some(({ stand: s }) => !!s?.kan && s.kan.gewoon > 0 && (s.kan.gewoon >= MINSTENS || (!!s.totaal && s.kan.gewoon >= s.totaal * DEEL)));
export function vraagTekst(l: ServerRuimtestand[]) {
  const mb = Math.round(l.reduce((n, s) => n + (s.stand?.kan?.gewoon ?? 0), 0) / 1e6), wat = mb >= 1000 ? `${Math.round(mb / 1000)} GB` : `${mb} MB`;
  return { titel: `Je cloud kan ongeveer ${wat} ruimte maken`, tekst: "Op je servers staan grote bestanden die je al lang niet opende. Ze kunnen eraf en blijven versleuteld in je opslag staan, op twee plekken. Er raakt niets kwijt; openen duurt de eerste keer langer. Er gebeurt niets tot je ja zegt, behalve als een server bijna helemaal vol is." };
}

let loopt = false;
/** De leider vraagt het. Uitrekenen gaat langs alle bestanden, dus dat gebeurt hooguit één keer per dag. */
export async function vraagRonde(svc: ClusterService, nu = Date.now()): Promise<boolean> {
  const mag = () => !!svc.db && svc.raft.isLeader() && leesVanzelf(svc)?.stand === "vraag" && !leesOpdracht(svc, nu) && Number(svc.getSetting(GEVRAAGD) || 0) + WEEK <= nu
    && svc.getSetting("cluster_mode") !== "sleeping" && !beheerd(svc) && [null, "prijs"].includes(waaromNiet(svc)) && !runtime.featureMissing(ZELF_FEATURE);
  if (loopt || !mag() || !svc.due("ruimtevraag", process.env.CLUSTER_FAST === "1" ? 3000 : 864e5)) return false;
  loopt = true;
  try {
    const l = await ruimteOveral(svc, true);
    if (!genoeg(l) || !mag()) return false; // intussen koos iemand iets anders, of is een andere server de leider
    svc.db!.transaction(() => {
      if (!meld(OWNER_ID, "cloud.ruimtevraag", { ...vraagTekst(l), link: "instellingen/opslagsoorten", sleutel: `opslag:vraag:${nu}` }, nu)) return;
      svc.setSettingRaw(GEVRAAGD, String(nu));
    })();
    return Number(svc.getSetting(GEVRAAGD)) === nu;
  } finally { loopt = false; }
}
