// taal: niet vertalen (de taal van een factuur is die van de klant)
/**
 * De e-factuur: dezelfde factuur als bestand dat een boekhouding zonder overtypen leest (UBL 2.1 volgens de Europese norm EN 16931, met de
 * afspraken van Peppol BIS Billing 3.0). De pdf zit erin. Wijzig je iets, laat dan voorbeelden maken
 * (EFACTUREN=<map> bij test/facturen.test.ts) en keur ze met de officiële regels: github.com/ConnectingEurope/eInvoicing-EN16931.
 */
import { BTW, EENHEDEN, HEEL, regelBedragen, stukprijs, telOp, type Aan, type Bedrijf, type Stuk } from "./rekenen.js";
import { redenVan } from "./opmaak.js";

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
type Kind = string | false | null | undefined;
const c = (naam: string, ...in_: Kind[]) => { const s = in_.filter(Boolean).join(""); return s && `<cac:${naam}>${s}</cac:${naam}>`; };
const b = (naam: string, waarde: string | number | null | undefined, attr = "") => (waarde === "" || waarde === null || waarde === undefined ? "" : `<cbc:${naam}${attr}>${xml(String(waarde))}</cbc:${naam}>`);
const geld = (naam: string, centen: number) => b(naam, (centen / 100).toFixed(2), ' currencyID="EUR"');
const CODE: Record<string, string> = { AE: "VATEX-EU-AE", K: "VATEX-EU-IC", G: "VATEX-EU-G" };

/** Waar het netwerk de factuur aflevert: KVK-nummer, anders btw-nummer, anders mailadres. */
const adres = (x: Bedrijf | Aan) => (x.land === "NL" && /^\d{8}$/.test(x.kvk) ? b("EndpointID", x.kvk, ' schemeID="0106"') : /^NL/.test(x.btw) ? b("EndpointID", x.btw, ' schemeID="9944"') : b("EndpointID", x.mail || "onbekend", ' schemeID="EM"'));
const partij = (x: Bedrijf | Aan, tav: string, vanMij: boolean) => c("Party", adres(x), c("PartyName", b("Name", x.naam)),
  c("PostalAddress", b("StreetName", x.straat), b("CityName", x.plaats), b("PostalZone", x.postcode), c("Country", b("IdentificationCode", x.land))),
  x.btw ? c("PartyTaxScheme", b("CompanyID", x.btw), c("TaxScheme", b("ID", "VAT"))) : vanMij && x.kvk ? c("PartyTaxScheme", b("CompanyID", x.kvk), c("TaxScheme", b("ID", "TAX"))) : "",
  c("PartyLegalEntity", b("RegistrationName", x.naam), b("CompanyID", x.kvk, x.land === "NL" ? ' schemeID="0106"' : "")),
  c("Contact", b("Name", tav), "telefoon" in x && b("Telephone", x.telefoon), b("ElectronicMail", x.mail)));

export function maakUbl(s: Stuk, pdf?: Buffer): string {
  const credit = s.soort === "credit", w = credit ? "CreditNote" : "Invoice", t = telOp(s.regels, s.bedrijf.kor), bedragen = regelBedragen(s.regels, s.bedrijf.kor), dag = s.tot ?? s.datum;
  const soort = (r: { btw: keyof typeof BTW }) => (s.bedrijf.kor ? "vrij" : r.btw), belasting = (x: keyof typeof BTW, naam: string, ...meer: Kind[]) => c(naam, b("ID", BTW[x].cat), b("Percent", BTW[x].pct), ...meer, c("TaxScheme", b("ID", "VAT")));
  const inhoud = [
    b("CustomizationID", "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"), b("ProfileID", "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"),
    b("ID", s.nummer), b("IssueDate", s.datum), !credit && b("DueDate", s.vervalt), b(`${w}TypeCode`, credit ? 381 : 380), b("Note", s.tekst.replace(/\s+/g, " ").trim()), b("DocumentCurrencyCode", "EUR"), b("BuyerReference", s.kenmerk || s.aan.nummer || s.aan.naam),
    s.van && s.tot && c("InvoicePeriod", b("StartDate", s.van), b("EndDate", s.tot)),
    s.creditVan && c("BillingReference", c("InvoiceDocumentReference", b("ID", s.creditVan.nummer), b("IssueDate", s.creditVan.datum))),
    pdf && c("AdditionalDocumentReference", b("ID", s.nummer), c("Attachment", `<cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="${xml(s.nummer!.replace(/[^\w.-]/g, "-"))}.pdf">${pdf.toString("base64")}</cbc:EmbeddedDocumentBinaryObject>`)),
    c("AccountingSupplierParty", partij(s.bedrijf, "", true)), c("AccountingCustomerParty", partij(s.aan, s.aan.tav, false)),
    c("Delivery", b("ActualDeliveryDate", dag), t.per.some((p) => p.soort === "eu") && c("DeliveryLocation", c("Address", c("Country", b("IdentificationCode", s.aan.land))))),
    c("PaymentMeans", b("PaymentMeansCode", 30), b("PaymentID", s.nummer), s.bedrijf.iban && c("PayeeFinancialAccount", b("ID", s.bedrijf.iban), b("Name", s.bedrijf.tenaamstelling || s.bedrijf.naam))),
    c("TaxTotal", geld("TaxAmount", t.btw), ...t.per.map((p) => c("TaxSubtotal", geld("TaxableAmount", p.grondslag), geld("TaxAmount", p.btw), belasting(p.soort, "TaxCategory", b("TaxExemptionReasonCode", CODE[BTW[p.soort].cat]), b("TaxExemptionReason", redenVan(s, p.soort)))))),
    c("LegalMonetaryTotal", geld("LineExtensionAmount", t.excl), geld("TaxExclusiveAmount", t.excl), geld("TaxInclusiveAmount", t.incl), geld("PayableAmount", t.incl)),
    ...s.regels.map((r, i) => c(`${w}Line`, b("ID", i + 1), b(credit ? "CreditedQuantity" : "InvoicedQuantity", r.aantal / HEEL, ` unitCode="${EENHEDEN[r.eenheid]}"`), geld("LineExtensionAmount", bedragen[i]),
      c("Item", b("Name", r.tekst.replace(/\s+/g, " ").trim().slice(0, 200)), belasting(soort(r), "ClassifiedTaxCategory")), c("Price", r.met === undefined ? geld("PriceAmount", r.prijs) : b("PriceAmount", Number((stukprijs(r, s.bedrijf.kor) / 100).toFixed(8)), ' currencyID="EUR"')))),
  ].filter(Boolean).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${w} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${w}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">\n${inhoud}\n</${w}>\n`;
}
