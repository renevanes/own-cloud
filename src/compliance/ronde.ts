/**
 * Wat je cloud uit zichzelf doet, één keer per dag: meten, het verloop bewaren, elke maand bewijs vastleggen, en het werk waarvan de eigenaar zei dat het vanzelf
 * mag gaan (zelf.ts). Alles wat hij wijzigt staat in de lijst Wat er vanzelf gebeurde (gedaan.ts).
 */
import { zetBeleid } from "../beleid/index.js";
import { db, getSetting, setSetting } from "../db.js";
import { sluitVergeten, vergetenSinds } from "../toestellen/vergeten.js";
import { OWNER_ID } from "../users.js";
import { magSchrijven } from "./basis.js";
import { bewaarMaand } from "./bewijs.js";
import { ruimGedaanOp, schrijfOp } from "./gedaan.js";
import { haalLekken, leesStand, volgt } from "./lekken.js";
import { ruimRondesOp } from "./nalopen.js";
import type { Lijst } from "./onderwerpen.js";
import { REGISTERS, werkBij } from "./registers.js";
import { herinnerVanzelf } from "./samen.js";
import { type Alles, alles, bewaarVerloop, normen } from "./stand.js";
import { ruimSignalenOp } from "./signalen.js";
import { ruimVastOp } from "./vastzetten.js";
import { niveau } from "./zelf.js";

/** Doet het werk dat vanzelf mag. Geeft terug of er iets veranderde. */
export function vanzelf(a: Alles, nu = Date.now()): boolean {
  let iets = false; const deed = (wat: string, detail: string) => { iets = true; schrijfOp("cloud", wat, detail, undefined, nu); };
  if (niveau("lijsten") === "zelf") for (const soort of Object.keys(REGISTERS) as Lijst[]) for (const r of a.lijsten[soort]) {
    const l = werkBij(soort, r, false); if (l.length) deed("Een regel bijgewerkt", `${r.waarden.naam}: ${l.map((v) => `${v.naam} ${v.wordt}`).join(". ")}`);
  }
  // Wat de eigenaar bewust anders wil, legde die bij het onderwerp vast: daar blijft je cloud van af.
  if (niveau("instellingen") === "zelf") for (const o of a.onderwerpen.filter((x) => x.telt && x.stand === "let")) for (const f of o.feiten) if (f.regel && f.stand === "let") {
    zetBeleid("cloud", { [f.regel.id]: { stand: "verplicht", waarde: f.regel.waarde } }); deed("Een instelling veiliger gezet", f.tekst);
  }
  if (niveau("toegang") === "zelf" && a.meting.toestellenMag) for (const v of sluitVergeten(OWNER_ID, vergetenSinds(nu))) deed("Een vergeten toestel afgesloten", `${v.naam}: ${v.toestel}`);
  if (niveau("herinneren") === "zelf" && herinnerVanzelf(nu)) iets = true;
  return iets;
}

/** Hij kijkt elk uur of het vandaag al gebeurd is. */
export async function complianceRonde(nu = Date.now()) {
  const dag = new Date(nu).toISOString().slice(0, 10);
  if (!magSchrijven()) return;
  if (getSetting("compliance_ronde") === dag) {
    // Net begonnen, of de woorden net aangepast: dan niet tot morgen wachten op het eerste nieuws.
    if (volgt() && !leesStand().gelukt && !leesStand().fout) await haalLekken((await alles(undefined, nu)).lijsten.bezittingen, nu);
    return;
  }
  let a = await alles(undefined, nu);
  if (vanzelf(a, nu)) a = await alles(undefined, nu);
  db.transaction(() => {
    setSetting("compliance_ronde", dag); bewaarVerloop(a, nu); ruimGedaanOp(nu); ruimRondesOp(nu); ruimVastOp(nu); ruimSignalenOp(nu);
    if (niveau("bewijs") === "zelf") bewaarMaand(a, normen(), nu);
  })();
  // Als laatste: is het NCSC niet te bereiken, dan is de rest al gedaan.
  await haalLekken(a.lijsten.bezittingen, nu);
}
