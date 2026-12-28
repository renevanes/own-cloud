/** 'servers-bijwerken': rechtstreeks, één voor één, en nooit een server terwijl geen andere alles heeft. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serversBijwerken } from "../src/console/serversbijwerken.js";

const pin = (r: string) => `${r.replace(/:[^/:]+$/, "")}@sha256:${"a".repeat(64)}`;

/** Twee dataservers en een extra stem; de server in Frankfurt leidt. */
function cloud() {
  const st = { leider: "fra" as string | null, achter: 0, goed: true, blijftWeg: false, versie: { ams: "1.257", fra: "1.257", hel: "1.258" } as Record<string, string>, result: {} as Record<string, unknown>, volgorde: [] as string[], log: [] as string[] };
  const members = ["ams", "fra", "hel"].map((id) => ({ id, kind: id === "hel" ? "witness" : "data", clusterUrl: `http://${id}`, voter: true }));
  const o: any = {
    c: { image: { ref: "ghcr.io/rene/eigen-cloud:latest", caddyRef: "ghcr.io/rene/eigen-caddy:latest" } }, log: (s: string) => st.log.push(s), wachtMs: 5, maxWachtMs: 300, rustMs: 10,
    met: { stand: async () => ({ leaderUrl: st.leider && `http://${st.leider}`, live: null }) },
    zoek: async (r: string) => ({ pinned: pin(r), version: "1.265" }),
    bericht: async (url: string, m: any) => {
      const id = url.slice(7);
      if (m.type === "status") { assert.equal(id, st.leider); return { id, role: "leader", lastSeq: 5000, members, peers: Object.fromEntries(members.filter((x) => x.id !== id).map((x) => [x.id, { ackSeq: x.kind === "data" ? 5000 - st.achter : 0, lastContact: Date.now() }])) }; }
      if (m.type === "nodeInfo") return { version: st.versie[id], updater: true, result: st.result[id] ?? null };
      assert.deepEqual([m.type, m.app, m.caddy, m.version], ["applyUpdate", pin("ghcr.io/rene/eigen-cloud:x"), pin("ghcr.io/rene/eigen-caddy:x"), "1.265"]);
      st.volgorde.push(id);
      if (st.goed) st.versie[id] = m.version;
      st.result[id] = { id: m.id, ok: st.goed, rolledBack: !st.goed, error: st.goed ? null : "kwam niet gezond op" };
      if (st.blijftWeg) st.achter = 9000;
      if (id === st.leider && st.goed) st.leider = "ams";
      return { ok: true };
    },
  };
  return { st, o };
}

test("eerst de reserve, dan wie leidt; de extra stem volgt later met het gewone bijwerken", async () => {
  const { st, o } = cloud();
  assert.deepEqual(await serversBijwerken(o), { ok: true, versie: "1.265" });
  assert.deepEqual(st.volgorde, ["ams", "fra"]); assert.equal(st.versie.hel, "1.258");
  assert.ok(!/ams|fra|http/.test(st.log.join(" ")), "geen namen of adressen in het logboek");
  await serversBijwerken(o); assert.equal(st.volgorde.length, 2, "nog een keer: niets te doen");
});

test("heeft de reserve niet alles, of is er niemand die leidt, dan verandert er niets", async () => {
  const { st, o } = cloud();
  st.achter = 400; await assert.rejects(serversBijwerken(o), /hebben nu alles; er is niets veranderd/);
  st.achter = 0; st.leider = null; await assert.rejects(serversBijwerken(o), /antwoordt nu niet; er is niets veranderd/);
  assert.deepEqual(st.volgorde, []);
});

test("gaat het bij de eerste mis, dan blijft de server die leidt zoals hij is", async () => {
  const { st, o } = cloud(); st.goed = false;
  await assert.rejects(serversBijwerken(o), /kwam niet gezond op\. De vorige versie draait daar weer/); assert.deepEqual(st.volgorde, ["ams"]);
  const twee = cloud(); twee.st.blijftWeg = true;
  await assert.rejects(serversBijwerken(twee.o), /niet alle servers weer helemaal mee/); assert.deepEqual(twee.st.volgorde, ["ams"], "komt de reserve niet bij, dan geen tweede server");
});

test("is er maar één server met gegevens, dan gaat die op zijn plek bij, na een verse back-up", async () => {
  const { st, o } = cloud(), bericht = o.bericht;
  o.bericht = async (url: string, m: any) => { const r = await bericht(url, m); return m.type === "status" ? { ...r, members: r.members.filter((x: any) => x.id !== "ams") } : r; };
  o.met.opdracht = async () => ({ ok: false });
  await assert.rejects(serversBijwerken({ ...o, stores: [] }), /verse volledige back-up lukte niet/); assert.deepEqual(st.volgorde, []);
});
