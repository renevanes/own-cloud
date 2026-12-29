/** Je cloud draait ergens anders verder: Beheer zegt welk adres er bij je domein moet staan, of je cloud houdt dat voortaan zelf bij (src/console/adreswijzer.ts, koppelen.ts). */
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { fakeUpstream } from "./helpers/broker-fakes.js";
import { dnsAnswer, initialState } from "./helpers/fake-nodig.js";
import { adreswijzer } from "../src/console/adreswijzer.js";
import { koppelaar } from "../src/console/koppelen.js";

const st = initialState(), up = fakeUpstream(); let stuk = false, gevraagd = 0;
const doh = http.createServer((q, r) => { gevraagd++; if (stuk) { r.writeHead(500); return r.end(); } r.writeHead(200, { "content-type": "application/dns-message" }); r.end(dnsAnswer(Buffer.from(new URL(q.url!, "http://x").searchParams.get("dns")!, "base64url"), st)); });
before(async () => {
  await new Promise<void>((ok) => doh.listen(0, "127.0.0.1", ok));
  process.env.EIGEN_DOH_URLS = `http://127.0.0.1:${(doh.address() as { port: number }).port}/`; process.env.EIGEN_DESEC_URL = `http://127.0.0.1:${await up.listening}/desec`;
});
after(async () => { doh.close(); await up.close(); delete process.env.EIGEN_DOH_URLS; delete process.env.EIGEN_DESEC_URL; });
const staat = (A: string[], AAAA: string[] = []) => st.dns.set("cloud.mijn.jansen.test", { A, AAAA } as never);

test("een ander adres dan je domein zegt: wat erbij moet en wat er weg moet", async () => {
  const c = { domain: "mijn.jansen.test", dns: [] }, server = (ipv4: string | null, x = {}) => ({ kind: "data", status: "ready", ipv4, ipv6: null as string | null, ...x });
  let nu = 1e12; const kijk = (servers: object[], anders = c) => adreswijzer(anders as never, servers as never, (nu += 3_600_000));
  const namen = ["cloud.mijn.jansen.test", "mail.mijn.jansen.test"];
  staat(["198.51.100.7", "198.51.100.8"]);
  assert.deepEqual(await kijk([server("203.0.113.5")]), { namen, moet: ["203.0.113.5"], weg: ["198.51.100.7", "198.51.100.8"] });
  st.dns.delete("cloud.mijn.jansen.test"); assert.deepEqual(await kijk([server("203.0.113.5")]), { namen, moet: ["203.0.113.5"], weg: [] }, "er staat nog niets");
  // Eén van de twee servers is genoeg; een server die nog niet klaar is hoort er wel bij, maar je hoeft er niet heen te wijzen.
  staat(["203.0.113.5"]); assert.equal(await kijk([server("203.0.113.5"), server("203.0.113.6")]), null);
  staat(["203.0.113.5", "203.0.113.6"]); assert.equal(await kijk([server("203.0.113.5"), server("203.0.113.6", { status: "down" })]), null);
  staat(["203.0.113.5", "198.51.100.7"]); assert.deepEqual((await kijk([server("203.0.113.5")]))?.weg, ["198.51.100.7"], "de helft van je bezoek komt nog bij de oude uit");
  // Een oud IPv6-adres telt ook mee, behalve als de cloud niet zegt welke hij heeft.
  staat(["203.0.113.5"], ["2001:db8::7"]); assert.deepEqual((await kijk([server("203.0.113.5")]))?.weg, ["2001:db8::7"]);
  assert.equal(await kijk([server("203.0.113.5", { ipv6: "2001:DB8::7" })]), null); assert.equal(await kijk([server("203.0.113.5", { ipv6: undefined })]), null);
  // Niets te zeggen: de cloud doet het zelf, hij draait thuis, of er is geen antwoord.
  staat(["198.51.100.7"]); assert.equal(await kijk([server("203.0.113.5")], { ...c, dns: [{ type: "desec" }] } as never), null);
  assert.equal(await kijk([server("192.168.1.10"), server(null)]), null); assert.equal(await kijk([{ kind: "witness", status: "ready", ipv4: "203.0.113.9" }]), null); assert.equal(await adreswijzer(c as never, undefined), null);
  stuk = true; assert.equal(await kijk([server("203.0.113.5")]), null); stuk = false;
  // Hij vraagt het niet bij elke blik op het scherm opnieuw, en ziet binnen een halve minuut dat het klopt.
  assert.ok(await adreswijzer(c as never, [server("203.0.113.5")] as never, nu += 3_600_000)); const n = gevraagd;
  staat(["203.0.113.5"]); assert.ok(await adreswijzer(c as never, [server("203.0.113.5")] as never, nu + 5000)); assert.equal(gevraagd, n);
  assert.equal(await adreswijzer(c as never, [server("203.0.113.5")] as never, nu + 30_000), null);
});

