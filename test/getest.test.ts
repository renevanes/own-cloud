/** Een uitgave slaat een proef alleen over als precies dezelfde code hem bij het voorstel doorstond (scripts/getest.sh). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SCRIPT = path.resolve("scripts/getest.sh");
const map = fs.mkdtempSync(path.join(os.tmpdir(), "getest-"));
const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: map, encoding: "utf8" }).trim();
const zet = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(map, f)), { recursive: true }); fs.writeFileSync(path.join(map, f), t); git("add", "-A"); git("commit", "-qm", f); };
const afdruk = () => execFileSync(SCRIPT, ["afdruk"], { cwd: map, encoding: "utf8" }).trim();
/** Een nagemaakte gh: één samengevoegd voorstel, met deze vermeldingen erbij. */
function nodig(vermeldingen: object[] | null) {
  const bin = path.join(map, ".git", "bin"); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "statussen.json"), JSON.stringify(vermeldingen));
  fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env bash
${vermeldingen ? "" : 'echo "{\\"message\\":\\"weg\\"}"; exit 1'}
case "$2" in
  */pulls) echo '[{"merged_at":"2026-12-27","head":{"sha":"${"a".repeat(40)}"}}]' | jq -r "$4" ;;
  *) jq -r "$4" "${bin}/statussen.json" ;;
esac
`, { mode: 0o755 });
  const uit = path.join(bin, "uit"); fs.rmSync(uit, { force: true });
  execFileSync(SCRIPT, ["nodig"], { cwd: map, stdio: "pipe", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "a/b", GITHUB_OUTPUT: uit } });
  return Object.fromEntries(fs.readFileSync(uit, "utf8").trim().split("\n").map((r) => { const i = r.indexOf("="); return [r.slice(0, i), JSON.parse(r.slice(i + 1))]; }));
}
const goed = (proef: string, description: string, login = "github-actions[bot]", state = "success") => ({ context: `getest/${proef}`, description, state, creator: { login } });
const ALLES = { node: ["lang", "kort"], browser: ["1", "2", "3"], core: ["java"] };

test("versienummer en beschreven wijzigingen tellen niet mee, al het andere wel", () => {
  git("init", "-q"); zet("src/a.ts", "1"); zet("VERSION", "1"); zet("wijzigingen/x.txt", "x");
  const eerst = afdruk();
  zet("VERSION", "2"); zet("changelog.json", "[]"); fs.rmSync(path.join(map, "wijzigingen/x.txt")); git("add", "-A"); git("commit", "-qm", "Versie 2");
  assert.equal(afdruk(), eerst);
  zet("src/a.ts", "2");
  assert.notEqual(afdruk(), eerst);
});

test("alleen wat met deze code slaagde wordt overgeslagen; bij twijfel alles", () => {
  const nu = afdruk();
  assert.deepEqual(nodig([goed("node-lang", nu), goed("browser-2", nu)]), { node: ["kort"], browser: ["1", "3"], core: ["java"] });
  assert.deepEqual(nodig(["node-lang", "node-kort", "browser-1", "browser-2", "browser-3", "core-java"].map((p) => goed(p, nu))), { node: [], browser: [], core: [] });
  assert.deepEqual(nodig([goed("node-lang", "0".repeat(64)), goed("node-kort", nu, "iemand"), goed("core-java", nu, undefined, "failure")]), ALLES);
  assert.deepEqual(nodig([]), ALLES);
  assert.deepEqual(nodig(null), ALLES, "GitHub antwoordt niet");
});

test("een voorstel en een uitgave verdelen de browserproeven in evenveel delen, zodat er geen deel ongetest blijft", () => {
  const lees = (f: string) => fs.readFileSync(f, "utf8"), voorstel = lees(".github/workflows/webapp.yml"), n = ALLES.browser.length;
  assert.ok(voorstel.includes(`matrix: { deel: [${ALLES.browser.join(", ")}] }`), "elk deel draait bij een voorstel");
  for (const w of [voorstel, lees(".github/workflows/ci.yml")]) assert.deepEqual([...w.matchAll(/--shard=\$\{\{ matrix\.deel \}\}\/(\d+)/g)].map((m) => Number(m[1])), [n]);
});

test("wie een concept overslaat, kijkt even later zelf of het nog een concept is", () => {
  const map = ".github/workflows", concept = fs.readdirSync(map).map((f) => [f, fs.readFileSync(path.join(map, f), "utf8")]).filter(([, t]) => /^ {4}if: .*pull_request\.draft/m.test(t)); // een hele taak, zoals bij de browser en het toestel
  assert.deepEqual(concept.map(([f]) => f), ["kastje-app.yml", "toestel.yml", "webapp.yml"]);
  const deel = (t: string) => t.match(/^  concept:\n(?: {4}.*\n)+/m)?.[0], [een, ...ander] = concept.map(([, t]) => deel(t)); assert.ok(een?.includes("--jq .draft")); for (const x of ander) assert.equal(x, een);
  for (const [f, t] of concept) assert.ok(t.includes("    needs: concept\n    if: ${{ !cancelled() && (!github.event.pull_request.draft || needs.concept.outputs.nog != 'true') }}"), f);
});

test("een wijziging aan de controle van de webapp of de app zelf start die controle wel, een aan een andere niet", () => {
  for (const zelf of ["webapp.yml", "android.yml"]) {
    const tekst = fs.readFileSync(`.github/workflows/${zelf}`, "utf8"), patroon = tekst.match(/^ {6}- "\.github\/workflows\/(\[\w-\w\])\*\.yml"/m)?.[1]; assert.ok(patroon, zelf);
    assert.doesNotMatch(zelf, new RegExp(`^${patroon}`)); assert.match("ci.yml", new RegExp(`^${patroon}`));
  }
});
