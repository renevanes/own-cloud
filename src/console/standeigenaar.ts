import { adminProof, BACKUP_ROUTE } from "../cluster/admin.js";
import { inlogbewijs } from "./mijncloud-basis.js";

/** Bij "status" met een leessleutel: hoe elke server ervoor staat en wat er gebeurde. Alleen lezen; scripts/mijn-cloud.ts versleutelt het. */
type Vraag = (ip: string, host: string, pad: string, body?: unknown, token?: string, bewijs?: string) => Promise<{ status: number; json: any }>;

export async function standVoorEigenaar(vraag: Vraag, ip: string, host: string, wachtwoord: string, masterKey: string, nu = Date.now(), rechtstreeks?: () => Promise<any>): Promise<string[]> {
  const a = await vraag(ip, host, "/api/login", { password: wachtwoord }, undefined, inlogbewijs(masterKey)).catch(() => null), token = a?.json?.token as string | undefined;
  /** Wat de leider over de clusterpoort vertelt; dat werkt ook als inloggen niet lukt. */
  const uitleg = (l: any): string[] => !l?.leader ? ["leider: geen antwoord over de clusterpoort"] : [
    `laatste volledige back-up ${l.lastSnapshotAt ? tijd(l.lastSnapshotAt) : "onbekend"}`,
    ...l.nodes.filter((n: any) => n.status !== "removed").map((n: any) => `${n.id}: ${n.size}, contact ${n.lastContact ? `${Math.round((nu - n.lastContact) / 1000)} s geleden` : "nog niet"}`),
    ...(l.jobs ?? []).map((j: any) => `taak ${tijd(j.created)} ${j.type} ${j.status}${j.error ? ` ${j.error}` : ""}`),
    `bijwerken: ${JSON.stringify(l.update ?? null).slice(0, 900)}`,
    ...(l.events ?? []).map((e: any) => `${tijd(e.ts)} ${e.level === "info" ? "" : `${e.level} `}${e.message}`),
  ];
  if (!token) {
    // Zonder inloggen: alleen wie leidt en wie bij is, ondertekend met de hoofdsleutel. Zonder id verandert dat niets.
    const hoofd = {}, s = await vraag(ip, host, BACKUP_ROUTE, { hoofd, proof: adminProof(masterKey, { hoofd }) }).catch(() => null);
    return [`Inloggen met CLOUD_WACHTWOORD lukt niet (${a?.status ?? "geen antwoord"}: ${a?.json?.error ?? ""})`, `leidt: ${s?.json?.hoofd ?? `onbekend (${s?.status})`}`,
      ...(s?.json?.servers ?? []).map((n: any) => `${n.id} ${n.kind}: ${n.status}, ${n.kind === "witness" ? "getuige" : n.bij ? "helemaal bij" : "niet bij"}`), ...uitleg(await rechtstreeks?.().catch(() => null))];
  }
  try {
    const lees = async (pad: string) => (await vraag(ip, host, pad, undefined, token).catch(() => null))?.json;
    const s = await lees("/api/cluster/status"), h = await lees("/api/health?fresh=1"), b = await lees("/api/bewaking"), o = await lees("/api/opslag"), l = await lees("/api/centraallog?aantal=150");
    if (!l?.meelezen) return ["meelezen staat uit"];
    const servers = await lees("/api/opslag/servers"), zoek = async (wat: string, aantal = 200) => ((await lees(`/api/centraallog?aantal=${aantal}&zoek=${encodeURIComponent(wat)}`))?.regels ?? []) as any[];
    const kort = (r: any, n: number) => `${tijd(r.tot)} ${r.keer > 1 ? `${r.keer}x ` : ""}${r.waar ?? ""}: ${r.tekst}`.slice(0, n);
    return [
      ...(s?.nodes ?? []).filter((n: any) => n.status !== "removed").map((n: any) => `NODE ${n.id} ${n.place} ${n.kind} ${n.size} gemaakt ${new Date(n.created).toISOString()} gewijzigd ${new Date(n.updated).toISOString()}`),
      ...(servers?.servers ?? []).map((x: any) => `SERVER ${x.id} ${JSON.stringify({ ruimte: x.ruimte, groei: x.stand?.groei, oud: x.stand?.oud, gemeten: x.stand?.schijf?.gemeten, delen: x.stand?.schijf?.delen })}`),
      ...(h?.checks ?? []).filter((c: any) => /disk|ruimte/.test(c.id)).map((c: any) => `CHECK ${c.status} ${c.id}: ${c.detail}`.slice(0, 300)),
      ...(await zoek("GB vrij")).map((r) => `VRIJ ${kort(r, 170)}`),
      ...(await zoek("schone schijf", 40)).map((r) => `SCHOON ${kort(r, 220)}`),
      ...(await zoek("oude schijf", 20)).map((r) => `OUD ${kort(r, 220)}`),
      ...(await zoek("thread_key, folder", 100)).filter((r) => /traag/.test(r.tekst)).map((r) => `LIJST ${kort(r, 60)}`),
    ];
  } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
}

