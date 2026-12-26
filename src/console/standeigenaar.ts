import { adminProof, BACKUP_ROUTE } from "../cluster/admin.js";
import { inlogbewijs } from "./mijncloud.js";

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
    const s = await lees("/api/cluster/status"), h = await lees("/api/health?fresh=1"), b = await lees("/api/bewaking"), o = await lees("/api/opslag");
    // De andere dataserver meet zijn eigen schijf; elke server antwoordt rechtstreeks op zijn eigen adres.
    const ander = (s?.nodes ?? []).find((n: any) => n.kind === "data" && !n.isLeader && n.status === "ready" && n.ipv4)?.ipv4, r = ander ? (await vraag(ander, host, "/api/opslag?vers=1", undefined, token).catch(() => null))?.json : null;
    return [`schijf van de reserve: ${JSON.stringify(r?.schijf ?? r ?? null)}`, ...regelsVanStand(s, h, b, o, nu)];
  } finally { await vraag(ip, host, "/api/logout", {}, token).catch(() => {}); }
}

const tijd = (ts: number) => new Date(ts).toISOString().slice(5, 19);
/** Dezelfde regels, ook als de stand met het pasje van GitHub is opgehaald (metpasje.ts). */
export function regelsVanStand(s: any, h: any, b: any, o: any, nu = Date.now()): string[] {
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
      ...(s?.events ?? []).map((e: any) => `${tijd(e.ts)} ${e.level === "info" ? "" : `${e.level} `}${e.message}${e.traag ? ` ${e.traag}` : ""}`),
    ];
}
