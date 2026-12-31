/** Wat iemand anders koos dan zijn profiel: goed tellen, en precies dat terugzetten. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PROFIELEN, TREDEN, type Voorkeur } from "../src/cluster/afweging.js";
import { CRITERIUM } from "../src/cluster/toets/criteria.js";
import { eisenVan, KIESBAAR, schoon, standaardEisen, WEGINGEN } from "../src/cluster/toets/eisen.js";
const { houdLijst, metKeuze, telVerschil, verschillen, zonder } = await import(pathToFileURL(path.resolve("web/shared/profielverschil.js")).href);

const criteria = KIESBAAR.map((id) => ({ id, naam: CRITERIUM[id].naam }));
const profielen = PROFIELEN.map((p) => ({ ...p, eisen: standaardEisen(p.id, p.v.eigendom) }));
const keuze = (id: string, w: Partial<Voorkeur> = {}) => schoon({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: 30, zelf: true, eisen: {}, ...w } as Voorkeur);
const anders = (v: Voorkeur, later: string[] = []) => verschillen({ voorkeur: v, profiel: profielen.find((p) => p.id === v.profiel), treden: TREDEN, eisen: eisenVan(v), criteria, wegingen: WEGINGEN, later }) as { id: string; tekst: string; wasTekst: string }[];
const ids = (v: Voorkeur) => anders(v).map((x) => x.id);

test("wie niets aanpaste ziet niets, bij elk profiel", () => {
  for (const p of PROFIELEN) assert.deepEqual(anders(keuze(p.id)), [], p.id);
});
test("schuiven en eisen tellen samen, en wie de baas is telt maar één keer", () => {
  const v = keuze("gewoon", { rust: 2, eisen: { security: 4 } });
  assert.deepEqual(ids(v), ["rust", "security"]); assert.equal(telVerschil(anders(v)), "2 aangepast");
  assert.deepEqual(anders(v).map((x) => [x.tekst, x.wasTekst]), [[2, 1].map((i) => TREDEN.find((t) => t.id === "rust")!.opties[i]), [4, 2].map((i) => WEGINGEN[i])]);
  assert.deepEqual(ids(keuze("gewoon", { eigendom: 0, eisen: { soevereiniteit: 2 } })), ["eigendom"]); assert.deepEqual(ids(keuze(PROFIELEN.find((p) => !p.v.eigendom)!.id, { eisen: { soevereiniteit: 2 } })), ["soevereiniteit"]);
});
test("terugzetten raakt alleen dat ene criterium; de grens en zelf doorvoeren blijven", () => {
  const v = keuze("gewoon", { rust: 2, eigendom: 0, opslag: 0, eisen: { security: 4, soevereiniteit: 2 } });
  for (const x of anders(v)) {
    const na = schoon(zonder(v, [x]) as Voorkeur); assert.deepEqual(ids(na), ids(v).filter((id) => id !== x.id), x.id); assert.deepEqual([na.max, na.zelf, na.profiel], [30, true, "gewoon"]);
  }
  assert.deepEqual(schoon(zonder(v, anders(v)) as Voorkeur), keuze("gewoon"));
});
test("wisselen houdt alleen aan wat aangevinkt is; de grens en zelf doorvoeren blijven", () => {
  const v = keuze("gewoon", { rust: 2, eisen: { security: 4 } }), nieuw = profielen.find((p) => p.id === "veilig")!;
  const lijst = houdLijst({ voorkeur: v, oud: profielen.find((p) => p.id === "gewoon"), nieuw, treden: TREDEN, eisen: eisenVan(v), criteria, wegingen: WEGINGEN });
  assert.deepEqual(lijst.map((x) => x.id), ["rust", "security"]);
  const mee = schoon(metKeuze(v, nieuw, lijst) as Voorkeur);
  assert.equal(mee.profiel, "veilig"); assert.equal(mee.rust, 2); assert.equal(mee.eisen.security, 4); assert.deepEqual([mee.max, mee.zelf], [30, true]);
  assert.equal(mee.uitval, nieuw.v.uitval);
  const los = schoon(metKeuze(v, nieuw, []) as Voorkeur);
  assert.equal(los.rust, nieuw.v.rust); assert.equal(los.eisen.security, undefined); assert.deepEqual([los.max, los.zelf], [30, true]);
  const later = houdLijst({ voorkeur: v, oud: profielen.find((p) => p.id === "gewoon"), nieuw, treden: TREDEN, eisen: eisenVan(v), criteria, wegingen: WEGINGEN, later: ["rust"] });
  assert.deepEqual(later.map((x) => x.id), ["security"]);
});
test("een criterium dat er later bij kwam is geen eigen aanpassing, en blijft dat na het bewaren van iets anders", async () => {
  const { nogNietGekozen, voorkeur, zonderLater } = await import("../src/cluster/profiel.js");
  const { kracht: _k, kleiner: _l, ...oud } = keuze("snel"), svc = { getSetting: () => JSON.stringify(oud) } as never, v = voorkeur(svc)! as Voorkeur;
  assert.deepEqual(nogNietGekozen(svc), ["kracht", "kleiner"]); assert.equal(v.kracht, 0);
  assert.equal(telVerschil(anders(v, nogNietGekozen(svc))), "1 nieuw"); assert.equal(telVerschil(anders({ ...v, rust: v.rust ? 0 : 1 }, nogNietGekozen(svc))), "1 aangepast");
  assert.deepEqual(Object.keys(oud).sort(), Object.keys(zonderLater(svc, v)).sort(), "opnieuw bewaren maakt er geen eigen keuze van");
  assert.equal(zonderLater(svc, { ...v, kracht: 2 }).kracht, 2); assert.equal(zonderLater(svc, { ...v, profiel: "gewoon" }).kracht, 0, "bij een ander profiel is alles gekozen");
});