const tijd = (ts: number) => new Date(ts).toISOString().slice(5, 19);
const logregel = (r: any) => `${tijd(r.tot)} ${r.niveau === "info" ? "" : `${r.niveau} `}${r.waar ? `[${r.waar}] ` : ""}${r.keer > 1 ? `${r.keer}x sinds ${tijd(r.at)} ` : ""}${r.tekst}${r.niveau === "info" || !r.detail ? "" : ` | ${r.detail.split("\n").slice(1, 4).map((x: string) => x.trim()).join(" | ")}`}`.slice(0, 400);
/** Dezelfde regels, ook als de stand met het pasje van GitHub is opgehaald (metpasje.ts). */
export function regelsVanStand(s: any, h: any, b: any, o: any, l: any = null, t: any = null, nu = Date.now()): string[] {
    return [
      `nu ${tijd(nu)}, stand ${s?.lastSeq}, ronde ${s?.term}`,
      ...(s?.nodes ?? []).filter((n: any) => n.status !== "removed").map((n: any) => `${n.place} ${n.id}: ${n.status}${n.isLeader ? ", leidt" : ""}, versie ${s.update?.nodes?.[n.id]?.version ?? "?"}, contact ${n.lastContact ? `${Math.round((nu - n.lastContact) / 1000)} s geleden` : "nog niet"}, achter ${n.lag ?? "?"}`),
      ...(s?.stores ?? []).map((x: any) => `opslag ${x.name}: ${x.uploadedSeq == null ? "?" : s.lastSeq - x.uploadedSeq} achter`),
      // Percentages van de server die toen leidde; schijven zijn niet overal even groot.
      // Waar de ruimte op de server die nu leidt heen gaat, in MB; geen namen van bestanden.
      `ruimte: ${(o?.delen ?? []).map((d: any) => `${d.id} ${Math.round(d.bytes / 1e6)}`).join(", ")}; schijf ${JSON.stringify(o?.schijf ?? null)}`,
      `belasting nu: ${JSON.stringify(b?.nu ?? null)}`,
      ...(b?.dagen ?? []).slice(-7).map((d: any) => `dag ${d.dag}: schijf ${d.schijf ?? "?"}%, geheugen ${d.memMax}% op de piek, processor ${d.cpuMax}% op de piek`),
      ...(h?.checks ?? []).filter((c: any) => c.status === "fail" || c.status === "warn").map((c: any) => `${c.status} ${c.id}: ${c.title}. ${c.detail}`),
      ...(s?.jobs ?? []).slice(0, 8).map((j: any) => `taak ${tijd(j.created)}-${tijd(j.updated)} ${j.type} ${j.status}${j.error ? ` ${j.error}` : ""}`),
      ...(t?.doelen ?? []).map((d: any) => `back-uptest ${d.id}: ${d.stand}, gelukt ${d.gelukt ? tijd(d.gelukt) : "nog niet"}, volgende ${d.volgende ? tijd(d.volgende) : d.volgende === 0 ? "zo meteen" : "?"}${d.plekken?.length ? ` (${d.plekken.map((p: any) => `${p.naam} ${p.stand ?? "nog niet"}`).join(", ")})` : ""}`),
      // De oefening op tijdelijke servers: waar hij is, of waarom hij niet kan beginnen (cluster/oefening/regie.ts).
      ...(t?.ramp ? [`oefening: ${t.ramp.bezig ? `bezig met ${t.ramp.bezig.fase}${t.ramp.bezig.fase === "opruimen" ? "" : ` ${t.ramp.bezig.stap ?? ""} ${t.ramp.bezig.gedaan ?? "?"}/${t.ramp.bezig.van ?? "?"}`}, sinds ${tijd(t.ramp.bezig.begin)}, uiterlijk ${tijd(t.ramp.bezig.tot)} in ${t.ramp.bezig.plek}` : t.ramp.waarom ? `kan nu niet: ${t.ramp.waarom}` : `kan beginnen in ${t.ramp.plek}`}, prijs ${t.ramp.prijs ?? "?"}, grens ${t.ramp.grens} euro`] : []),
      ...(t?.tests ?? []).filter((x: any) => x.oefening).slice(0, 2).map((x: any) => `oefening ${tijd(x.at)}: ${x.uit} ${JSON.stringify(x.oefening)} ${x.plekken?.map((p: any) => [p.naam, p.reden, p.melding, p.reden === "bestanden" && JSON.stringify({ totaal: p.totaal, mist: p.mist, stuk: p.stuk, stil: p.stil, nagekeken: p.nagekeken, fouten: p.fouten })].filter(Boolean).join(" ")).join(", ")}`),
      // De oefening met een proefcloud die van aanbieder wisselt (cluster/oefening/overstap.ts).
      ...(t?.overstap ? [`overstap: ${t.overstap.bezig ? `bezig met ${t.overstap.bezig.fase} ${t.overstap.bezig.nr}, sinds ${tijd(t.overstap.bezig.begin)}` : t.overstap.waarom ? `kan nu niet: ${t.overstap.waarom}` : `kan beginnen`}, langs ${(t.overstap.plekken ?? []).join(", ")}, prijs ${t.overstap.prijs ?? "?"}, volgende ${t.overstap.volgende ? tijd(t.overstap.volgende) : t.overstap.volgende === 0 ? "zo meteen" : "?"}`] : []),
      ...(t?.overstap?.laatst ? [`overstap ${tijd(t.overstap.laatst.at)}: ${JSON.stringify({ ...t.overstap.laatst, at: undefined })}`] : []),
      // Het centrale logboek (src/centraallog), of zonder dat alleen wat de cloud zelf meldde.
      ...(l?.regels?.length ? l.regels.map(logregel)
        : (s?.events ?? []).map((e: any) => `${tijd(e.ts)} ${e.level === "info" ? "" : `${e.level} `}${e.message}${e.traag ? ` ${e.traag}` : ""}`)),
    ];
}
