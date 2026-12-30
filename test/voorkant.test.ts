/** De voorkant staat op twee plekken: het inlogscherm (web/shared/voorkant.js) en het slot van de Android-app (VoorkantRegel.java). Die horen hetzelfde te doen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FOTOS } from "../web/shared/achterfotos.js";

const { deelVan, groet, KEUZES, tinten, voorkant } = await import("../web/shared/voorkant.js" as string), { GROEN } = await import("../web/shared/stijl.js" as string);
const java = fs.readFileSync("android/app/src/main/java/nl/eigencloud/app/VoorkantRegel.java", "utf8"), DELEN = ["ochtend", "dag", "avond", "nacht"];

test("zonder keuze een vrije foto in één kleur; een stijl met een foto houdt zijn eigen foto", () => {
  const gewoon = voorkant(); assert.equal(gewoon.hoe, "kleur"); assert.deepEqual(Object.keys(gewoon.fotos), DELEN);
  for (const id of Object.values(gewoon.fotos)) assert.ok(!FOTOS.find((x) => x.id === id)!.gelijkDelen, `${id}: op het inlogscherm staat geen maker, dus die moet vrij zijn`);
  assert.equal(voorkant({ achter: "foto-donker" }).hoe, "donker"); assert.equal(voorkant({ achter: "foto" }).hoe, "foto"); assert.equal(voorkant({ achter: "foto-tint", foto: "duin" }).fotos.nacht, "duin");
  for (const keuze of KEUZES) assert.equal(voorkant({ achter: "foto", keuze }).hoe, keuze); assert.equal(voorkant({ keuze: "onzin" }).hoe, "kleur");
});
test("een foto van jezelf komt er nooit op", () => {
  for (const achter of [undefined, "foto", "foto-donker", "foto-tint", "foto-vak"]) for (const keuze of [undefined, ...KEUZES]) for (const id of Object.values(voorkant({ achter, keuze, foto: "eigen" }).fotos)) assert.ok(FOTOS.some((f) => f.id === id), String(id));
});
test("de app heeft dezelfde foto's, uren, groet en kleuren, en de foto's gaan mee in de app", () => {
  const lijst = (naam: string) => [...new RegExp(`${naam} = \\{([^}]+)\\}`).exec(java)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(lijst("DELEN"), DELEN); assert.deepEqual(lijst("VRIJ"), Object.values(voorkant().fotos));
  const [licht, donker] = tinten(GROEN); assert.ok(java.includes(`LICHTST = 0xff${licht.slice(1)}, DONKERST = 0xff${donker.slice(1)}`), `${licht} ${donker}`);
  // Dezelfde rekensom als in de Java-code, voor elk uur.
  const deel = /int deel\(int uur\) \{ return ([^;]+);/.exec(java)![1], woord = /String groet\(int uur\) \{ return ([^;]+);/.exec(java)![1], reken = (som: string, uur: number) => new Function("uur", `return ${som}`)(uur);
  for (let uur = 0; uur < 24; uur++) { assert.equal(DELEN[reken(deel, uur)], deelVan(uur), `deel van de dag om ${uur} uur`); assert.equal(reken(woord, uur), groet(uur), `groet om ${uur} uur`); }
  for (const f of FOTOS) { assert.match(f.id, /^[a-z]{3,16}$/); assert.ok(fs.existsSync(`web/beelden/achterfotos/${f.id}-tel.webp`)); } assert.match(fs.readFileSync("android/app/build.gradle", "utf8"), /achterfotos"\) \{ include "\*-tel\.webp"/);
});
