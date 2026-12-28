// taal: niet vertalen (wat hier staat komt in een rapport voor wie het probleem oplost, en de vervangers zijn vaste merktekens)
/**
 * Haalt uit een foutmelding wat niemand anders hoeft te zien: adressen van mensen, telefoonnummers, rekeningnummers, sleutels, wachtwoorden en
 * namen van bestanden. Namen en adressen van servers blijven staan, want daar gaat een storing vaak over. De server (src/problemen.ts) en de
 * schermen (probleem.js) gebruiken dezelfde code; op de telefoon doet Logboek.schoon uit de kern dit al bij het bewaren.
 */
const GEHEIM = "[geheim]";
const EXT = "pdf|jpe?g|png|gif|webp|heic|heif|svg|mp4|mov|avi|mp3|m4a|wav|docx?|xlsx?|pptx?|od[tsp]|rtf|txt|csv|md|zip|gz|tar|7z|mbox|eml|ics|vcf|epub|key|pem|p12|numbers|pages";
/** Woorden waarna een geheim komt: "token=…", "Wachtwoord: …", "Authorization: Bearer …". */
const NA_WOORD = /\b((?:[\w-]*(?:wachtwoord|password|passwd|passphrase|secret|geheim|token|apikey|api[_-]key|access[_-]?key|sleutel|cookie|credential)[\w-]*|authorization|bearer))(["']?\s*[:=]\s*["']?|\s+(?=\S*\d))(?:(?:bearer|basic)\s+)?[^\s"',;)}\]]+/gi;
/** Lang en door elkaar: letters én cijfers. Een gewoon woord of de naam van een functie blijft dus staan. */
const LOS_GEHEIM = /(?<![\w-])(?=[\w+=~-]*\d)(?=[\w+=~-]*[A-Za-z])[\w+=~-]{20,}(?![\w-])/g;

/** Een webadres: waarheen wel, wat erachter staat alleen als gewone woorden, en wat na het vraagteken komt nooit. */
function webadres(heel) {
  try {
    const u = new URL(heel);
    return `${u.protocol}//${u.host}${plek(u.pathname)}${u.search ? "?…" : ""}`;
  } catch { return "[adres]"; }
}
/** "/api/mail/messages/12" wordt "/api/mail/messages/#": nummers en namen eruit, de weg blijft te herkennen. */
export function plek(pad) {
  let naam = false; // na een naam (van een map, een label) kan alles een naam zijn
  return String(pad).split(/[?#]/)[0].split("/").map((d) => {
    if (!d) return d;
    if (/^\d+$/.test(d)) return "#";
    if (naam || !/^(?:[a-z][a-z-]{0,24}|v\d{1,2})$/.test(d)) { naam = true; return "…"; }
    return d;
  }).join("/");
}

export function schoon(tekst, max = 4000) {
  const t = String(tekst ?? "")
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g, GEHEIM)
    .replace(/\b(?:https?|wss?|imaps?|smtps?|ftp):\/\/[^\s"'<>)\]]+/gi, webadres)
    .replace(/[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*/gu, "[e-mail]");
  const regels = t.split("\n").map((r) => (/^\s*at\s/.test(r) ? r : r
    .replace(NA_WOORD, (_h, woord, tussen) => `${woord}${/[:=]/.test(tussen) ? tussen.replace(/["']/g, "") : " "}${GEHEIM}`)
    .replace(new RegExp(`(["'‘“])[^"'‘’“”\\n]*\\.(${EXT})(["'’”])`, "gi"), "$1[bestand]$3")
    .replace(new RegExp(`[^\\s"'/\\\\:()]+\\.(${EXT})\\b`, "gi"), "[bestand]")
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, "[rekening]")
    .replace(LOS_GEHEIM, GEHEIM)
    .replace(/(?<![\d.:-])(?:\+\d|0)\d(?:[ -]?\d){7,12}(?![\d.:-])/g, "[nummer]")
    .replace(/(?<![\d.:-])\d{9,}(?![\d.:-])/g, "[nummer]")));
  const uit = regels.join("\n").trim();
  return uit.length > max ? `${uit.slice(0, max)}…` : uit;
}
