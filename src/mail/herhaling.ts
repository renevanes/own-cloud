/** Wat een mailprogramma onder een antwoord herhaalt, eraf halen. */
const EERDER = /^(>|(op|on|le|am) .{6,120}(schreef|wrote|a écrit|schrieb).{0,80}:\s*$|-{2,} ?(oorspronkelijk|original|doorgestuurd|forwarded).{0,30}-{2,})/i;
/** Outlook zet er geen streepjes boven, maar twee regels: van wie het was, en wanneer. */
const KOP = /^\*?(van|from|von|de)\s?:\*? .+/i, ONDER = /^\*?(verzonden|sent|gesendet|envoyé|datum|date|aan|to)\s?:/i;
/** Alleen wat iemand zelf schreef. Wat daaronder herhaald wordt, staat al in de eerdere berichten. */
export function zonderHerhaling(tekst: string): string {
  const regels = tekst.split("\n"), na = (n: number) => regels.slice(n + 1).find((x) => x.trim())?.trim() ?? "";
  // "Op woensdag schreef Jan" breekt vaak af voor het adres; dan staat de rest op de volgende regel.
  const i = regels.findIndex((r, n) => !r.startsWith(">") && (EERDER.test(r.trim()) || (/^(op|on|le|am) .*\d/i.test(r) && EERDER.test(`${r.trim()} ${na(n)}`)) || (KOP.test(r.trim()) && ONDER.test(na(n)))));
  const eigen = (i > 0 ? regels.slice(0, i) : regels).filter((r) => !r.startsWith(">")).join("\n").trim();
  return eigen || tekst;
}
