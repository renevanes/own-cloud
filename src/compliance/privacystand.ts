/** Staat de privacyverklaring op een openbare pagina, en kunnen mensen daar iets vragen? Los van de rest, want elke pagina achter een link kijkt hiernaar. */
import { getSetting, setSetting } from "../db.js";

export interface Openbaar { pagina: boolean; vragen: boolean }
export const PRIVACY_PAD = "/d/privacy";
export function openbaar(): Openbaar {
  try { const o = JSON.parse(getSetting("compliance_openbaar") ?? "") as Partial<Openbaar>; return { pagina: o.pagina === true, vragen: o.pagina === true && o.vragen === true }; } catch { return { pagina: false, vragen: false }; }
}
export const zetOpenbaar = (o: Openbaar) => setSetting("compliance_openbaar", JSON.stringify({ pagina: o.pagina, vragen: o.pagina && o.vragen }));
