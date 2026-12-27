import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-meldingdetails-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "family.test"; process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { meld } = await import("../src/meldingen/index.js");
const { soorten } = await import("../src/meldingen/soorten.js");
const { meldRonde } = await import("../src/meldingen/rondes.js");
const ruim = () => { db.prepare("DELETE FROM meldingen").run(); };

let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const vraag = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const open = async (soort: string, b: { titel?: string; tekst?: string; link?: string; sleutel?: string } = {}) => {
  assert.ok(meld(1, soort, { titel: "Titel", ...b })); const id = db.prepare("SELECT MAX(id) FROM meldingen").pluck().get();
  return vraag("POST", `/api/meldingen/${id}/open`, {});
};
before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(ruim);

test("elke soort melding opent iets, of vertelt in hooguit drie hele zinnen per keer wat je kunt doen", () => {
  assert.ok(soorten().length > 80);
  for (const s of soorten()) {
    if (s.direct) continue;
    assert.ok(s.knop, `${s.id}: geen tekst voor de knop`);
    for (const einde of ["", ":weer", ":vol", ":klaar", ":compleet"]) for (const begin of ["server:a:1", "onrust:1", "plaats:advies:1", "plaats:vooraf:1", "plaats:mis:1"]) for (const link of ["x", "instellingen/vertrek", "instellingen/eigenaar", "werk/inkoop/1"]) for (const user_id of [1, 2]) {
      const doen = typeof s.doen === "function" ? s.doen({ soort: s.id, sleutel: begin + einde, link, user_id } as never) : s.doen!;
      assert.ok(doen.length >= 1 && doen.length <= 3, s.id); for (const d of doen) assert.match(d, /^[A-Z].*\.$/, s.id);
    }
  }
});

test("de link van elke melding komt ergens uit", () => {
  const tabs = /const TABS = (\[.*?\]);/.exec(fs.readFileSync("web/schermen/tabs.js", "utf8"))![1], TABS = JSON.parse(tabs) as string[];
  const web = ["web/index.html", ...fs.readdirSync("web/features").filter((f) => f.endsWith(".js")).map((f) => `web/features/${f}`)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const schermen = new Set([...web.matchAll(/(?:data-sec=|section\()"([a-z]+)"/g)].map((m) => m[1])), fout: string[] = [];
  let n = 0;
  for (const f of fs.readdirSync("src", { recursive: true }) as string[]) if (f.endsWith(".ts")) for (const regel of fs.readFileSync(path.join("src", f), "utf8").split("\n")) if (/\bmeld\(|bericht\(|registreerSoort\(/.test(regel)) for (const m of regel.matchAll(/(?:link|naar): ["`]([^"`$]+)/g)) {
    const [deel, scherm] = m[1].split("/"); n++;
    if (!TABS.includes(deel) || (deel === "instellingen" && scherm && !schermen.has(scherm))) fout.push(`${f}: ${m[1]}`);
  }
  assert.ok(n > 40, String(n)); assert.deepEqual(fout, []);
});

test("een melding over één ding gaat meteen door; de rest krijgt uitleg met de hele tekst", async () => {
  assert.deepEqual(await open("taken.herinnering", { link: "taken/3" }), { link: "taken/3", soort: "taken.herinnering" });
  const r = await open("kosten.budget", { titel: "Je budget is bijna op", tekst: "Je cloud kost deze maand ongeveer € 20.", link: "instellingen/kosten" });
  assert.equal(r.detail.tekst, "Je cloud kost deze maand ongeveer € 20."); assert.equal(r.detail.deel, "Je cloud"); assert.equal(r.detail.knop, "Naar Kosten"); assert.equal(r.detail.doen.length, 2); assert.equal(r.detail.nu, null); assert.equal(r.detail.eerder, null);
  assert.equal((await open("kosten.budget", { titel: "Je budget is bijna op", link: "instellingen/kosten" })).detail.eerder.aantal, 1);
  // Een regel of programma zonder plek om heen te gaan: dan is er toch uitleg.
  assert.equal((await open("automatisch.melding")).detail.knop, ""); assert.equal((await open("cloud.programma")).detail.link, "instellingen/sleutels");
  // Oude meldingen met een link die nergens uitkwam.
  assert.equal((await open("cloud.server", { link: "bewaking" })).detail.link, "instellingen/bewaking"); assert.equal((await open("agenda.vrijbezet", { link: "/#instellingen/samenplannen" })).link, "instellingen/samenplannen");
});

test("het venster kijkt of het nog speelt", async () => {
  const nu = async (soort: string, sleutel: string) => { ruim(); return (await open(soort, { sleutel, link: "instellingen/x" })).detail.nu?.klaar; };
  setSetting("stille_servers", JSON.stringify({ a: { sinds: 5 }, b: { sinds: 5, weer: 9 } }));
  assert.equal(await nu("cloud.server", "server:a:5"), false); assert.equal(await nu("cloud.server", "server:b:5"), true); assert.equal(await nu("cloud.server", "server:c:5:vol"), true); assert.equal(await nu("cloud.server", "onrust:5"), undefined);
  setSetting("onderhoud_vragen", JSON.stringify([{ id: "vervangen:n1:5", sinds: 1 }, { id: "wissen:n2", sinds: 1, antwoord: "nee" }]));
  assert.equal(await nu("cloud.vraag", "vraag:vervangen:n1:5:123"), false); assert.equal(await nu("cloud.vraag", "vraag:wissen:n2:123"), true); assert.equal(await nu("cloud.vraag", "vraag:weg:123"), true);
  setSetting("health_last", JSON.stringify({ "credit.upcloud": "warn" }));
  assert.equal(await nu("kosten.tegoed", "kosten:2026-12:tegoed:upcloud:laag"), false); assert.equal(await nu("kosten.tegoed", "kosten:2026-12:tegoed:anders:laag"), undefined);
  assert.equal(await nu("cloud.koppeling", "koppeling:weg:1"), true); assert.equal(await nu("cloud.seintje", "seintje:weg:1"), true); assert.equal(await nu("cloud.googledrive", "gdrive:weg:1"), undefined);
  assert.equal(await nu("werk.telaat", "telaat:weg"), true); assert.equal(await nu("werk.betalen", "betalen:weg"), true); assert.equal(await nu("werk.website", "website:weg:1"), true); assert.equal(await nu("cloud.zwaar", "zwaar:import:1"), true);
  setSetting("storage_limit:1", "100"); db.prepare("INSERT INTO photos (sha256, filename, taken_at, path, added, user_id, size) VALUES ('a','a.jpg',0,'a',0,1,95)").run();
  assert.equal(await nu("cloud.opslag", "opslag:1"), false); setSetting("storage_limit:1", "1000"); assert.equal(await nu("cloud.opslag", "opslag:2"), true); setSetting("storage_limit:1", "0");
});

test("één melding uit de stille uren wijst naar die melding zelf, zodat je dezelfde uitleg krijgt", async () => {
  await vraag("PUT", "/api/meldingen/instellingen", { pauze: Date.now() + 36e5 }); meld(1, "kosten.budget", { titel: "Budget", link: "instellingen/kosten" });
  const id = db.prepare("SELECT id FROM meldingen").pluck().get();
  await vraag("PUT", "/api/meldingen/instellingen", { pauze: 0 }); meldRonde();
  assert.deepEqual(db.prepare("SELECT titel, link FROM meldingen WHERE soort = 'cloud.samenvatting'").all(), [{ titel: "Budget", link: `meldingen/${id}` }]);
});
