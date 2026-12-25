/**
 * De afgeschermde kopie maken: elke bladzijde wordt een nieuw plaatje, met de vlakken als ondoorzichtig zwart en het watermerk
 * erin getekend. De pdf bevat alleen die plaatjes; tekst, metagegevens en wat onder een vlak stond gaan niet mee.
 */
const LANGSTE = 2000;
export function tekenKopie(doek, vlakken, watermerk) {
  const f = Math.min(1, LANGSTE / Math.max(doek.width, doek.height)), c = document.createElement("canvas"); c.width = Math.round(doek.width * f); c.height = Math.round(doek.height * f);
  const x = c.getContext("2d", { willReadFrequently: true }), { width: B, height: H } = c; x.fillStyle = "#fff"; x.fillRect(0, 0, B, H); x.drawImage(doek, 0, 0, B, H); x.fillStyle = "#000";
  const zwart = () => { for (const v of vlakken) { const a = Math.floor(v.x * B), b = Math.floor(v.y * H); x.fillRect(a, b, Math.ceil((v.x + v.b) * B) - a, Math.ceil((v.y + v.h) * H) - b); } }; zwart();
  if (watermerk) { // schuin en herhaald, zodat het er niet af te knippen is
    const m = Math.max(14, Math.min(B, H) * 0.045), d = Math.hypot(B, H); x.save(); x.font = `600 ${m}px Geist, sans-serif`; x.fillStyle = "rgb(170 20 20 / .5)"; x.translate(B / 2, H / 2); x.rotate(-Math.PI / 7.2);
    const w = x.measureText(watermerk).width + m * 2.5; let r = 0; for (let y = -d / 2; y < d / 2; y += m * 3.4, r++) for (let a = -d / 2 - (r % 2) * (w / 2); a < d / 2; a += w) x.fillText(watermerk, a, y); x.restore();
  }
  return c;
}
export async function maakPdf(doeken) {
  const { PDFDocument } = await import("/pdf/pdf-lib.min.mjs"), doc = await PDFDocument.create(); doc.setProducer(""); doc.setCreator("");
  for (const c of doeken) {
    const blob = await new Promise((ja, nee) => c.toBlob((b) => (b ? ja(b) : nee(new Error("De kopie kon niet worden gemaakt"))), "image/jpeg", 0.88)), beeld = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const [b, h] = c.width > c.height * 1.2 && doeken.length === 1 ? [841.89, 595.28] : [595.28, 841.89], s = Math.min((b - 56) / c.width, (h - 56) / c.height); doc.addPage([b, h]).drawImage(beeld, { x: (b - c.width * s) / 2, y: (h - c.height * s) / 2, width: c.width * s, height: c.height * s });
  }
  return new Blob([await doc.save()], { type: "application/pdf" });
}
