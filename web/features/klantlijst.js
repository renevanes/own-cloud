// Klanten overnemen uit een lijst van een ander programma (src/werk/inlezen.ts): eerst kijken, dan pas bewaren.
/** Excel bewaart een csv vaak niet als utf-8; anders worden letters met een accent onleesbaar. */
export const leesTekst = async (f) => { const b = await f.arrayBuffer(); try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); } };

export function createInlezen({ api, esc, zeg, venster, dlg, ga }) {
  const klanten = (n) => (n === 1 ? "Eén klant" : `${n} klanten`);
  function open() {
    venster(`<h3>Klanten uit een lijst</h3><p>Bewaar je lijst in Excel, Exact Online of een ander programma als csv, met een kop boven elke kolom.</p><label>Bestand<input type="file" name="lijst" required accept=".csv,.txt,text/csv"></label>`, {
      knop: "Bekijken", bewaar: async (f) => {
        const bestand = f.lijst.files[0]; if (/\.xlsx?$/i.test(bestand.name)) throw new Error("Dit is een Excel-bestand. Bewaar het in Excel eerst als csv.");
        if (bestand.size > 4e6) throw new Error("Dit bestand is te groot."); const tekst = await leesTekst(bestand), r = await api("/api/klanten-inlezen", { method: "POST", body: { tekst } });
        return () => bekijk(tekst, r);
      },
    });
  }
  function bekijk(tekst, r) {
    const kort = [r.bekend ? (r.bekend === 1 ? "Eén klant heb je al. Die vullen we alleen aan." : `${r.bekend} klanten heb je al. Die vullen we alleen aan.`) : "", r.dubbel ? (r.dubbel === 1 ? "Eén regel is dubbel." : `${r.dubbel} regels zijn dubbel.`) : "", r.zonderNaam ? (r.zonderNaam === 1 ? "Eén regel heeft geen naam en slaan we over." : `${r.zonderNaam} regels hebben geen naam en slaan we over.`) : ""].filter(Boolean).join(" ");
    venster(`<h3>${r.nieuw ? `${klanten(r.nieuw)} erbij` : "Geen nieuwe klanten"}</h3>${r.voorbeeld.length ? `<ul class="file-list">${r.voorbeeld.map((k) => `<li class="file-row"><span class="grow"><b>${esc(k.naam)}</b><small>${esc(k.sub)}</small></span></li>`).join("")}</ul>` : ""}
      ${kort ? `<p>${kort}</p>` : ""}${r.over.length ? `<p class="muted">Deze kolommen nemen we niet mee: ${esc(r.over.slice(0, 6).join(", "))}</p>` : ""}`, {
      knop: "Toevoegen", bewaar: async () => { const u = await api("/api/klanten-inlezen", { method: "POST", body: { tekst, bewaar: true } }); return () => { zeg(u.nieuw === 1 ? "Eén klant toegevoegd." : `${u.nieuw} klanten toegevoegd.`); ga("klanten"); }; },
    });
  }
  return { open };
}
