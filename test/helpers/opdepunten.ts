/**
 * Hoe goed tekst te lezen is, gemeten aan de punten die er echt achter staan. Voor een ondergrond die in de opmaak geen kleur heeft: een lucht met een zon erin, een gloed,
 * een vlak dat half doorzichtig is. `leesbaar.ts` rekent met de kleuren uit de opmaak en is sneller; neem deze alleen als die het niet kan zien.
 */
import type { Page } from "@playwright/test";
import sharp from "sharp";

/**
 * De tekst binnen `binnen` die te slecht te lezen is, met de verhouding erbij: minder dan 4,5 of bij grote letters minder dan 3.
 * `korrel`: op een foto telt niet één los puntje (een ster, een glinstering) maar het vlekje waar een letter op staat, zoveel punten breed.
 */
export async function slechtOpDePunten(page: Page, binnen: string, korrel = 0): Promise<string[]> {
  const vind = () => page.evaluate((binnen) => {
    const vlak = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, uit: { wat: string; x: number; y: number; x2: number; y2: number; groot: boolean; inkt: number[]; dicht: number }[] = [];
    const lees = (kleur: string) => { vlak.clearRect(0, 0, 1, 1); vlak.fillStyle = kleur; vlak.fillRect(0, 0, 1, 1); return [...vlak.getImageData(0, 0, 1, 1).data]; };
    for (const wortel of document.querySelectorAll(binnen)) {
      const loop = document.createTreeWalker(wortel, NodeFilter.SHOW_TEXT);
      for (let n = loop.nextNode(); n; n = loop.nextNode()) {
        const el = n.parentElement!, stijl = getComputedStyle(el); if (!n.textContent!.trim() || stijl.visibility !== "visible" || el.closest(".sr, [disabled]")) continue;
        const r = document.createRange(); r.selectNodeContents(n); const maat = parseFloat(stijl.fontSize), inkt = lees(stijl.color); let dicht = inkt[3] / 255; for (let p: HTMLElement | null = el; p; p = p.parentElement) dicht *= Number(getComputedStyle(p).opacity);
        // Alleen wat er echt van in beeld is: afgekapt met puntjes of buiten een lijst die schuift telt niet.
        let [links, rechts, boven, onder] = [0, innerWidth, 0, innerHeight]; for (let p: HTMLElement | null = el; p; p = p.parentElement) if (getComputedStyle(p).overflow !== "visible") { const v = p.getBoundingClientRect(); [links, rechts, boven, onder] = [Math.max(links, v.x), Math.min(rechts, v.right), Math.max(boven, v.y), Math.min(onder, v.bottom)]; }
        const balk = document.querySelector("#app[data-zweeft] > .topbar"); if (balk && innerWidth <= 900 && !balk.contains(el) && !el.closest("dialog")) onder = Math.min(onder, balk.getBoundingClientRect().y - 24); // daar loopt een lijst weg onder de balk
        for (const d of r.getClientRects()) {
          const x = Math.max(links, d.x), x2 = Math.min(rechts, d.right), midden = d.y + d.height / 2; if (x2 - x < 4 || d.height < 6 || midden < boven + 2 || midden > onder - 2) continue;
          const raak = document.elementFromPoint(x + 2, midden); if (!raak || !(raak === el || el.contains(raak) || raak.contains(el))) continue; // weggeschoven, of er ligt iets overheen
          uit.push({ wat: n.textContent!.trim(), x, x2, y: Math.max(boven, midden - maat * 0.36), y2: Math.min(onder, midden + maat * 0.36), groot: maat >= 24 || (maat >= 18.66 && Number(stijl.fontWeight) >= 700), inkt: inkt.slice(0, 3), dicht });
        }
      }
    }
    return uit;
  }, binnen);
  // Dezelfde pagina zonder letters, tekens en lijntekeningen (een boog of een paar sterren maakt een letter niet onleesbaar): wat er dan staat is de ondergrond.
  const foto = async () => { const kaal = await page.addStyleTag({ content: "*, *::before, *::after { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; animation: none !important; transition: none !important; } svg { opacity: 0 !important; }" });
    const beeld = await page.screenshot({ scale: "css" }); await kaal.evaluate((s) => (s as HTMLElement).remove()); return beeld; };
  // Komt er tussen het lezen en de foto nog een lijst binnen, dan horen die twee niet bij elkaar. Dus pas tellen als alles daarna nog op zijn plek staat.
  let letters = await vind(), beeld = await foto();
  for (let keer = 1; ; keer++) { const nu = await vind(); if (JSON.stringify(nu) === JSON.stringify(letters)) break; if (keer === 20) throw new Error("Het scherm komt niet tot rust, dus er is niets te meten."); letters = nu; beeld = await foto(); }
  const { data, info } = await (korrel ? sharp(beeld).blur(korrel) : sharp(beeld)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const licht = (k: number[]) => { const [r, g, b] = k.map((n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  return letters.flatMap((l) => {
    let min = 21;
    for (let y = Math.max(0, Math.round(l.y)); y < Math.min(info.height, l.y2); y += 3) for (let x = Math.round(l.x); x < l.x2 - 1; x += 3) {
      const i = (y * info.width + x) * 3, grond = [data[i], data[i + 1], data[i + 2]], [a, b] = [licht(l.inkt.map((k, n) => k * l.dicht + grond[n] * (1 - l.dicht))), licht(grond)].sort((m, n) => n - m); min = Math.min(min, (a + 0.05) / (b + 0.05));
    }
    return min < (l.groot ? 3 : 4.5) ? [`"${l.wat}" ${min.toFixed(2)}`] : [];
  });
}
