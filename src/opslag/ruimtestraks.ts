/** De regel "Ruimte voor de komende weken" bij Gezondheid: welke server als eerste vol is, en of past wat er nu nog binnenkomt. */
import { config } from "../config.js";
import type { Check } from "../health.js";
import { ruimteVoor, schijfmeter } from "../schijfruimte.js";
import { komtNog } from "./onderweg.js";
import { vult, type Vult } from "./verloop.js";
import { eersteVol, type Meting } from "./voorspelling.js";

const KORT = 14, gb = (n: number) => `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;
export interface Schijfje { id: string; naam?: string; totaal: number; vrij: number; vult?: Vult }

export function ruimteStraks(schijven: Schijfje[], komt: number): Check | null {
  const v = eersteVol(schijven.map((s): Meting => ({ id: s.id, naam: schijven.length > 1 ? s.naam : undefined, totaal: s.totaal, vrij: s.vrij, perDag: s.vult?.perDag })), komt);
  if (!v) return null;
  const base = { id: "disk.growth", group: "Servers", title: "Ruimte voor de komende weken" } as const;
  if (!v.past && ruimteVoor(v, "oud") <= 0) return { ...base, status: "warn", detail: v.naam ? `Op ${v.naam} is nog ${gb(v.vrij)} vrij. Oude mail, imports en bestanden van andere diensten wachten tot er weer ruimte is. Nieuwe mail komt gewoon binnen.` : `Er is nog ${gb(v.vrij)} vrij. Oude mail, imports en bestanden van andere diensten wachten tot er weer ruimte is. Nieuwe mail komt gewoon binnen.` };
  if (!v.past) return { ...base, status: "warn", detail: v.naam ? `Er komt nog ongeveer ${gb(komt)} binnen van je import of je oude mail. Dat past misschien niet op ${v.naam}: daar is ${gb(v.vrij)} vrij.` : `Er komt nog ongeveer ${gb(komt)} binnen van je import of je oude mail. Dat past misschien niet: er is ${gb(v.vrij)} vrij.` };
  if (v.dagen >= KORT) return { ...base, status: "ok", detail: "Genoeg voor de komende twee weken" };
  // Hele zinnen: een los stuk zin is niet te vertalen (taal/berichten.ts).
  const detail = v.dagen < 2 ? (v.naam ? `Als het zo doorgaat is ${v.naam} binnen twee dagen vol` : "Als het zo doorgaat is de schijf binnen twee dagen vol")
    : v.naam ? `Als het zo doorgaat is ${v.naam} over ongeveer ${v.dagen} dagen vol` : `Als het zo doorgaat is de schijf over ongeveer ${v.dagen} dagen vol`;
  return { ...base, status: "warn", detail };
}

/** Zonder cluster is er alleen deze server. */
export function straksCheck(c: { hier?: string; anderen: Schijfje[] } | undefined): Check | null {
  const hier = schijfmeter.ruimte(config.dataDir);
  return ruimteStraks([...(hier ? [{ id: "hier", naam: c?.hier, ...hier, vult: vult() }] : []), ...(c?.anderen ?? [])], komtNog());
}
