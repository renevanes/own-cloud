/**
 * Een back-up die er al staat op slot zetten, met de sterke sleutel van de eigenaar en zonder dat die langs je cloud gaat. Twee dingen: je cloud krijgt een sleutel
 * waarmee hij in de back-up alleen iets kan toevoegen (../cluster/opslagmaken.ts), en waar de sleutel voor je servers ook bij de opslag kan, een eigen account dat
 * dat niet kan (eigenAccount in ../cluster/adapters/types.ts). Wie op een server inbreekt, kan de back-up dan niet wissen.
 *
 * Eerst staat alles klaar en is het geprobeerd, dan neemt je cloud het over, en pas daarna gaan de oude sleutels weg. Gaat er iets mis, dan blijft alles zoals het was.
 */
import { sleep } from "../cluster/adapters/http.js";
import { getAdapter } from "../cluster/adapters.js";
import type { BeperktAccount, ProviderAdapter } from "../cluster/adapters/types.js";
import { beheerUit, delenVan, voegSamen } from "../cluster/beheerstand.js";
import { zetOpSlot, type OpSlot } from "../cluster/opslagmaken.js";
import type { StoreConfig } from "../cluster/stores.js";
import { doorgaan } from "./bezig.js";
import { zonderSleutel } from "./sterk.js";
import { opslagBij } from "./opslagbij.js";
import type { AdminConfig } from "./vault.js";

/** Wat hier nog op slot kan: back-ups waar je cloud nog kan wissen, en of de sleutel van je servers daar nog bij kan. Een gedeeld account van een Dienst telt niet. */
export function open(c: AdminConfig): { a: ProviderAdapter; stores: StoreConfig[]; servers: boolean }[] {
  const per = new Map<string, StoreConfig[]>();
  for (const s of c.stores) if (s.type === "s3" && s.purpose === "backup") { const id = opslagBij(s) ?? ""; per.set(id, [...(per.get(id) ?? []), s]); }
  return [...per].flatMap(([id, l]) => {
    const a = getAdapter(id), f = c.providers[id] as Record<string, string> | undefined; if (!a?.storage?.maken?.opSlot) return [];
    // Wat nog niet af kwam: de vorige sleutel moet nog weg.
    const stores = l.flatMap((s) => { const oud = c.console.vorigeSleutels?.[s.name]; return oud ? [{ ...s, accessKey: oud }] : s.alleenToevoegen ? [] : [s]; }), servers = !!a.servers?.eigenAccount && !!f && !f.api && !a.servers.isEigenAccount?.(f);
    return stores.length || servers ? [{ a, stores, servers }] : [];
  });
}

export interface Bezig { aanbieder: string; naam: string; sinds: number; fout?: string; klaar?: boolean; /** Je servers kregen een eigen account: het token dat er stond kan weg. */ account?: boolean }
let nu: Bezig | null = null;
export const stand = () => nu;
export const vergeet = () => { if (nu?.fout || nu?.klaar) nu = null; };

/** De nieuwe sleutels klaarzetten en zelf proberen. Past `c` aan; `terug` maakt dat ook ongedaan. */
export async function maakKlaar(c: AdminConfig, x: ReturnType<typeof open>[number], velden: Record<string, string>, wachtMs?: number) {
  const { stores, providers } = c, sloten: OpSlot[] = []; let account: BeperktAccount | null = null;
  // De vorige sleutel gaat straks weg; een andere opslag moet dan wel door kunnen.
  for (const s of x.stores) { const o = stores.find((y) => y.accessKey === s.accessKey && !x.stores.some((z) => z.name === y.name)); if (o) throw new Error(`Je cloud gebruikt deze sleutel ook voor ${o.name}. Geef die eerst een eigen sleutel. Er is niets veranderd.`); }
  const terug = async () => { Object.assign(c, { stores, providers }); await Promise.all([...sloten.map((s) => s.terug()), account?.terug()].map((p) => Promise.resolve(p).catch(() => {}))); };
  try {
    for (const s of x.stores) sloten.push(await zetOpSlot(x.a, velden, s, { wachtMs }));
    if (x.servers) account = await x.a.servers!.eigenAccount!(velden, { cluster: c.cluster, wachtMs });
  } catch (e) { await terug(); throw e; }
  c.stores = stores.map((s) => sloten.find((o) => o.store.name === s.name)?.store ?? s);
  if (account) { const { token: _t, ...rest } = providers[x.a.id] as Record<string, string>; c.providers = { ...providers, [x.a.id]: { ...rest, ...account.velden } as never }; }
  return { terug, klaar: async () => { for (const s of sloten) await s.klaar(); await account?.klaar(); } };
}

