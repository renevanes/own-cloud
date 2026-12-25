/** Een klein aanvraagformulier met echte invulvelden: tekst, een lijst, een vakje, keuzerondjes en een veld voor een handtekening. */
import { pathToFileURL } from "node:url";
export const pdfLib = () => import(pathToFileURL(`${process.cwd()}/web/pdf/pdf-lib.min.mjs`).href);
export async function aanvraag(): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await pdfLib(), doc = await PDFDocument.create(), p = doc.addPage([595, 842]), f = await doc.embedFont(StandardFonts.Helvetica), form = doc.getForm();
  const tekst = (t: string, x: number, y: number) => p.drawText(t, { x, y, size: 10, font: f }), veld = (naam: string, label: string, y: number, max = 0) => { tekst(label, 60, y + 5); const v = form.createTextField(naam); if (max) v.setMaxLength(max); v.addToPage(p, { x: 200, y, width: 220, height: 18, borderWidth: 0 }); };
  p.drawText("Aanvraag parkeervergunning", { x: 60, y: 780, size: 18, font: f });
  veld("veld1", "Achternaam", 720); veld("veld2", "Voorletters", 690); veld("veld3", "Geboortedatum (ddmmjjjj)", 660, 8); veld("adres.straat", "Straat en huisnummer", 630); veld("veld5", "Postcode", 600); veld("veld6", "Woonplaats", 570); veld("veld7", "Burgerservicenummer", 540); veld("veld8", "Naam partner", 510); veld("veld9", "Kenteken", 480);
  tekst("Geslacht", 60, 455); const r = form.createRadioGroup("geslacht"); tekst("man", 220, 455); r.addOptionToPage("a", p, { x: 200, y: 452, width: 14, height: 14 }); tekst("vrouw", 290, 455); r.addOptionToPage("b", p, { x: 270, y: 452, width: 14, height: 14 });
  tekst("Land", 60, 425); const l = form.createDropdown("land"); l.addOptions(["België", "Nederland"]); l.addToPage(p, { x: 200, y: 420, width: 220, height: 18 });
  form.createCheckBox("akkoord").addToPage(p, { x: 60, y: 390, width: 14, height: 14 }); tekst("Ik ga akkoord met de voorwaarden", 80, 393);
  return Buffer.from(await doc.save());
}
export async function lees(bytes: Uint8Array): Promise<Record<string, unknown>> {
  const { PDFDocument, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown } = await pdfLib(), form = (await PDFDocument.load(bytes)).getForm();
  return Object.fromEntries(form.getFields().map((v: any) => [v.getName(), v instanceof PDFTextField ? v.getText() : v instanceof PDFCheckBox ? v.isChecked() : v instanceof PDFRadioGroup ? v.getSelected() : v instanceof PDFDropdown ? v.getSelected()[0] : null]));
}
