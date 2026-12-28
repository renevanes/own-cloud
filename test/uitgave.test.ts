import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const vraag = (...v: string[]) => spawnSync("python3", ["scripts/is-nieuwste.py", ...v], { encoding: "utf8" });

test("latest gaat alleen vooruit, en stopt bij een onleesbare versie", () => {
  for (const [v, uit] of [
    [["1.62", "1.59", "v1.59"], "true"], [["1.62", "1.62", "v1.62"], "true"], [["1.100", "1.99", "v1.99"], "true"], [["2.0", "1.99", "v1.99"], "true"],
    [["1.61", "1.62", "v1.59"], "false"], [["1.61", "1.59", "v1.62"], "false"], [["1.9", "1.10", "v1.10"], "false"],
  ] as [string[], string][]) assert.equal(vraag(...v).stdout.trim(), uit, v.join(" "));
  for (const v of [["1.62"], ["1.62", ""], ["1.62", "null"]]) assert.notEqual(vraag(...v).status, 0, v.join(" "));
});

// ───────── De stappen van ci.yml zelf, met nagemaakte hulpmiddelen ─────────

/** Wat een stap van ci.yml uitvoert, zonder de inspringing en met deze waarden op de plek van ${{ … }}. */
function stap(kop: string) {
  const regels = fs.readFileSync(".github/workflows/ci.yml", "utf8").split("\n"), i = regels.findIndex((r) => r.includes(kop)); assert.ok(i > 0, kop);
  const j = regels.findIndex((r, n) => n > i && /^\s+run: \|$/.test(r)), diep = regels[j + 1].search(/\S/), uit: string[] = [];
  for (const r of regels.slice(j + 1)) { if (r.trim() && r.search(/\S/) < diep) break; uit.push(r.slice(diep)); }
  return uit.join("\n").replace(/\$\{\{ github\.repository \}\}/g, "wie/wat").replace(/\$\{\{ github\.\w+ \}\}/g, "wie");
}
/** Een map met nagemaakte opdrachten; elke aanroep komt in `log`. */
function proefmap(opdrachten: Record<string, string>) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "uitgave-")), bin = path.join(map, "bin"), log = path.join(map, "log"); fs.mkdirSync(bin); fs.writeFileSync(log, "");
  for (const [naam, doe] of Object.entries(opdrachten)) fs.writeFileSync(path.join(bin, naam), `#!/usr/bin/env bash\necho "${naam} $*" >> "${log}"\n${doe}\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: map, GITHUB_OUTPUT: path.join(map, "uit"), GITHUB_SHA: "a".repeat(40), GH_TOKEN: "x", V: "1.2", GIT_CONFIG_GLOBAL: "/dev/null" };
  return { map, log: () => fs.readFileSync(log, "utf8"), doe: (tekst: string, cwd: string) => spawnSync("bash", ["-e", "-c", tekst], { cwd, env, encoding: "utf8" }), weg: () => fs.rmSync(map, { recursive: true, force: true }) };
}

test("de tak uitgave wijst de commit van de uitgave aan, ook als main daarna verdergaat", () => {
  const p = proefmap({ gh: "" }), main = path.join(p.map, "main.git"), werk = path.join(p.map, "werk"), git = (...a: string[]) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: fs.existsSync(werk) ? werk : p.map, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const zet = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(werk, f)), { recursive: true }); fs.writeFileSync(path.join(werk, f), t); git("add", "-A"); git("commit", "-qm", f); git("push", "-q", "origin", "HEAD:main"); }, tak = (n: string) => git("ls-remote", main, `refs/heads/${n}`).split("\t")[0];
  git("init", "-q", "--bare", "-b", "main", main); git("clone", "-q", main, werk);
  zet("scripts/release.py", 'import os, sys\nos.remove("wijzigingen/a.txt"); open("VERSION", "w").write("2"); open(sys.argv[3], "w").write("Versie 1.2"); print("1.2 2")\n'); zet("wijzigingen/a.txt", "beter");
  // Een samengevoegd voorstel krijgt zijn versie: de tak staat meteen op die commit.
  let r = p.doe(stap("id: toekennen"), werk); assert.equal(r.status, 0, r.stderr); assert.match(p.log(), /gh workflow run ci\.yml/);
  const versie = tak("main"); assert.equal(git("log", "-1", "--format=%s", versie), "Versie 1.2"); assert.equal(tak("uitgave"), versie);
  // Daarna komt er iets op main; de uitgave zelf draait voor de versiecommit en laat de tak daar staan.
  zet(".github/workflows/x.yml", "nieuw"); assert.notEqual(tak("main"), versie); git("checkout", "-q", versie);
  r = p.doe(stap("id: toekennen"), werk); assert.equal(r.status, 0, r.stderr); assert.equal(tak("uitgave"), versie);
  // De volgende versie zet hem verder, en lukt dat niet, dan gaat de uitgave toch door.
  git("checkout", "-q", "main"); r = p.doe(stap("id: toekennen"), werk); assert.equal(tak("uitgave"), tak("main"));
  git("remote", "set-url", "origin", path.join(p.map, "weg.git")); r = p.doe(stap("id: toekennen"), werk); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /::warning::De tak uitgave/); p.weg();
});

test("lukt het maken van de uitgave niet, dan krijgt niemand die versie; lukt het wel, dan servers en telefoons allebei", () => {
  for (const lukt of [false, true]) {
    const p = proefmap({ curl: `echo '{"token":"x"}'`, oras: `case "$*" in *:latest) echo '{"annotations":{"org.opencontainers.image.version":"1.1"}}' ;; esac`,
      gh: `case "$*" in *releases/latest*) echo v1.1 ;; "release view"*) exit 1 ;; "release create"*) ${lukt ? "true" : 'echo "HTTP 403: Resource not accessible by integration" >&2; exit 1'} ;; esac` });
    for (const d of ["scripts", "art/out"]) fs.mkdirSync(path.join(p.map, d), { recursive: true });
    fs.copyFileSync("scripts/is-nieuwste.py", path.join(p.map, "scripts/is-nieuwste.py")); fs.writeFileSync(path.join(p.map, "scripts/verify-release-manifest.py"), ""); fs.writeFileSync(path.join(p.map, "scripts/nogeens.sh"), '#!/usr/bin/env bash\n"$@"\n', { mode: 0o755 });
    for (const f of ["eigen-cloud.apk", "update.json", "notes.md"]) fs.writeFileSync(path.join(p.map, "art/out", f), "{}");
    const r = p.doe(stap("name: De hele uitgave controleren en publiceren"), p.map), log = p.log().split("\n").filter((l) => /^oras tag|^gh release (create|edit)/.test(l)); p.weg();
    assert.equal(r.status === 0, lukt, r.stderr); assert.match(log[0], /^gh release create v1\.2 .*--latest=false/);
    assert.deepEqual(log.slice(1), lukt ? [...["eigen-caddy", "eigen-cloud", "eigen-cloud-app"].map((x) => `oras tag ghcr.io/wie/${x}:v1.2 latest`), "gh release edit v1.2 --latest"] : []);
  }
});

test("keurt de versie die nu uit is het kenmerk niet goed, dan stopt de uitgave; alleen op verzoek gaat hij door", () => {
  // Welk image nee zegt, of er een verzoek is, en of de stap goed afloopt.
  for (const [nee, zonder, goed] of [["", "", true], ["latest", "", false], ["latest", "false", false], ["v1.2", "", false], ["latest", "true", true]] as const) {
    const p = proefmap({ oras: "", docker: `case "$*" in pull*) ;; *${nee || "niets"}*) echo "Error: klopt niet" >&2; exit 1 ;; *) echo "keurt versie 1.2 goed" ;; esac` });
    for (const d of ["scripts", "echt"]) fs.mkdirSync(path.join(p.map, d)); fs.writeFileSync(path.join(p.map, "echt/annotaties.json"), "{}");
    for (const f of ["echt-nagaan.sh", "echt-nagaan.mjs"]) fs.copyFileSync(`scripts/${f}`, path.join(p.map, "scripts", f)); fs.writeFileSync(path.join(p.map, "scripts/nogeens.sh"), '#!/usr/bin/env bash\n"$@"\n', { mode: 0o755 });
    const r = p.doe(`export GITHUB_REPOSITORY_OWNER=wie ZONDER=${zonder}\n${stap("name: Het echtheidskenmerk erbij")}`, p.map), log = p.log(); p.weg();
    assert.equal(r.status === 0, goed, `${nee} ${zonder}: ${r.stdout}${r.stderr}`); assert.match(log, /oras push ghcr\.io\/wie\/eigen-cloud:echt-1\.2 --artifact-type \S+ --annotation-file annotaties\.json kenmerk\.txt:text\/plain/);
    if (nee) assert.match(r.stdout, /::error::Eigen Cloud \S+ keurt versie 1\.2 niet goed/); else assert.match(r.stdout, /Eigen Cloud v1\.2 keurt versie 1\.2 goed\nEigen Cloud latest keurt versie 1\.2 goed/);
  }
});
