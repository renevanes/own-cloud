/** Een bankafschrift lezen: CAMT.053 (xml) of MT940, de twee soorten die elke Nederlandse bank geeft. Bedragen in centen; af is onder nul. */
// taal: niet vertalen
import crypto from "node:crypto";
import { ibanGoed, ibanSchoon } from "../facturen/rekenen.js";

export interface Afschrift { rekening: string; dag: string; bedrag: number; naam: string; iban: string; tekst: string }
export interface BankRegel extends Afschrift { id: string }

const heel = (s: string) => s.replace(/&(?:amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (m, d: string, h: string) => {
  if (!d && !h) return ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" } as Record<string, string>)[m.toLowerCase()];
  const n = d ? Number(d) : parseInt(h, 16); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " ";
});
const net = (s: string, max = 500) => s.replace(/\s+/g, " ").trim().slice(0, max);
const centen = (s: string) => { const m = /^(\d{1,12})(?:[.,](\d{0,2})\d*)?$/.exec(s.trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null; };
const echteDag = (s: string) => { const t = Date.parse(`${s}T00:00:00Z`); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; };

/** Alle stukken <naam>…</naam>, met of zonder naamruimte ervoor. Een element zit bij deze bestanden nooit in zichzelf. */
function stukken(xml: string, naam: string): string[] {
  const uit: string[] = [], open = new RegExp(`<(?:[\\w-]+:)?${naam}(?=[\\s>])[^>]*>`, "g"), dicht = new RegExp(`</(?:[\\w-]+:)?${naam}\\s*>`, "g");
  for (let m = open.exec(xml); m; m = open.exec(xml)) { dicht.lastIndex = open.lastIndex; const d = dicht.exec(xml); if (!d) break; uit.push(xml.slice(open.lastIndex, d.index)); open.lastIndex = dicht.lastIndex; }
  return uit;
}
const pad = (xml: string, ...namen: string[]) => namen.reduce<string | undefined>((x, n) => (x === undefined ? undefined : stukken(x, n)[0]), xml);
const waarde = (xml: string | undefined, ...namen: string[]) => (xml === undefined ? "" : heel(pad(xml, ...namen) ?? "").trim());

function leesCamt(xml: string): Afschrift[] {
  const uit: Afschrift[] = [];
  for (const s of [...stukken(xml, "Stmt"), ...stukken(xml, "Rpt")]) {
    const rekening = ibanSchoon(waarde(s, "Acct", "Id", "IBAN") || waarde(s, "Acct", "Id", "Othr", "Id"));
    for (const n of stukken(s, "Ntry")) {
      const munt = /<(?:[\w-]+:)?Amt[^>]*Ccy="([A-Z]{3})"/.exec(n)?.[1], totaal = centen(waarde(n, "Amt")), dag = (waarde(n, "BookgDt", "Dt") || waarde(n, "BookgDt", "DtTm") || waarde(n, "ValDt", "Dt")).slice(0, 10), kop = n.split(/<(?:[\w-]+:)?NtryDtls/)[0], bij = waarde(kop, "CdtDbtInd") === "CRDT";
      if (munt !== "EUR" || totaal === null || !echteDag(dag)) continue;
      const delen = stukken(n, "TxDtls"), eigen = delen.map((d) => centen(waarde(d, "Amt") || waarde(d, "AmtDtls", "TxAmt", "Amt"))), los = delen.length > 1 && eigen.every((b) => b !== null) && eigen.reduce<number>((a, b) => a + b!, 0) === totaal;
      for (const [i, d] of (los ? delen : [delen[0] ?? ""]).entries()) {
        const wie = pad(d, "RltdPties"), kant = bij ? "Dbtr" : "Cdtr", oms = [...stukken(d, "Ustrd").map(heel), waarde(d, "RmtInf", "Strd", "CdtrRefInf", "Ref"), waarde(d, "Refs", "EndToEndId").replace(/^NOTPROVIDED$/i, "")];
        const bedrag = los ? eigen[i]! : totaal, tekst = net(oms.filter(Boolean).join(" ")) || net(waarde(n, "AddtlNtryInf"));
        uit.push({ rekening, dag, bedrag: bij ? bedrag : -bedrag, naam: net(waarde(wie, kant, "Nm"), 140), iban: ibanSchoon(waarde(wie, `${kant}Acct`, "Id", "IBAN")), tekst });
      }
    }
  }
  return uit;
}

function leesMt940(s: string): Afschrift[] {
  const uit: Afschrift[] = []; let rekening = "", nu: Afschrift | null = null;
  // Velden beginnen met :61: aan het begin van een regel; alles tot het volgende veld hoort erbij.
  for (const m of s.replace(/\r/g, "").matchAll(/^:(\d{2}[A-Z]?):([\s\S]*?)(?=^:\d{2}[A-Z]?:|^-\}?|(?![\s\S]))/gm)) {
    const [, veld, inhoud] = m;
    if (veld === "25") rekening = ibanSchoon(inhoud.split("\n")[0]).replace(/EUR$/, "").replace(/^.*\//, "");
    else if (veld === "61") {
      const r = /^(\d{2})(\d{2})(\d{2})(\d{4})?(R?)([CD])[A-Z]?(\d+,\d{0,2})(.*)/.exec(inhoud), dag = r ? `20${r[1]}-${r[2]}-${r[3]}` : "", bedrag = r ? centen(r[7]) : null; nu = null;
      if (r && bedrag !== null && echteDag(dag)) uit.push((nu = { rekening, dag, bedrag: (r[6] === "C") !== (r[5] === "R") ? bedrag : -bedrag, naam: "", iban: "", tekst: "" }));
    } else if (veld === "86" && nu) {
      const t = inhoud.replace(/\n/g, ""), na = (code: string) => new RegExp(`/${code}/(.*?)(?=/(?:TRTP|IBAN|BIC|NAME|REMI|EREF|CNTP|CSID|MARF|BENM|ORDP|ISDT|PURP|SVCL|ULTD|ULTC|ORDC|CREF|ID|ADDR|RTRN|PREF)/|$)`).exec(t)?.[1] ?? "";
      const tegen = /\/CNTP\/([^/]*)\/([^/]*)\/([^/]*)/.exec(t), iban = ibanSchoon(tegen?.[1] || na("IBAN")) || (t.match(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g) ?? []).find((x) => ibanGoed(x)) || "";
      nu.iban = ibanGoed(iban) ? iban : ""; nu.naam = net(tegen?.[3] || na("NAME"), 140); nu.tekst = net(na("REMI").replace(/^(?:USTD|STRD)?\/+(?:CUR\/)?/, "") || t); nu = null;
    }
  }
  return uit;
}

/** Lees je een afschrift nog eens, of een dat deels hetzelfde is, dan krijgt elke regel hetzelfde nummer en komt er niets dubbel. */
export function leesAfschrift(inhoud: string): BankRegel[] {
  const regels = /<(?:[\w-]+:)?Document[\s>]/.test(inhoud) || /<(?:[\w-]+:)?Stmt[\s>]/.test(inhoud) ? leesCamt(inhoud) : /^:61:/m.test(inhoud) ? leesMt940(inhoud) : [], keer = new Map<string, number>();
  return regels.filter((r) => r.bedrag).map((r) => {
    const k = [r.rekening, r.dag, r.bedrag, r.iban, r.tekst].join("|"), n = (keer.get(k) ?? 0) + 1; keer.set(k, n);
    return { ...r, id: crypto.createHash("sha256").update(`${k}|${n}`).digest("hex").slice(0, 32) };
  });
}
