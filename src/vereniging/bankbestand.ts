// taal: niet vertalen (een bestand dat alleen de bank leest)
/** Het bestand voor een automatische incasso: SEPA pain.008.001.08, zoals elke Nederlandse bank het aanneemt. */
import type { Vereniging } from "./basis.js";
import type { Incasso } from "./incasso.js";

/** De bank kent alleen gewone letters, cijfers en een paar leestekens. */
export const sepaTekst = (s: string, max: number) => s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/[æÆ]/g, "ae").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ").replace(/\/{2,}/g, "/").replace(/\s+/g, " ").trim().replace(/^\/+|\/+$/g, "").trim().slice(0, max).trim() || "onbekend";
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), euro = (c: number) => (c / 100).toFixed(2);
export function pain008(v: Vereniging, i: Incasso, nu = new Date()): string {
  const g = v.gegevens, naam = xml(sepaTekst(g.tenaam || v.naam, 70)), T = (n: string, w: string) => `<${n}>${w}</${n}>`, som = euro(i.regels.reduce((n, r) => n + r.bedrag, 0)), tel = String(i.regels.length), geenBank = T("FinInstnId", T("Othr", T("Id", "NOTPROVIDED")));
  const tx = i.regels.map((r) => T("DrctDbtTxInf", T("PmtId", T("EndToEndId", xml(r.kenmerk.slice(0, 35)))) + `<InstdAmt Ccy="EUR">${euro(r.bedrag)}</InstdAmt>` + T("DrctDbtTx", T("MndtRltdInf", T("MndtId", xml(sepaTekst(r.mandaat, 35))) + T("DtOfSgntr", r.mandaatOp)))
    + T("DbtrAgt", geenBank) + T("Dbtr", T("Nm", xml(sepaTekst(r.naam, 70)))) + T("DbtrAcct", T("Id", T("IBAN", r.iban))) + T("RmtInf", T("Ustrd", xml(sepaTekst(r.tekst, 140)))))).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.08"><CstmrDrctDbtInitn>${T("GrpHdr", T("MsgId", i.kenmerk) + T("CreDtTm", nu.toISOString().slice(0, 19)) + T("NbOfTxs", tel) + T("CtrlSum", som) + T("InitgPty", T("Nm", naam)))}
<PmtInf>${T("PmtInfId", i.kenmerk)}${T("PmtMtd", "DD")}${T("BtchBookg", "true")}${T("NbOfTxs", tel)}${T("CtrlSum", som)}${T("PmtTpInf", T("SvcLvl", T("Cd", "SEPA")) + T("LclInstrm", T("Cd", "CORE")) + T("SeqTp", "RCUR"))}${T("ReqdColltnDt", i.dag)}${T("Cdtr", T("Nm", naam))}${T("CdtrAcct", T("Id", T("IBAN", g.iban)))}${T("CdtrAgt", geenBank)}${T("ChrgBr", "SLEV")}${T("CdtrSchmeId", T("Id", T("PrvtId", T("Othr", T("Id", g.incassant) + T("SchmeNm", T("Prtry", "SEPA"))))))}
${tx}
</PmtInf></CstmrDrctDbtInitn></Document>\n`;
}
