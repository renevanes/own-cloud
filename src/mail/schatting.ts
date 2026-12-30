import type { ImapFlow } from "imapflow";
import { connectGmail, gmailConfig, readStatus } from "../gmail/sync.js";
import { runtime } from "../cluster/runtime.js";
import { OWNER_ID } from "../users.js";
import { boundedWork, vrijeRuimte } from "../work.js";
import { connect, hasLogin, heleMappen, stand, type Bron } from "./kopie.js";
import { opgehaald } from "./telling.js";

/**
 * Hoeveel mail een andere periode oplevert, voordat iemand hem kiest. Het aantal klopt; de grootte is een schatting uit een
 * steekproef, want elk bericht nagaan duurt bij een groot postvak te lang. Er komt geen mail zelf over de lijn.
 */
export interface Schatting {
  mails: number; bytes: number;
  /** Wat er nog bij kan: op de server met de minste ruimte, want elke server bewaart alles, en binnen de ruimte van het account. */
  vrij: number;
  /** De server die `vrij` bepaalt. Weggelaten bij één server, of als de ruimte van het account minder is. */ server?: string;
  /** Servers die niet zeggen hoeveel er vrij is. Dan is nooit zeker of het past. */ onbekend?: string[];
}
const STEEKPROEF = 200;

/** Kan er op elke server met je gegevens nog zoveel bij? De kleinste telt. */
export async function plaats(): Promise<Pick<Schatting, "vrij" | "server" | "onbekend">> {
  const vrij = vrijeRuimte(OWNER_ID), servers = (await runtime.ruimtes()) ?? [];
  if (servers.length < 2) return { vrij };
  const onbekend = servers.filter((s) => !s.ruimte).map((s) => s.naam), [krapst] = servers.filter((s) => s.ruimte).sort((a, b) => a.ruimte!.vrij - b.ruimte!.vrij);
  return { ...(krapst && krapst.ruimte!.vrij <= vrij ? { vrij: krapst.ruimte!.vrij, server: krapst.naam } : { vrij }), ...(onbekend.length ? { onbekend } : {}) };
}

/** Het stuk dat er nog bij komt; null = niets. Is de vorige keuze al binnen, dan telt alleen wat ouder is. */
export function erbij(klaar: boolean, was: number | null, nieuw: number | null): { since: number | null; tot: number | null } | null {
  if (!klaar) return { since: nieuw, tot: null };
  return was === null || (nieuw !== null && nieuw >= was) ? null : { since: nieuw, tot: was };
}

async function meet(client: ImapFlow, paden: string[], stuk: { since: number | null; tot: number | null }) {
  const per = Math.max(10, Math.floor(STEEKPROEF / paden.length));
  let mails = 0, bytes = 0;
  for (const pad of paden) {
    const lock = await client.getMailboxLock(pad, { readOnly: true });
    try {
      if (!client.mailbox || !client.mailbox.exists) continue;
      const uids = (await client.search({ all: true, ...(stuk.since === null ? {} : { since: new Date(stuk.since) }), ...(stuk.tot === null ? {} : { before: new Date(stuk.tot) }) }, { uid: true })) || [];
      if (!uids.length) continue;
      const stap = Math.max(1, uids.length / per), proef = uids.filter((_, i) => Math.floor(i / stap) !== Math.floor((i - 1) / stap));
      let som = 0, n = 0;
      for await (const m of client.fetch(proef.join(","), { uid: true, size: true }, { uid: true })) { som += m.size ?? 0; n++; }
      mails += uids.length; bytes += n ? (som / n) * uids.length : 0;
    } finally { lock.release(); }
  }
  return { mails, bytes: Math.round(bytes) };
}

async function schat(stuk: ReturnType<typeof erbij>, verbind: () => Promise<ImapFlow>, paden: (client: ImapFlow) => Promise<string[]>): Promise<Schatting> {
  const ruimte = await plaats();
  if (!stuk) return { mails: 0, bytes: 0, ...ruimte };
  return boundedWork("schatting", 1, async () => {
    const client = await verbind();
    try { return { ...(await meet(client, await paden(client), stuk)), ...ruimte }; } finally { await client.logout().catch(() => client.close()); }
  }, 3);
}
/** Wil de aanbieder ons even niet, dan kloppen we hiervoor niet nog eens aan. */
const rust = (tot: number | null | undefined) => { if ((tot ?? 0) > Date.now()) throw Object.assign(new Error("Tellen lukt nu niet"), { statusCode: 409 }); };

export function schatGmail(address: string, password: string, k: { since: number | null; label: string }) {
  const c = gmailConfig(), zelfde = c.mode === "naast" && c.address === address;
  if (zelfde && c.password === password) rust(readStatus().pauseUntil);
  return schat(erbij(zelfde && c.scope.label === k.label && opgehaald("gmail"), c.scope.since, k.since), () => connectGmail(address, password), async (client) => {
    const all = (await client.list()).find((b) => b.specialUse === "\\All");
    return k.label ? [k.label] : all ? [all.path] : [];
  });
}

export function schatBron(b: Bron, k: { since: number | null; folder: string }) {
  if (!hasLogin(b)) throw Object.assign(new Error("Tellen lukt nu niet"), { statusCode: 409 });
  rust(stand(b.id).pauseUntil);
  return schat(erbij(b.folder === k.folder && opgehaald(b.id), b.since, k.since), () => connect(b), async (client) => (k.folder ? [k.folder] : heleMappen(b, await client.list()).map((f) => f.path)));
}
