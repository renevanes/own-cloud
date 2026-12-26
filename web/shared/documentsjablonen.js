/**
 * Waarmee je een nieuw document of rekenblad kunt beginnen. Wat tussen [ ] staat vul je zelf in; je naam en de datum staan er al.
 * Een sjabloon erbij: zet het in WORD of BLAD. Eigen sjablonen zijn gewone bestanden in de map Sjablonen (web/features/bewerken.js).
 */
import { leegWord } from "./word.js";
import { Boek, leegBlad } from "./blad.js";
import { kolomNaam } from "./formules.js";

const x = (t) => String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const stuk = (t, vet) => `<w:r>${vet ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${x(t)}</w:t></w:r>`;
const p = (t = "", vet = false) => (t ? `<w:p>${stuk(t, vet)}</w:p>` : "<w:p/>"), kop = (n, t) => `<w:p><w:pPr><w:pStyle w:val="Heading${n}"/></w:pPr>${stuk(t)}</w:p>`;
function tabel(breed, rijen, metKop = true) {
  const rand = ["top", "left", "bottom", "right", "insideH", "insideV"].map((r) => `<w:${r} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${breed.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${rand}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${breed.map((b) => `<w:gridCol w:w="${b}"/>`).join("")}</w:tblGrid>${rijen.map((r, i) => `<w:tr>${r.map((c, k) => `<w:tc><w:tcPr><w:tcW w:w="${breed[k]}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${c ? stuk(c, metKop && !i) : ""}</w:p></w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
}

const WORD = {
  brief: { naam: "Brief", maak: ({ naam, datum }) => [p(naam), p("[Je adres]"), p("[Postcode en plaats]"), p(), p("[Naam van de ontvanger]"), p("[Adres]"), p("[Postcode en plaats]"), p(), p(datum), p(), p("Onderwerp: [waar gaat het over]", true), p(), p("Beste [naam],"), p(), p("[Schrijf hier je brief.]"), p(), p("Met vriendelijke groet,"), p(), p(), p(naam)] },
  opzegging: { naam: "Opzegbrief", maak: ({ naam, datum }) => [p(naam), p("[Je adres]"), p("[Postcode en plaats]"), p(), p("[Naam van het bedrijf]"), p("[Adres]"), p("[Postcode en plaats]"), p(), p(datum), p(), p("Onderwerp: opzegging van [abonnement of contract]", true), p(), p("Geachte heer, mevrouw,"), p(), p("Hierbij zeg ik mijn [abonnement of contract] met nummer [klantnummer] op, tegen de eerst mogelijke datum."), p("Wilt u mij de opzegging en de einddatum schriftelijk bevestigen? Trekt u na die datum geen geld meer van mijn rekening af."), p(), p("Met vriendelijke groet,"), p(), p(), p(naam)] },
  verslag: { naam: "Verslag van een vergadering", maak: ({ naam, datum }) => [kop(1, "Verslag van [vergadering]"), tabel([2400, 6626], [["Datum", datum], ["Plaats", ""], ["Aanwezig", naam], ["Afwezig", ""]], false), kop(2, "Besproken"), p("[Onderwerp]", true), p("[Wat is er gezegd?]"), p("[Onderwerp]", true), p("[Wat is er gezegd?]"), kop(2, "Besluiten"), p("[Wat is er besloten?]"), kop(2, "Actiepunten"), tabel([4826, 2300, 1900], [["Wat", "Wie", "Wanneer klaar"], ["", "", ""], ["", "", ""], ["", "", ""]]), kop(2, "Volgende vergadering"), p("[Datum, tijd en plaats]")] },
  cv: { naam: "Cv", maak: ({ naam, mail }) => [kop(1, naam || "[Je naam]"), p([mail, "[telefoonnummer]", "[woonplaats]"].filter(Boolean).join("  |  ")), kop(2, "Over mij"), p("[Wie ben je, wat kun je goed en wat zoek je? Houd het bij een paar zinnen.]"), kop(2, "Werkervaring"), p("[Functie] bij [bedrijf]", true), p("[Van] tot [tot]"), p("[Wat deed je daar?]"), p("[Functie] bij [bedrijf]", true), p("[Van] tot [tot]"), p("[Wat deed je daar?]"), kop(2, "Opleiding"), p("[Opleiding] aan [school]", true), p("[Van] tot [tot]"), kop(2, "Talen en vaardigheden"), p("[Bijvoorbeeld: Nederlands, Engels, Excel, rijbewijs B]")] },
};

/** Opmaak in de rekenbladen: 1 kop, 2 bedrag, 3 bedrag vet, 4 datum, 5 uren, 6 uren vet, 7 grote kop. */
const STIJL = (() => {
  const M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', f = (sz, vet) => `<font>${vet ? "<b/>" : ""}<sz val="${sz}"/><name val="Calibri"/><family val="2"/></font>`, xf = (num, font, vul = 0) => `<xf numFmtId="${num}" fontId="${font}" fillId="${vul}" borderId="0" xfId="0"${num ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${vul ? ' applyFill="1"' : ""}/>`;
  return `<styleSheet ${M}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;€&quot;\\ #,##0.00"/></numFmts><fonts count="3">${f(11)}${f(11, true)}${f(16, true)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4EFEA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">${xf(0, 0)}${xf(0, 1, 2)}${xf(164, 0)}${xf(164, 1)}${xf(14, 0)}${xf(2, 0)}${xf(2, 1)}${xf(0, 2)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
})();
const K = (t) => [t, 1], euro = (v = null) => [v, 2], EURO = (v) => [v, 3], uur = (v = null) => [v, 5];
const herhaal = (n, maak) => Array.from({ length: n }, (_, i) => maak(i));

const BLAD = {
  begroting: { naam: "Begroting per maand", breed: [30, 14, 14, 14], maak: () => {
    const regel = (t, i) => [t, euro(), euro(), euro(`=C${i}-B${i}`)], uit = [[["Begroting per maand", 7]], [], [K("Wat komt erin"), K("Verwacht"), K("Echt"), K("Verschil")]];
    const inkomsten = ["Loon of uitkering", "Toeslagen", "Overig"], kosten = ["Huur of hypotheek", "Energie en water", "Verzekeringen", "Telefoon en internet", "Boodschappen", "Vervoer", "Abonnementen", "Vrije tijd", "Sparen", "Overig"];
    for (const t of inkomsten) uit.push(regel(t, uit.length + 1)); uit.push([K("Totaal erin"), ...["B", "C", "D"].map((k) => EURO(`=SUM(${k}4:${k}6)`))], []);
    uit.push([K("Wat gaat eruit"), K("Verwacht"), K("Echt"), K("Verschil")]); for (const t of kosten) uit.push(regel(t, uit.length + 1)); uit.push([K("Totaal eruit"), ...["B", "C", "D"].map((k) => EURO(`=SUM(${k}10:${k}19)`))], []);
    uit.push([K("Blijft over"), ...["B", "C", "D"].map((k) => EURO(`=${k}7-${k}20`))]); return uit;
  } },
  uren: { naam: "Urenlijst", breed: [13, 26, 30, 10], maak: ({ naam, dag }) => [[["Urenlijst", 7]], [K("Naam"), naam], [], [K("Datum"), K("Klant of project"), K("Wat heb je gedaan"), K("Uren")], ...herhaal(20, (i) => [[i ? null : dag, 4], null, null, uur()]), [K("Totaal"), K(""), K(""), [`=SUM(D5:D24)`, 6]]] },
  delen: { naam: "Kosten delen", breed: [30, 18, 14, 4, 18, 14, 16], maak: ({ naam }) => [[["Kosten delen", 7]], ["Vul rechts in wie er meedoen, en links wie wat betaalde. Een plus krijg je terug, een min moet je nog betalen."], [], [K("Waarvoor"), K("Wie betaalde"), K("Bedrag"), null, K("Wie doet mee"), K("Betaald"), K("Krijgt of betaalt")], ...herhaal(20, (i) => [null, null, euro(), null, ...(i < 8 ? [i ? null : naam, euro(`=SUMIF(B$5:B$24,E${i + 5},C$5:C$24)`), euro(`=IF(E${i + 5}="",0,F${i + 5}-C$25/COUNTA(E$5:E$12))`)] : [])]), [K("Totaal"), K(""), EURO("=SUM(C5:C24)")]] },
};

async function blad({ breed, maak }, wie) {
  const cel = (c, r, k) => {
    const [v, s = 0] = Array.isArray(c) ? c : [c], plek = `r="${kolomNaam(k)}${r + 1}"${s ? ` s="${s}"` : ""}`; if (v === null || v === undefined || v === "") return s ? `<c ${plek}/>` : "";
    return typeof v === "number" ? `<c ${plek}><v>${v}</v></c>` : v[0] === "=" ? `<c ${plek}><f>${x(v.slice(1))}</f></c>` : `<c ${plek} t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  };
  const rijen = maak(wie).map((r, i) => `<row r="${i + 1}">${r.map((c, k) => cel(c, i, k)).join("")}</row>`).join(""), cols = `<cols>${breed.map((b, i) => `<col min="${i + 1}" max="${i + 1}" width="${b}" customWidth="1"/>`).join("")}</cols>`;
  const boek = await Boek.lees(await (await leegBlad("Blad1", { cols, rijen, stijlen: STIJL })).arrayBuffer()); boek.herreken(); return boek.blob();
}

const VAST = { document: WORD, rekenblad: BLAD };
/** [id, naam] van de sjablonen die er al zijn voor een document of rekenblad. */
export const vasteSjablonen = (soort) => Object.entries(VAST[soort] ?? {}).map(([id, s]) => [id, s.naam]);
/** Het bestand; `wie` = { naam, mail } van wie het maakt. */
export async function uitSjabloon(soort, id, { naam = "", mail = "" } = {}) {
  const s = VAST[soort][id], nu = new Date(), wie = { naam, mail, datum: nu.toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }), dag: Math.round((Date.UTC(nu.getFullYear(), nu.getMonth(), nu.getDate()) - Date.UTC(1899, 11, 30)) / 864e5) };
  return soort === "document" ? leegWord(s.maak(wie).join("")) : blad(s, wie);
}
