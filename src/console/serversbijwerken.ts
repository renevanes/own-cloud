import crypto from "node:crypto";
import { sleep } from "../cluster/adapters/http.js";
import { keysFor, type ClusterConfig, type Member } from "../cluster/config.js";
import type { ObjectStore } from "../cluster/stores.js";
import { rpc } from "../cluster/transport.js";
import { resolveImage, type NodeInfo } from "../cluster/updates.js";
import { compareVersions } from "../version.js";
import { hoofdBijwerken, nieuwsteUitgave, type Bericht } from "./hoofdbijwerken.js";
import type { Overleg } from "./versebackup.js";

interface Stand { id: string; role: string; lastSeq: number; members: Member[]; peers: Record<string, { ackSeq: number; lastContact: number }> }

/**
 * 'servers-bijwerken': de dataservers krijgen één voor één rechtstreeks de nieuwste versie. Voor als je cloud zijn eigen bijwerken niet afmaakt,
 * bijvoorbeeld omdat juist de versie die draait dat ophoudt. Een verse back-up kan die versie dan vaak ook niet maken. In plaats daarvan moet er
 * een andere dataserver zijn die alles heeft: hij gaat alleen door als die helemaal bij is, eerst de reserve en als laatste de server die leidt.
 * Is er maar één dataserver, dan gaat het zoals bij 'hoofd-bijwerken'.
 * De extra stem (zonder gegevens) volgt daarna met het gewone bijwerken. Er staat nooit een adres in het logboek.
 */
export async function serversBijwerken(o: {
  c: ClusterConfig; met: Overleg; /** Alleen nodig zonder reserve: daar komt eerst de back-up. */ stores?: ObjectStore[]; zoek?: typeof resolveImage; bericht?: Bericht; log(s: string): void; wachtMs: number; maxWachtMs: number; /** Zo lang moet alles weer goed gaan voordat de volgende aan de beurt is. */ rustMs?: number;
}): Promise<{ ok: boolean; versie: string }> {
  const bericht: Bericht = o.bericht ?? ((url, m) => rpc(keysFor(o.c).cluster, url, m, 5000));
  const { app, caddy } = await nieuwsteUitgave(o.c, o.zoek ?? resolveImage), nieuw = app.version!;
  const info = (m: Member) => bericht(m.clusterUrl, { type: "nodeInfo" }).then((i) => i as NodeInfo, () => null);
  /** Wie leidt, en welke dataservers alles hebben. `null`: nu even niemand. */
  const kijk = async () => {
    const { leaderUrl } = await o.met.stand(o.c).catch(() => ({ leaderUrl: null }));
    const s = leaderUrl ? await bericht(leaderUrl, { type: "status" }).then((x) => x as Stand, () => null) : null;
    if (s?.role !== "leader") return null;
    // Er komt steeds iets bij: een paar wijzigingen achter is hetzelfde als bij.
    const bij = (m: Member) => m.id === s.id || (s.peers[m.id]?.ackSeq ?? 0) >= s.lastSeq - 20;
    const data = s.members.filter((m) => m.kind === "data");
    return { leider: s.id, data, bij: data.filter(bij).map((m) => m.id) };
  };
  const eerst = await kijk();
  if (!eerst) throw new Error("Je hoofdcloud antwoordt nu niet; er is niets veranderd");
  if (eerst.data.length < 2) {
    // Zonder reserve is er niemand die alles ook heeft: dan alleen na een verse back-up, en is je cloud even weg.
    o.log("  Er is geen reserve; je hoofdcloud wordt op zijn plek bijgewerkt");
    return hoofdBijwerken({ ...o, stores: o.stores ?? [] });
  }
  const naam = (id: string, leider: string) => (id === leider ? "De server die nu leidt" : "De reserve");
  const gehad = new Set<string>();
  for (;;) {
    // Pas verder als alles een poosje achter elkaar goed gaat.
    let stand = await kijk(), goed = 0;
    for (const eind = Date.now() + o.maxWachtMs; ; await sleep(o.wachtMs), stand = await kijk()) {
      const heel = !!stand && stand.bij.length === stand.data.length && (await Promise.all(stand.data.map(info))).every(Boolean);
      if (!heel) goed = 0; else goed ||= Date.now();
      if (goed && (!gehad.size || Date.now() - goed >= (o.rustMs ?? 60_000))) break;
      if (Date.now() > eind) throw new Error(gehad.size ? "Na het bijwerken deden niet alle servers weer helemaal mee. De rest blijft op zijn versie. Kies 'status'." : "Niet alle dataservers hebben nu alles; er is niets veranderd");
    }
    const { leider, data } = stand!;
    const versies = new Map(await Promise.all(data.map(async (m) => [m.id, await info(m)] as const)));
    const beurt = [...data].sort((a, b) => Number(a.id === leider) - Number(b.id === leider)).find((m) => compareVersions(versies.get(m.id)?.version, nieuw) === -1);
    if (!beurt) { o.log(`✓ Alle servers met je gegevens draaien versie ${nieuw}`); return { ok: true, versie: nieuw }; }
    if (gehad.has(beurt.id)) throw new Error("Een server draait na het bijwerken nog de oude versie. Kies 'status'.");
    const was = versies.get(beurt.id)!;
    if (!was.updater) throw new Error(`${naam(beurt.id, leider)} kan zichzelf niet bijwerken; hij blijft zoals hij is`);
    gehad.add(beurt.id);
    const id = `${nieuw}-rechtstreeks-${crypto.randomBytes(4).toString("hex")}`;
    await bericht(beurt.clusterUrl, { type: "applyUpdate", id, app: app.pinned, caddy: caddy?.pinned ?? null, version: nieuw, saveApp: null, saveCaddy: null });
    o.log(`  ${naam(beurt.id, leider)} gaat van versie ${was.version} naar ${nieuw}${beurt.id === leider ? "; een andere neemt het over" : ""}`);
    for (const eind = Date.now() + o.maxWachtMs; ; await sleep(o.wachtMs)) {
      const i = await info(beurt);
      if (i?.result?.id === id) {
        if (!i.result.ok) throw new Error(`Bijwerken lukte niet: ${i.result.error}. ${i.result.rolledBack ? "De vorige versie draait daar weer." : "Daar is niets veranderd."} De rest blijft op zijn versie.`);
        o.log(`✓ Hij draait versie ${i.version}`);
        break;
      }
      if (Date.now() > eind) throw new Error("De server meldde zich niet op tijd terug. De rest blijft op zijn versie. Kies 'status'.");
    }
  }
}
