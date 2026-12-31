/** Het loket dat antwoordt zolang een server zijn database terughaalt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openLoket } from "../src/cluster/opstart.js";
import { freePort } from "./helpers/cluster.js";

test("tijdens het terughalen: de webserver hoort 'nog niet', de andere servers 'bezig', en de updater na een tijdje 'goed'", async () => {
  const [clusterPort, httpPort] = [await freePort(), await freePort()];
  const loket = await openLoket({ id: "n1", version: "1.2", clusterPort, httpPort, goedNaMs: 300 });
  const haal = (poort: number, pad: string) => fetch(`http://127.0.0.1:${poort}${pad}`);
  const stand = await (await haal(clusterPort, "/cluster/health")).json() as Record<string, unknown>;
  assert.equal(stand.version, "1.2"); assert.equal(stand.bezig, "herstel");
  assert.equal((await fetch(`http://127.0.0.1:${clusterPort}/cluster/rpc`, { method: "POST", body: "x" })).status, 503, "doet nog niet mee met de andere servers");
  assert.equal((await haal(httpPort, "/healthz")).status, 503);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal((await haal(httpPort, "/healthz")).status, 200, "de updater zet niet de vorige versie terug");
  assert.equal((await haal(httpPort, "/healthz?klaar=1")).status, 503, "maar bezoekers gaan nog steeds naar de andere server");
  await loket.dicht();
  // De poorten zijn meteen weer vrij voor de cloud zelf.
  const opnieuw = await openLoket({ id: "n1", version: "1.2", clusterPort, httpPort });
  assert.deepEqual(opnieuw.poorten, [clusterPort, httpPort]);
  await opnieuw.dicht();
});

test("is de schijf te vol om terug te halen, dan zegt de server dat en wat je kunt doen", async () => {
  const [clusterPort, httpPort] = [await freePort(), await freePort()], loket = await openLoket({ id: "n1", version: "1.2", clusterPort, httpPort, goedNaMs: 60_000 });
  const haal = (accept: string, pad = "/") => fetch(`http://127.0.0.1:${httpPort}${pad}`, { headers: { accept } });
  try {
    assert.match((await (await haal("application/json", "/api/me")).json() as { error: string }).error, /zo weer klaar/);
    loket.vol = true;
    const app = await haal("application/json", "/api/me"), pagina = await haal("text/html,*/*");
    assert.equal(app.status, 503); assert.match((await app.json() as { error: string }).error, /te vol .*grotere schijf.*nieuwe server/);
    assert.equal(pagina.status, 503); assert.match(pagina.headers.get("content-type")!, /text\/html/);
    const tekst = await pagina.text(); assert.match(tekst, /Je cloud heeft te weinig ruimte/); assert.match(tekst, /grotere schijf.*nieuwe server/); assert.match(tekst, /larger disk/);
    assert.equal((await haal("*/*", "/healthz?klaar=1")).status, 503, "bezoekers gaan nog steeds naar een andere server als die er is");
  } finally { await loket.dicht(); }
});
