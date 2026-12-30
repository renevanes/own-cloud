/**
 * Websites waarvan we weten hoe ze in elkaar zitten (de zakelijke overgenomen uit René Tools). Alles is na het kiezen nog te wijzigen.
 * Nagekeken op 30-12-2026: KPN en Ziggo sturen particulieren hun factuur niet als pdf per mail, en Cursor stuurt helemaal geen facturen per mail.
 */
export const VOORBEELDEN = [
  { naam: "KPN", adres: "https://mijn.kpn.com/r/facturen", menu: "facturen|factuur" },
  { naam: "KPN Zakelijk", adres: "https://mijnkpnzakelijk.kpn.com", menu: "facturen|factuur" },
  { naam: "Ziggo", adres: "https://www.ziggo.nl/mijn-ziggo/welkom/", domeinen: ["vodafone.nl", "vodafoneziggo.nl"], menu: "facturen|factuur|factuur en betalen|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|bekijk factuur" },
  { naam: "Ziggo Factuurinzicht", adres: "https://factuurinzicht.ziggo.nl/portal/#/login", domeinen: ["vodafone.nl", "vodafoneziggo.nl"], menu: "facturen|factuur|factuur en betalen|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|bekijk factuur" },
  // De facturen staan bij Stripe (FactuurRegels.stripePdf); een nieuw abonnement staat op grok.com achter het tabblad Invoices. Het inloggen gaat via de andere adressen.
  { naam: "Cursor", adres: "https://cursor.com/dashboard/billing", facturen: "https://cursor.com/dashboard/billing", domeinen: ["grok.com", "x.ai", "spacexsi.com", "cursor.sh"], menu: "invoices|facturen", knoppen: "invoice\\.stripe|pay\\.stripe|download|\\bpdf\\b|\\.pdf|view invoice" },
];
