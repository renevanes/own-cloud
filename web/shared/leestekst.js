/** De tekst van een bestand dat iemand kiest. Excel bewaart een csv vaak niet als utf-8; anders worden letters met een accent onleesbaar. */
export async function leesTekst(bestand) { const b = await bestand.arrayBuffer(); try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); } }
