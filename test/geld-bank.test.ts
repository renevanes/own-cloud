/** Bankafschriften lezen: CAMT.053 en MT940 zoals de Nederlandse banken ze geven, met nagemaakte gegevens. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leesAfschrift } from "../src/geld/bank.js";

export const camt = (regels: string, ns = "") => `<?xml version="1.0"?><${ns}Document xmlns${ns ? ":" + ns.slice(0, -1) : ""}="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><${ns}BkToCstmrStmt><${ns}Stmt><${ns}Acct><${ns}Id><${ns}IBAN>NL20INGB0001234567</${ns}IBAN></${ns}Id></${ns}Acct>${regels}</${ns}Stmt></${ns}BkToCstmrStmt></${ns}Document>`;
const ntry = (bedrag: string, kant: "CRDT" | "DBIT", dag: string, tx: string) => `<Ntry><Amt Ccy="EUR">${bedrag}</Amt><CdtDbtInd>${kant}</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${dag}</Dt></BookgDt><NtryDtls>${tx}</NtryDtls></Ntry>`;

test("CAMT.053: bij en af, namen, rekeningen en omschrijving", () => {
  const r = leesAfschrift(camt(
    ntry("121.00", "CRDT", "2027-01-05", `<TxDtls><Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs><RltdPties><Dbtr><Nm>Jansen &amp; Zn</Nm></Dbtr><DbtrAcct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></DbtrAcct><Cdtr><Nm>Ik</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Factuur 2027-0001</Ustrd></RmtInf></TxDtls>`)
    + ntry("50", "DBIT", "2027-01-06", `<TxDtls><RltdPties><Cdtr><Pty><Nm>Energie</Nm></Pty></Cdtr><CdtrAcct><Id><IBAN>BE68 5390 0754 7034</IBAN></Id></CdtrAcct></RltdPties><RmtInf><Strd><CdtrRefInf><Ref>1234567890123456</Ref></CdtrRefInf></Strd></RmtInf></TxDtls>`)));
  assert.deepEqual(r.map(({ id: _, ...x }) => x), [
    { rekening: "NL20INGB0001234567", dag: "2027-01-05", bedrag: 12100, naam: "Jansen & Zn", iban: "NL91ABNA0417164300", tekst: "Factuur 2027-0001" },
    { rekening: "NL20INGB0001234567", dag: "2027-01-06", bedrag: -5000, naam: "Energie", iban: "BE68539007547034", tekst: "1234567890123456" },
  ]);
});
test("CAMT.053: een verzamelbetaling wordt gesplitst, met een voorvoegsel lukt het ook, en vreemde munten vallen af", () => {
  const tx = (b: string, n: string) => `<TxDtls><AmtDtls><TxAmt><Amt Ccy="EUR">${b}</Amt></TxAmt></AmtDtls><RltdPties><Dbtr><Nm>${n}</Nm></Dbtr></RltdPties></TxDtls>`;
  assert.deepEqual(leesAfschrift(camt(ntry("30.50", "CRDT", "2027-01-05", tx("10.25", "A") + tx("20.25", "B")))).map((r) => [r.naam, r.bedrag]), [["A", 1025], ["B", 2025]]);
  const regel = ntry("9.99", "DBIT", "2027-01-05", tx("9.99", "X").replace(/Dbtr/g, "Cdtr"));
  assert.deepEqual(leesAfschrift(camt(regel.replace(/<(\/?)(\w)/g, "<$1ns:$2"), "ns:")).map((r) => [r.naam, r.bedrag]), [["X", -999]]);
  assert.equal(leesAfschrift(camt(regel.replace('Ccy="EUR"', 'Ccy="USD"'))).length, 0);
});
test("MT940: ING, Rabobank en ABN AMRO schrijven de omschrijving elk anders", () => {
  const r = leesAfschrift([":20:X", ":25:NL20INGB0001234567EUR", ":60F:C270101EUR1000,00", ":61:2701050105C121,00NTRFEREF//1", ":86:/EREF/NOTPROVIDED//CNTP/NL91ABNA0417164300/ABNANL2A/JANSEN B", "V///REMI/USTD//FACTUUR 2027-0001/",
    ":61:270106D50,5NMSC", ":86:/TRTP/SEPA OVERBOEKING/IBAN/BE68539007547034/BIC/X/NAME/ENERGIE/REMI/F-77/EREF/NOTPROVIDED", ":61:270107RD5,00N654", ":86:/ORDP//NAME/Terug BV/REMI/correctie", ":62F:C270107EUR1,00", "-"].join("\r\n"));
  assert.deepEqual(r.map((x) => [x.dag, x.bedrag, x.naam, x.iban, x.tekst]), [
    ["2027-01-05", 12100, "JANSEN BV", "NL91ABNA0417164300", "FACTUUR 2027-0001/"], ["2027-01-06", -5050, "ENERGIE", "BE68539007547034", "F-77"], ["2027-01-07", 500, "Terug BV", "", "correctie"]]);
});
test("twee gelijke betalingen op één dag tellen allebei, en opnieuw lezen geeft dezelfde nummers", () => {
  const x = camt(ntry("2.50", "DBIT", "2027-01-05", "<TxDtls></TxDtls>").repeat(2)), a = leesAfschrift(x), b = leesAfschrift(x);
  assert.equal(new Set(a.map((r) => r.id)).size, 2); assert.deepEqual(a, b); assert.deepEqual(leesAfschrift("zomaar tekst"), []);
});
