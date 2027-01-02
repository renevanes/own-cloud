// De uitslagen van de proeven voor het technisch dossier (cra/LEESMIJ.md): van deze uitgave, en van de voorstellen die er sinds het vorige dossier bij kwamen.
//   node scripts/cra-uitslagen.mjs <map>   zet er proeven.json neer, en het dossier.json van de vorige versie als vorige.json
// Nodig: GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA, GH_TOKEN en V (het versienummer). Alleen lezen. Titels komen van buiten: scripts/cra.mjs maakt ze onschadelijk.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const NAMEN = { test: "De cloud zelf", browser: "De schermen in een browser", core: "De Java-kern van de app", apk: "De app bouwen en nakijken", bouwen: "De app bouwen",
  images: "De servers bouwen", onderteken: "Ondertekenen en de handtekening nakijken", "publish-app": "De app klaarzetten" };
/** Meer voorstellen dan dit zitten nooit in één versie; zo blijft het ook na een lange pauze een korte klus. */
export const HOOGUIT = 40;

export async function uitslagen({ vraag, v, run, sha }) {
  const uitgaven = (await vraag("releases?per_page=30")).filter((r) => !r.draft && r.tag_name !== `v${v}`);
  const met = uitgaven.find((r) => r.assets.some((a) => a.name === "dossier.json")), vorigeUitgave = met ?? uitgaven[0];
  const vorige = met ? await vraag(`releases/assets/${met.assets.find((a) => a.name === "dossier.json").id}`, "application/octet-stream") : null;

  const taken = (await vraag(`actions/runs/${run}/jobs?per_page=100`)).jobs;
  const uitgave = taken.filter((t) => t.status === "completed" && NAMEN[t.name.split(" (")[0]]).map((t) => {
    const [soort, deel] = t.name.split(" (");
    return { naam: `${NAMEN[soort]}${deel ? ` (${deel}` : ""}`, uitslag: t.conclusion === "success" ? "geslaagd" : t.conclusion === "skipped" ? "niet opnieuw: geslaagd bij het voorstel, met precies dezelfde code" : "niet geslaagd" };
  });

  const nummers = [];
  if (vorigeUitgave) for (const c of (await vraag(`compare/${encodeURIComponent(vorigeUitgave.tag_name)}...${sha}`)).commits) {
    const eerste = c.commit.message.split("\n")[0].trim(), m = /\(#(\d+)\)$/.exec(eerste) ?? /^Merge pull request #(\d+) from /.exec(eerste);
    if (m && !nummers.includes(Number(m[1]))) nummers.push(Number(m[1]));
  }
  const voorstellen = [];
  for (const nummer of nummers.slice(-HOOGUIT)) {
    const { title, head } = await vraag(`pulls/${nummer}`), per = new Map();
    // Eén naam kan vaker gedraaid zijn; slaagde hij, dan telt dat.
    for (const c of (await vraag(`commits/${head.sha}/check-runs?per_page=100`)).check_runs) {
      if (["success", "failure", "timed_out"].includes(c.conclusion)) per.set(c.name, per.get(c.name) || c.conclusion === "success");
    }
    voorstellen.push({ nummer, titel: title, goed: [...per.values()].filter(Boolean).length, fout: [...per].filter(([, goed]) => !goed).map(([naam]) => naam) });
  }
  return { proeven: { uitgave, voorstellen, meer: Math.max(0, nummers.length - HOOGUIT) }, vorige };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_SHA: sha, GH_TOKEN: sleutel, V: v, GITHUB_API_URL: api = "https://api.github.com" } = process.env, map = process.argv[2];
  if (!map || !repo || !run || !sha || !v) { console.error("Gebruik: node scripts/cra-uitslagen.mjs <map>, met GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA, GH_TOKEN en V"); process.exit(1); }
  const vraag = async (pad, soort = "application/vnd.github+json") => {
    for (let poging = 1; ; poging++) {
      try {
        const r = await fetch(`${api}/repos/${repo}/${pad}`, { headers: { accept: soort, "user-agent": "eigen-cloud", ...(sleutel ? { authorization: `Bearer ${sleutel}` } : {}) }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`${pad}: ${r.status}`);
        return await r.json();
      } catch (e) { if (poging === 3) throw e; await new Promise((k) => setTimeout(k, poging * 2000)); }
    }
  };
  const { proeven, vorige } = await uitslagen({ vraag, v, run, sha });
  fs.mkdirSync(map, { recursive: true });
  fs.writeFileSync(path.join(map, "proeven.json"), JSON.stringify(proeven, null, 1));
  if (vorige) fs.writeFileSync(path.join(map, "vorige.json"), JSON.stringify(vorige));
}
