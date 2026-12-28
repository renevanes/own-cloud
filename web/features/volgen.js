/** Agenda's die zichzelf vullen (src/calendar/volgen.ts): kiezen wat je volgt, en zien of het nog lukt. */
const REGIOS = { noord: "Regio noord", midden: "Regio midden", zuid: "Regio zuid" };
const UITLEG = { adres: "Volgt een agenda op internet", vakanties: "Schoolvakanties van de Rijksoverheid", feestdagen: "Officiële feestdagen in Nederland", verjaardagen: "Verjaardagen uit je contacten", rooster: "Je diensten uit het rooster van je werk" };
const BIJHOUDEN = "#instellingen/bijhouden";

export function createVolgen({ api, esc, open, head, act, fault, attempt, klaar, $ }) {
  const volg = (body) => attempt(async () => { await api("/api/agenda-volgen", { method: "POST", body }); await klaar(); });

  /** Wat er te kiezen valt; wat je al volgt staat er niet meer bij. */
  function kies(rows) {
    const al = new Set(rows.filter((c) => c.role !== "owner" && c.volgt && !c.ownerName).map((c) => c.volgt.soort));
    open(`${head("Agenda volgen", "Deze agenda's houden zichzelf bij. Je kunt er niets in wijzigen.")}<ul class="files-acts">
      ${act("dienst", "herhaal", "Van Google, iCloud of een andere dienst")}${act("adres", "link", "Van een club, school of je werk")}${act("vakanties", "zon", "Schoolvakanties")}${al.has("feestdagen") ? "" : act("feestdagen", "agenda", "Feestdagen")}${al.has("verjaardagen") ? "" : act("verjaardagen", "contacten", "Verjaardagen uit je contacten")}</ul>${fault}`);
    $("ul").onclick = (e) => {
      const b = e.target.closest("[data-act]"), a = b?.dataset.act; if (!a) return;
      if (a === "dienst") { b.closest("dialog").close(); location.hash = BIJHOUDEN; return; }
      if (a === "adres") return adres(); if (a === "vakanties") return regio();
      b.disabled = true; volg({ soort: a }).finally(() => { b.disabled = false; });
    };
  }
  function formulier(html, lees) {
    open(html);
    $("form").onsubmit = (e) => { e.preventDefault(); const b = $("form button.primary"); b.disabled = true; $(".error").textContent = ""; volg(lees(e.target.elements)).finally(() => { b.disabled = false; }); };
  }
  const knoppen = `${fault}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Volgen</button></div>`;
  const adres = () => formulier(`${head("Agenda volgen", "Zoek op de site van de agenda naar iCal, .ics of abonneren, en kopieer die link.")}<form>
    <label>Adres van de agenda<input name="bron" required maxlength="2000" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://…"></label><label>Naam<input name="naam" required maxlength="120" autocomplete="off" placeholder="Bijvoorbeeld Voetbalclub"></label>${knoppen}</form>`, (f) => ({ soort: "adres", bron: f.bron.value, naam: f.naam.value }));
  const regio = () => formulier(`${head("Schoolvakanties", "In welke regio staat de school?")}<form><label>Regio<select name="bron">${Object.entries(REGIOS).map(([k, n]) => `<option value="${k}" ${k === "midden" ? "selected" : ""}>${n}</option>`).join("")}</select></label>${knoppen}</form>`, (f) => ({ soort: "vakanties", bron: f.bron.value }));

  /** Onder de naam van een agenda die je volgt: waar hij vandaan komt en of het lukt. */
  function stand(v) {
    const wat = v.soort === "dienst" ? `Komt van ${esc(v.bron)}. <a href="${BIJHOUDEN}">Bijhouden</a>` : v.soort === "adres" ? `Volgt ${esc(v.bron)}` : v.soort === "vakanties" ? REGIOS[v.bron] : UITLEG[v.soort];
    return `<p class="muted">${wat}${v.gelukt ? `<br>Bijgewerkt op ${new Date(v.gelukt).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}` : ""}</p>${v.fout ? `<p class="note">${esc(v.fout)}</p>` : ""}`;
  }
  const nu = (c) => attempt(async () => { const v = await api(`/api/agenda-volgen/${c.id}/nu`, { method: "POST", body: {} }); await klaar(false); return v; });
  return { kies, stand, nu };
}
