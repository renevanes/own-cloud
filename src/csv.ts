/** Een csv met aanhalingstekens, zoals Excel, Outlook en Google hem schrijven: rijen met vakken. Ook een regeleinde binnen een vak mag. */
export function leesCsv(tekst: string, scheiding = ";"): string[][] {
  const rijen: string[][] = [[""]]; let binnen = false; const t = tekst.replace(/^\ufeff/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i], rij = rijen[rijen.length - 1];
    if (binnen) { if (c !== '"') rij[rij.length - 1] += c; else if (t[i + 1] === '"') { rij[rij.length - 1] += '"'; i++; } else binnen = false; }
    else if (c === '"') binnen = true; else if (c === scheiding) rij.push(""); else if (c === "\n") rijen.push([""]); else if (c !== "\r") rij[rij.length - 1] += c;
  }
  return rijen.filter((r) => r.length > 1 || r[0] !== "");
}
