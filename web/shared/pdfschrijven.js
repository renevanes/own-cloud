/**
 * Schrijven op een pdf: tekst, een vinkje of een plaatje (zoals een handtekening) op een bladzijde. Rekent alleen, zonder scherm.
 *
 * Een ding staat in een vak { x, y, b, h } in delen (0 tot 1) van de bladzijde zoals je hem ziet, vanaf linksboven. `k` is hoeveel
 * kwartslagen de inhoud met de klok mee gedraaid ligt. Tekst heeft `tekst` (regels met \n), `maat` in punten en soms een `kleur` (#rrggbb); een plaatje heeft
 * `png` (bytes) en vult het vak.
 */
import { open } from "./pdfbladen.js";

export const REGEL = 1.2;
/** De gewone letter in een pdf kent alleen West-Europese tekens. Voor de rest maakt het scherm er een plaatje van. */
export const kanTekst = (t) => /^[\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/.test(t);
/** Een vak een kwartslag met de klok mee, als de bladzijde eronder draait. */
export const kwart = (d) => ({ ...d, x: 1 - d.y - d.h, y: d.x, b: d.h, h: d.b, k: ((d.k ?? 0) + 1) % 4 });

/** Van een punt op de bladzijde zoals je hem ziet (vanaf linksboven) naar een punt in de pdf (vanaf linksonder, voor het draaien). */
export function naarPdf(u, v, stand, { x, y, width: b, height: h }) {
  const [px, py] = stand === 90 ? [v, u] : stand === 180 ? [b - u, v] : stand === 270 ? [b - v, h - u] : [u, h - v];
  return { x: x + px, y: y + py };
}

/** `werk`: [{ blad, dingen }], met blad vanaf 0. */
export async function schrijf(bytes, werk) {
  const { StandardFonts, degrees, rgb } = await import("/pdf/pdf-lib.min.mjs"), doc = await open(bytes), bladen = doc.getPages(), plaatjes = new Map();
  let letter;
  for (const { blad, dingen } of werk) {
    const p = bladen[blad], vak = p.getCropBox(), stand = ((p.getRotation().angle % 360) + 360) % 360, dwars = stand % 180 !== 0;
    const B = dwars ? vak.height : vak.width, H = dwars ? vak.width : vak.height;
    for (const d of dingen) {
      const k = d.k ?? 0, U = d.x * B, V = d.y * H, b = d.b * B, h = d.h * H, [ib, ih] = k % 2 ? [h, b] : [b, h], rotate = degrees(stand - 90 * k);
      /** Een punt in het ding zelf (van links, van boven) naar de pdf. */
      const punt = (l, o) => naarPdf(...[[U + l, V + o], [U + ih - o, V + l], [U + ib - l, V + ih - o], [U + o, V + ib - l]][k], stand, vak);
      if (d.png) {
        let beeld = plaatjes.get(d.png); if (!beeld) plaatjes.set(d.png, (beeld = await doc.embedPng(d.png)));
        p.drawImage(beeld, { ...punt(0, ih), width: ib, height: ih, rotate });
      } else {
        letter ??= await doc.embedFont(StandardFonts.Helvetica);
        d.tekst.split("\n").forEach((t, i) => { if (t) p.drawText(t, { ...punt(0, d.maat * (i * REGEL + 0.93)), size: d.maat, font: letter, rotate, color: rgb(...(d.kleur ?? "#000000").match(/[\da-f]{2}/gi).map((c) => parseInt(c, 16) / 255)) }); });
      }
    }
  }
  return doc.save({ updateFieldAppearances: false });
}
