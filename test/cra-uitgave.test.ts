/** Het technisch dossier bij een uitgave (scripts/cra-uitslagen.mjs, cra/LEESMIJ.md): de uitslagen en het vorige dossier, tegen een nagebootste GitHub. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const haal = (p: string) => import(new URL(`../${p}`, import.meta.url).href) as Promise<any>;
const { dezeVersie, dossier, vergelijk } = await haal("scripts/cra.mjs"), { HOOGUIT, uitslagen } = await haal("scripts/cra-uitslagen.mjs");
type Antwoorden = Record<string, unknown>;
const github = (a: Antwoorden) => { const gevraagd: string[] = []; return { gevraagd, vraag: async (pad: string) => { gevraagd.push(pad); if (!(pad in a)) throw new Error(`onverwacht: ${pad}`); return a[pad]; } }; };
const taak = (name: string, conclusion: string | null) => ({ name, conclusion, status: conclusion ? "completed" : "in_progress" });
const commit = (message: string) => ({ commit: { message } });
const RUN = { "actions/runs/7/jobs?per_page=100": { jobs: [taak("versie", "success"), taak("test (lang)", "success"), taak("browser", "skipped"), taak("apk", "failure"), taak("promote", null)] } };

test("de uitslagen komen van deze uitgave en van de voorstellen sinds het vorige dossier", async () => {
  const { vraag } = github({ ...RUN,
    "releases?per_page=30": [
      { tag_name: "v1.12", draft: false, assets: [] }, { tag_name: "v1.11", draft: false, assets: [{ id: 1, name: "update.json" }] }, { tag_name: "v1.10", draft: false, assets: [{ id: 9, name: "dossier.json" }] }],
    "releases/assets/9": { versie: "1.10" },
    "compare/v1.10...abc": { commits: [commit("Iets <b>nieuws</b> (#41)\n\nuitleg (#1)"), commit("Versie 1.11"), commit("Merge pull request #42 from iemand/tak\n\nNog iets"), commit("Merge branch 'main' into tak")] },
    "pulls/41": { title: "Iets <b>nieuws</b>", head: { sha: "k41" } }, "pulls/42": { title: "Nog iets", head: { sha: "k42" } },
    "commits/k41/check-runs?per_page=100": { check_runs: [{ name: "node (lang)", conclusion: "failure" }, { name: "node (lang)", conclusion: "success" }, { name: "concept", conclusion: "skipped" }] },
    "commits/k42/check-runs?per_page=100": { check_runs: [{ name: "node (lang)", conclusion: "success" }, { name: "android", conclusion: "failure" }] },
  });
  const { proeven, vorige } = await uitslagen({ vraag, v: "1.12", run: "7", sha: "abc" });
  assert.deepEqual(vorige, { versie: "1.10" });
  assert.deepEqual(proeven.uitgave.map((p: { uitslag: string }) => p.uitslag), ["geslaagd", "niet opnieuw: geslaagd bij het voorstel, met precies dezelfde code", "niet geslaagd"]);
  assert.deepEqual(proeven.voorstellen, [{ nummer: 41, titel: "Iets <b>nieuws</b>", goed: 1, fout: [] }, { nummer: 42, titel: "Nog iets", goed: 1, fout: ["android"] }]);

  const { st, onderdelen } = dezeVersie(), tekst = dossier(st, { verschil: vergelijk(null, st, []), onderdelen, proeven });
  assert.ok(tekst.includes("Iets &lt;b&gt;nieuws&lt;/b&gt;") && !tekst.includes("Iets <b>nieuws"), "een titel van buiten is nooit opmaak");
});

test("de eerste keer is er geen vorig dossier; veel voorstellen worden er niet te veel", async () => {
  const veel = Array.from({ length: HOOGUIT + 3 }, (_, i) => i + 1);
  const { vraag, gevraagd } = github({ ...RUN, "releases?per_page=30": [{ tag_name: "v1.11", draft: false, assets: [] }], "compare/v1.11...abc": { commits: veel.map((n) => commit(`Deel ${n} (#${n})`)) },
    ...Object.fromEntries(veel.flatMap((n) => [[`pulls/${n}`, { title: `Deel ${n}`, head: { sha: `k${n}` } }], [`commits/k${n}/check-runs?per_page=100`, { check_runs: [] }]])) });
  const { proeven, vorige } = await uitslagen({ vraag, v: "1.12", run: "7", sha: "abc" });
  assert.equal(vorige, null);
  assert.equal(proeven.voorstellen.length, HOOGUIT); assert.equal(proeven.meer, 3);
  assert.equal(proeven.voorstellen.at(-1).nummer, HOOGUIT + 3); assert.ok(!gevraagd.includes("pulls/1"));
});

test("de app rekent met de dag uit het wijzigingslog, ook als de app na oud en nieuw gebouwd is", async () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "uitgavedag-")); process.env.APP_DIST_DIR = map;
  try {
    fs.writeFileSync(path.join(map, "update.json"), JSON.stringify({ version: "1.12", date: "2027-01-01T00:20:00Z", changelog: [{ version: "1.12", date: "2026-12-31", changes: [] }] }));
    const dag = (await haal("src/uitgavedag.ts")).uitgaveDag(); assert.equal(dag, "2026-12-31");
    assert.equal((await haal("web/shared/cra.js")).beloofdTot(dag), "2031-12-31");
  } finally { delete process.env.APP_DIST_DIR; fs.rmSync(map, { recursive: true, force: true }); }
});
