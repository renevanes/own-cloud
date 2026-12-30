import { euro, leesEuro, uurTekst } from "./werkgetallen.js";

/** Laat namen, e-mailadressen en opmerkingen in het bestand op dit apparaat. */
export function leesJira(doc) {
  function regels(deel, sleutel) {
    if (!Array.isArray(deel?.worklogs) || (deel.startAt || 0) !== 0 || (deel.total ?? deel.worklogs.length) !== deel.worklogs.length) throw new Error("Onvolledige lijst. Exporteer alle werkregels van de gekozen tickets.");
    return deel.worklogs.map((w) => {
      const dag = String(w?.started || "").slice(0, 10), tijd = w?.timeSpentSeconds, id = String(w?.id ?? "");
      if (!/^\d{1,20}$/.test(id) || !/^\d{4}-\d\d-\d\d$/.test(dag) || !Number.isInteger(tijd) || tijd <= 0 || tijd > 86400) throw new Error("Controleer het nummer, de datum en de duur van elke werkregel.");
      const ticket = sleutel || w.issueId;
      return { id, dag, minuten: Math.max(1, Math.round(tijd / 60)), tekst: ticket ? `Jira · ${ticket}` : `Jira · #${id}` };
    });
  }
  const lijst = Array.isArray(doc?.issues) ? doc.issues.flatMap((i) => regels(i?.fields?.worklog, i?.key)) : regels(Array.isArray(doc) ? { worklogs: doc } : doc);
  if (!lijst.length || lijst.length > 200) throw new Error("Kies een bestand met 1 tot 200 werkregels.");
  return lijst;
}

export function jira({ api, esc, venster, zeg }, k) {
  let klaar;
  const form = venster(`<h3 data-teken="klok">Uren uit Jira</h3><p>${esc(k.naam)}</p><p class="note">Kies alleen je eigen werkregels voor deze klant. Datums blijven zoals in de export. Tijden worden afgerond op minuten.</p>
    <label>Jira-site<input name="site" required pattern="[a-z0-9.\\-]{1,60}" placeholder="Bijv. team.atlassian.net"></label>
    <label>Project<select name="project"><option value="">Geen project</option>${k.projecten.filter((p) => !p.klaar).map((p) => `<option value="${p.id}">${esc(p.naam)}</option>`).join("")}</select></label>
    <label>Werkregels uit Jira (JSON)<input name="bestand" type="file" accept=".json,application/json" required></label>
    <div data-proef aria-live="polite"></div>`, { knop: "Controleren", bewaar: async (v) => {
      if (klaar) {
        const r = await api("/api/uren/jira", { method: "POST", body: { ...klaar, proef: false } });
        return () => zeg(`${uurTekst(r.minuten)} uur toegevoegd. Al aanwezig of dubbel in de lijst: ${r.overgeslagen}.`);
      }
      const bestand = v.bestand.files[0];
      if (bestand.size > 5_000_000) throw new Error("Kies een bestand van maximaal 5 MB.");
      const gegevens = { klant: k.id, project: v.project.value || null, site: v.site.value };
      let data;
      try { data = JSON.parse(await bestand.text()); } catch { throw new Error("Dit is geen leesbaar JSON-bestand."); }
      const items = leesJira(data);
      const r = await api("/api/uren/jira", { method: "POST", body: { ...gegevens, items, proef: true } });
      if (bestand !== v.bestand.files[0] || gegevens.site !== v.site.value || gegevens.project !== (v.project.value || null)) return false;
      const ids = new Set(r.ids);
      const nieuw = items.filter((i) => ids.delete(i.id));
      form.querySelector(".error").textContent = "";
      proef.innerHTML = `<p>${uurTekst(r.minuten)} uur toe te voegen. Al aanwezig of dubbel in de lijst: ${r.overgeslagen}.</p>
        <ul class="werk-velden">${nieuw.map((i) => `<li class="werk-veld"><span>${esc(i.tekst)} · ${i.dag}</span><b>${uurTekst(i.minuten)}</b></li>`).join("")}</ul>`;
      if (nieuw.length) { klaar = { ...gegevens, items }; knop.textContent = "Uren toevoegen"; }
      return false;
    } });
  const knop = form.querySelector("button.primary"), proef = form.querySelector("[data-proef]");
  form.oninput = () => { klaar = null; proef.replaceChildren(); knop.textContent = "Controleren"; };
}

export function cijfers(uren, afspraken, van, tot) {
  const vast = afspraken.filter((a) => a.soort === "maand" && a.begin <= tot && (!a.eind || a.eind >= van));
  const inbegrepen = uren.filter((u) => u.afspraak), los = uren.filter((u) => u.declarabel && !u.afspraak);
  const som = (lijst, veld) => lijst.reduce((s, u) => s + u[veld], 0);
  return { minuten: som(uren, "minuten"), inbegrepen: som(inbegrepen, "minuten"), los: som(los, "minuten"), vast: som(vast, "bedrag"), variabel: som(los, "bedrag"), zonderTarief: los.filter((u) => u.tarief == null).length };
}

export function maandstaat({ api, esc, venster }, k, maand) {
  const form = venster(`<h3 data-teken="werk">Maandstaat · ${esc(k.naam)}</h3><label>Maand<input type="month" name="maand" value="${maand}"></label>
    <label>Interne kosten per uur (€)<input name="kosten" inputmode="decimal" placeholder="Bijv. 45,00"></label><div aria-live="polite" data-cijfers></div>`);
  const uit = form.querySelector("[data-cijfers]");
  let nr = 0;
  async function laad() {
    const n = ++nr, m = form.elements.maand.value; uit.replaceChildren();
    if (!/^\d{4}-\d\d$/.test(m)) return;
    const van = m + "-01", tot = m + "-" + new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
    const [a, u] = await Promise.all([api(`/api/klanten/${k.id}/afspraken?dag=${van}`), api(`/api/uren?klant=${k.id}&van=${van}&tot=${tot}&aantal=500`)]);
    if (nr !== n) return;
    if (u.items.length !== u.totaal) { uit.textContent = "Meer dan 500 werkregels. Gebruik de volledige urenexport."; return; }
    const c = cijfers(u.items, a.items, van, tot);
    const toon = () => {
      const prijs = form.elements.kosten.value, rij = (naam, waarde) => `<li class="werk-veld"><small>${naam}</small><b>${waarde}</b></li>`;
      const omzet = c.vast + c.variabel;
      uit.innerHTML = `<ul class="werk-velden">${rij("Gewerkt", uurTekst(c.minuten))}${rij("Inbegrepen", uurTekst(c.inbegrepen))}${rij("Los te rekenen uren", uurTekst(c.los))}${rij("Maandafspraken", euro(c.vast))}${rij("Losse uren", euro(c.variabel))}${prijs && !c.zonderTarief ? rij("Geschatte marge", euro(omzet - Math.round(leesEuro(prijs) * c.minuten / 60))) : ""}</ul>
        ${c.zonderTarief ? "<p>Er ontbreken uurtarieven.</p>" : ""}
        <p class="note">Raming vóór btw. Maandafspraken tellen volledig mee, ook in een deelmaand. De verkoop van urenkaarten telt niet mee.</p>
        <a class="ghost" href="/api/uren/export.csv?klant=${k.id}&van=${van}&tot=${tot}" download>Uren downloaden</a>`;
    };
    form.elements.kosten.oninput = () => { try { toon(); } catch (e) { uit.textContent = e.message; } }; toon();
  }
  form.elements.maand.onchange = () => { form.elements.kosten.oninput = null; laad().catch((e) => { uit.textContent = e.message; }); };
  form.elements.maand.onchange();
}
