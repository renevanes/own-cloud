/**
 * Wie er meebeslist zonder zelf een server te zijn: je eigen opslag (cluster/opslagstem) of een telefoon (cluster/telefoon). De overzichten vragen het hier,
 * zodat ze allemaal hetzelfde zeggen. Heb je een derde server, dan is dat niet nodig en is het antwoord null.
 */
import { kandidaten, opslagAan } from "../cluster/opslagstem/leden.js";
import type { ClusterService } from "../cluster/service.js";
import { metTelefoon } from "../cluster/stemmers.js";
import { telefoons } from "../cluster/telefoon/leden.js";
import { opslagPlek } from "./opslagplek.js";
import { opslagGetuige, telefoonPlek, type Plek } from "./plekken.js";

export type Buitenstem = { wie: "opslag"; /** De naam van de opslag. */ opslag: string; stemt: boolean; plek: Plek } | { wie: "telefoon"; stemt: boolean; plek: Plek };

export function buitenstem(svc: ClusterService): Buitenstem | null {
  if ((!telefoons(svc).length && !opslagAan(svc)) || !metTelefoon(svc.raft.servers.map((m) => ({ ...m, voter: true })))) return null;
  const nu = svc.raft.stemtOpslag, telefoon = svc.raft.stemtTelefoon;
  // Stemt er nu niemand, dan wie dat hoort te doen: eerst de opslag, want die gaat ook voor bij het kiezen.
  const l = nu || telefoon || !opslagAan(svc) || svc.cfg.oefening ? [] : kandidaten(svc).filter((k) => !k.niet).sort((a, b) => Number(a.bijHoofd) - Number(b.bijHoofd));
  const naam = nu ?? l.find((k) => svc.opslagstemmen.bekend(k.opslag)?.goed !== false)?.opslag.name ?? null, s = svc.stores.find((x) => x.name === naam);
  if (s) return { wie: "opslag", opslag: s.name, stemt: !!nu, plek: opslagGetuige(opslagPlek(svc, s.config), !!nu) };
  return telefoon || telefoons(svc).length ? { wie: "telefoon", stemt: !!telefoon, plek: telefoonPlek(!!telefoon) } : null;
}

/** Voor Gezondheid. Een storing van een paar minuten is niets bijzonders: `stilH` telt vanaf dat je cloud het voor het eerst zag. */
let mis = 0;
export function opslagGezond(svc: ClusterService, nu = Date.now()): { stemt: boolean; stilH: number } | null {
  const b = buitenstem(svc);
  if (b?.wie !== "opslag") { mis = 0; return null; }
  mis = b.stemt ? 0 : mis || nu;
  return { stemt: b.stemt, stilH: mis ? (nu - mis) / 3600e3 : 0 };
}
