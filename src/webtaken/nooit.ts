/**
 * Waar een webtaak nooit komt, ook niet als iemand dat zelf zou willen: inloggen bij de overheid, banken en betalen. Een vergissing of een inbreuk mag daar
 * nooit gevolgen hebben. De app op de telefoon krijgt deze lijst van de cloud, zodat hij overal gelijk is.
 */
export const NOOIT = [
  "digid.nl", "eherkenning.nl", "mijnoverheid.nl", "idin.nl", "itsme.be", "itsme-id.com", "csam.be",
  "ideal.nl", "wero-wallet.eu", "tikkie.me", "paypal.com", "klarna.com", "riverty.com", "icscards.nl", "americanexpress.com",
  "ing.nl", "ing.com", "ing.be", "rabobank.nl", "rabobank.com", "abnamro.nl", "abnamro.com", "asnbank.nl", "snsbank.nl", "regiobank.nl", "devolksbank.nl", "triodos.nl", "triodos.com", "knab.nl", "bunq.com",
  "vanlanschotkempen.com", "nibc.nl", "n26.com", "revolut.com", "wise.com", "kbc.be", "belfius.be", "bnpparibasfortis.be", "argenta.be", "deutsche-bank.de", "commerzbank.de", "sparkasse.de",
];
export const nooit = (host: string) => { const h = host.toLowerCase().replace(/\.$/, ""); return NOOIT.some((d) => h === d || h.endsWith(`.${d}`)); };
