/** Websites waarvan we weten hoe ze in elkaar zitten (overgenomen uit René Tools). Alles is na het kiezen nog te wijzigen. */
export const VOORBEELDEN = [
  { naam: "KPN Zakelijk", adres: "https://mijnkpnzakelijk.kpn.com", menu: "facturen|factuur" },
  { naam: "Ziggo Zakelijk", adres: "https://www.ziggo.nl/mijn-ziggo/welkom/", domeinen: ["vodafone.nl", "vodafoneziggo.nl"], menu: "facturen|factuur|factuur en betalen|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|bekijk factuur" },
  { naam: "Ziggo Factuurinzicht", adres: "https://factuurinzicht.ziggo.nl/portal/#/login", domeinen: ["vodafone.nl", "vodafoneziggo.nl"], menu: "facturen|factuur|factuur en betalen|invoices", knoppen: "download|\\bpdf\\b|\\.pdf|bekijk factuur" },
];