/** Begint, en komt meteen terug. `doorgeven` stuurt het naar je cloud en zegt of die alles heeft. `bewaar` krijgt wat er in de kluis verandert. */
export function begin(van: AdminConfig, id: string, velden: Record<string, string>, k: { doorgeven: (c: AdminConfig) => Promise<boolean>; bewaar: (zet: (d: AdminConfig) => void) => void }, wachtMs = 5000): Promise<void> {
  if (nu && !nu.fout && !nu.klaar) throw new Error("Beheer is al bezig. Wacht tot dat klaar is.");
  const c = JSON.parse(JSON.stringify(van)) as AdminConfig, x = open(c).find((y) => y.a.id === id), toen = delenVan(beheerUit(c)); if (!x) throw new Error("Hier staat alles al op slot.");
  const b: Bezig = nu = { aanbieder: id, naam: x.a.name, sinds: Date.now() };
  return doorgaan(async () => {
    // Antwoordt je cloud niet, dan is er nog niets gemaakt.
    if (c.console.done && !(await k.doorgeven(c).catch(() => false))) throw new Error("Je cloud geeft nu geen antwoord. Er is niets veranderd. Probeer het als hij weer draait.");
    const w = await maakKlaar(c, x, velden, wachtMs);
    // Tot de vorige sleutels echt weg zijn, onthoudt Beheer welke dat waren. Zo kan het later alsnog.
    const vorige = (d: AdminConfig, weg?: boolean) => { const l = { ...d.console.vorigeSleutels }; for (const s of x.stores) if (weg) delete l[s.name]; else l[s.name] = s.accessKey!; if (Object.keys(l).length) d.console.vorigeSleutels = l; else delete d.console.vorigeSleutels; };
    k.bewaar((d) => vorige(d));
    if (c.console.done && !(await geef(() => k.doorgeven(c), wachtMs))) {
      // Misschien heeft je cloud het toch: dan mag geen van de twee sleutels weg.
      throw new Error("Je cloud gaf geen antwoord toen alles klaarstond. Je back-up werkt gewoon door. Probeer het over een paar minuten opnieuw.");
    }
    // Intussen kan er in de kluis iets anders veranderd zijn: dat blijft staan.
    k.bewaar((d) => { Object.assign(d, voegSamen(toen, d, c)); if (c.console.gelijk) d.console.gelijk = c.console.gelijk; });
    // Vanaf hier werkt het. Lukt intrekken niet, dan zeggen we dat, want dan kan de oude sleutel nog wissen.
    try { await w.klaar(); } catch { throw new Error(`Je cloud heeft een nieuwe sleutel, maar de vorige intrekken lukte niet. Probeer het over een paar minuten opnieuw.`); }
    k.bewaar((d) => vorige(d, true));
    b.klaar = true; b.account = x.servers;
  }).catch((e: Error) => { b.fout = zonderSleutel(velden, e.message); });
}
/** Een paar keer: het kan ook net een drukke tel zijn. */
async function geef(doe: () => Promise<boolean>, wachtMs: number) {
  for (let i = 1; ; i++) { if (await doe().catch(() => false)) return true; if (i >= 4) return false; await sleep(wachtMs); }
}
