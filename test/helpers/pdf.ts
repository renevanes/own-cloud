/** Een echte pdf van twee bladzijden, zonder hulpmiddelen gemaakt. */
export function pdf(): Buffer {
  const text = (t: string) => `BT /F1 40 Tf 60 700 Td (${t}) Tj ET`;
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>",
    ...[6, 7].map((c) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents ${c} 0 R>>`),
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", ...["Bladzijde een", "Bladzijde twee"].map((t) => `<</Length ${text(t).length}>>stream\n${text(t)}\nendstream`)];
  let out = "%PDF-1.4\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n`; });
  const xref = out.length;
  return Buffer.from(`${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}
