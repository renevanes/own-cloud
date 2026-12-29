/**
 * Wat er in een document zit dat je op het eerste gezicht niet ziet, maar de ontvanger wel kan openen: een verborgen werkblad of rij in Excel, een
 * opmerking of oude tekst in Word, een verborgen dia of notitie in PowerPoint. Alleen tellen: wat er staat blijft in het document.
 */
export type SoortVerborgen = "bladen" | "rijen" | "opmerkingen" | "wijzigingen" | "dias" | "notities";
export interface Verborgen { soort: SoortVerborgen; aantal: number }

const ODF = /^content\.xml$/;
/** Per soort document in welke delen we kijken. */
export const KIJKT_IN: Record<string, RegExp> = {
  docx: /^word\/(?:document|comments)\.xml$/, xlsx: /^xl\/(?:workbook\.xml|worksheets\/sheet\d+\.xml|comments\d*\.xml|threadedComments\/\w+\.xml)$/,
  pptx: /^ppt\/(?:slides|notesSlides|comments)\/\w+\.xml$/, odt: ODF, ods: ODF, odp: ODF,
};
// Een teken "<" hoort nooit midden in een onderdeel: door daar te stoppen blijft ook een met opzet kapot document snel geteld.
const tel = (s: string, re: RegExp) => s.match(re)?.length ?? 0;

export function telVerborgen(soort: string, delen: [naam: string, xml: string][]): Verborgen[] {
  const n: Record<SoortVerborgen, number> = { bladen: 0, rijen: 0, opmerkingen: 0, wijzigingen: 0, dias: 0, notities: 0 };
  for (const [naam, xml] of delen) {
    if (soort === "docx") { n.opmerkingen += tel(xml, /<w:comment [^<>]*>/g); n.wijzigingen += tel(xml, /<w:(?:ins|del) [^<>]*w:author/g); }
    else if (soort === "xlsx") {
      if (naam === "xl/workbook.xml") n.bladen += tel(xml, /<sheet [^<>]*state="(?:hidden|veryHidden)"/g);
      else if (naam.startsWith("xl/worksheets/")) n.rijen += tel(xml, /<(?:row|col) [^<>]*hidden="(?:1|true)"/g);
      // Een gesprek bij een cel staat er ook nog als gewone opmerking bij; dan tellen we die ene.
      else if (!naam.startsWith("xl/threadedComments/")) n.opmerkingen += tel(xml, /<comment [^<>]*>/g);
    } else if (soort === "pptx") {
      if (naam.startsWith("ppt/slides/")) n.dias += tel(xml.slice(0, 5000), /<p:sld [^<>]*show="(?:0|false)"/g);
      // Elke dia heeft vaak een lege notitie met alleen het nummer van de dia.
      else if (naam.startsWith("ppt/notesSlides/")) n.notities += /<a:t>[^<\p{L}]*\p{L}/u.test(xml) ? 1 : 0;
      else n.opmerkingen += tel(xml, /<p\d*:cm [^<>]*>/g);
    } else {
      n.opmerkingen += tel(xml, /<office:annotation[ >]/g); n.wijzigingen += tel(xml, /<text:changed-region[ >]/g);
      const uit = new Set([...xml.matchAll(/<style:style style:name="([^"<]+)" style:family="table"[^<>]*>\s*<style:table-properties [^<>]*table:display="false"/g)].map((m) => m[1]));
      if (uit.size) for (const m of xml.matchAll(/table:style-name="([^"<]+)"/g)) if (uit.has(m[1])) n.bladen++;
      n.rijen += tel(xml, /<table:table-(?:row|column) [^<>]*table:visibility="(?:collapse|filter)"/g);
    }
  }
  return (Object.entries(n) as [SoortVerborgen, number][]).filter(([, aantal]) => aantal).map(([s, aantal]) => ({ soort: s, aantal }));
}