test("je cloud houdt alleen het adres bij: een sleutel die niet meer kan, en je regels voor mail blijven van jou", async () => {
  up.desecAccount("van-de-eigenaar", "rene"); const c = { domain: "mijn.jansen.test", dns: [] as any[], providers: {}, stores: [], console: {} as any };
  let bewaard = 0; const { configureDns } = koppelaar({ cfg: () => c, save: () => { bewaard++; }, storeOffers: () => [], serverOffers: () => [], dnsOffers: () => [] } as never);
  const r = await configureDns(c as never, "desec", "van-de-eigenaar", undefined, true); assert.equal(r.ok, true); assert.equal(bewaard, 1);
  assert.deepEqual(c.dns.map(({ token: _, ...x }) => x), [{ type: "desec", name: "desec", zone: "mijn.jansen.test", alleenAdressen: true }]); assert.equal(c.console.dnsMode, "desec");
  const token = c.dns[0].token; assert.notEqual(token, "van-de-eigenaar"); const t = up.st.desec.tokens.get(token)!;
  assert.deepEqual([t.perm_manage_tokens, t.perm_create_domain, t.perm_delete_domain], [false, false, false]);
  assert.deepEqual(t.policies.map((p) => [p.domain, p.subname, p.type, p.perm_write]), [[null, null, null, false], ...["cloud", "mail"].flatMap((s) => ["A", "AAAA"].map((x) => ["mijn.jansen.test", s, x, true]))]);
  // Nog eens opslaan zonder iets in te vullen: dezelfde sleutel. Ook de mail erbij kan daarmee niet, en dat zegt hij.
  await configureDns(c as never, "desec", "", undefined, true); assert.equal(c.dns[0].token, token);
  await assert.rejects(configureDns(c as never, "desec", ""), /alleen het adres wijzigen/); assert.equal(c.dns[0].alleenAdressen, true);
  // Een tweede aanbieder die het adres ook bijhoudt, blijft.
  c.dns.push({ type: "ovh", name: "ovh", zone: "mijn.jansen.test", alleenAdressen: true }); await configureDns(c as never, "desec", "", undefined, true); assert.deepEqual(c.dns.map((d) => d.type), ["desec", "ovh"]);
  // Een token dat zelf geen tokens mag maken werkt ook; dan gebruikt je cloud dat.
  up.st.desec.tokens.get("van-de-eigenaar")!.perm_manage_tokens = false; await configureDns(c as never, "desec", "van-de-eigenaar", undefined, true); assert.equal(c.dns[0].token, "van-de-eigenaar");
  // Alles laten doen: dan zonder die grens, en alleen bij deze aanbieder.
  await configureDns(c as never, "desec", "van-de-eigenaar"); assert.deepEqual(c.dns, [{ type: "desec", name: "desec", token: "van-de-eigenaar", zone: "mijn.jansen.test" }]);
});
