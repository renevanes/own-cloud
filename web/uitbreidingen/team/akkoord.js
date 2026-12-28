import { icoon } from "/shared/iconen.js";

/** Akkoord vragen op een bestand (src/team/akkoord.ts): wat je zelf nog moet bekijken, en wat jij vroeg. Vragen begint bij Bestanden. */
export function maakAkkoord({ api, esc, delen, vraag, kiesMensen, gekozen, dag, vandaag, stand, knop, opnieuw }) {
  let door = false, items = [];
  const stip = (w) => (w.antwoord === null ? 2 : w.oud ? 1 : w.antwoord ? 3 : 0);
  const zegt = (w) => (w.antwoord === null ? "Nog geen antwoord" : `${w.antwoord ? "Is akkoord" : "Is niet akkoord"}${w.oud ? ", maar het bestand is daarna gewijzigd" : ""}`);
  function rij(a, i) {
    const ik = a.wie.find((w) => w.ik), ja = a.wie.filter((w) => w.antwoord && !w.oud).length, te = !door && ik && a.bestand && (ik.antwoord === null || ik.oud);
    const onder = door ? `${ja} van de ${a.wie.length} akkoord` : te ? `${esc(a.van.naam)} vraagt je akkoord` : `${esc(a.van.naam)} · ${zegt(ik)}`;
    return `<li class="deel-rij"><button type="button" class="meer-row" data-open="${i}">${icoon("bestand")}<span class="grow"><b>${esc(a.naam)}</b><small>${onder}${a.tot ? ` · <span class="${a.tot < vandaag() && (door ? ja < a.wie.length : te) ? "error" : ""}">voor ${dag(a.tot)}</span>` : ""}</small></span>${icoon("rechts", "chev")}</button></li>`;
  }
  async function teken(vak, sub, nog) {
    door = sub === "door"; knop("");
    const r = await api(`/api/team/akkoord?voor=${door ? "door" : "mij"}`); if (!nog()) return; items = r.items;
    vak.innerHTML = `<div class="chips"><a href="#deel/team/akkoord" ${door ? "" : 'class="active" aria-current="page"'}>Aan mij gevraagd</a><a href="#deel/team/akkoord/door" ${door ? 'class="active" aria-current="page"' : ""}>Door mij gevraagd</a></div>
      ${items.length ? `<ul class="team-lijst">${items.map(rij).join("")}</ul>${r.meer ? `<p class="muted">Je ziet de nieuwste ${items.length}.</p>` : ""}` : `<p class="muted">${door ? "Je hebt nog niemand om akkoord gevraagd." : "Er wacht niets op jouw akkoord."}</p>`}
      <p class="muted">Zelf iets vragen? Kies bij <a href="#bestanden">Bestanden</a> de drie puntjes achter een bestand en dan Akkoord vragen.</p>`;
    vak.querySelector("ul")?.addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (b) open(items[b.dataset.open]); });
  }
  function open(a) {
    const ik = a.wie.find((w) => w.ik), te = !a.van.ik && ik && a.bestand && (ik.antwoord === null || ik.oud);
    const form = vraag(esc(a.naam), `${a.vraag ? `<p class="team-tekst">${esc(a.vraag)}</p>` : ""}
      <ul class="team-lijst">${a.wie.map((w) => `<li class="deel-rij"><i class="team-stip" data-antwoord="${stip(w)}" aria-hidden="true"></i><span class="grow"><b>${esc(w.naam)}</b><small>${zegt(w)}${w.reden ? `: ${esc(w.reden)}` : ""}</small></span></li>`).join("")}</ul>
      ${a.bestand ? `<button type="button" class="ghost" data-kijk>${icoon("oog")}Bestand bekijken</button>` : `<p class="note">Dit bestand is weg of wordt niet meer met je gedeeld.</p>`}
      ${te ? `<label>Wat moet er anders? <small class="muted">Alleen nodig als je niet akkoord bent</small><textarea name="reden" rows="2" maxlength="1000"></textarea></label>
        <div class="row"><button type="button" class="ghost" data-goed="">Niet akkoord</button><span class="grow"></span><button type="button" class="primary" data-goed="1">Ik ben akkoord</button></div>` : ""}
      ${a.van.ik ? `<div class="row"><button type="button" class="ghost danger" data-weg>Vraag intrekken</button></div>` : ""}`, "", null, a.van.ik ? "Door jou gevraagd" : `Gevraagd door ${esc(a.van.naam)}`);
    form.onclick = async (e) => {
      const goed = e.target.closest("[data-goed]"), fout = form.querySelector(".error"); fout.textContent = "";
      try {
        if (e.target.closest("[data-kijk]")) { const f = await api(`/api/bestanden/${a.bestand.id}`); form.closest("dialog").close(); return delen.bestanden.view(f); }
        if (goed) await api(`/api/team/akkoord/${a.id}/antwoord`, { method: "POST", body: { goed: !!goed.dataset.goed, versie: a.bestand.versie, reden: goed.dataset.goed ? "" : form.elements.reden.value } });
        else if (e.target.closest("[data-weg]")) await api(`/api/team/akkoord/${a.id}`, { method: "DELETE" });
        else return;
        form.closest("dialog").close(); await opnieuw();
      } catch (err) { fout.textContent = err.message; }
    };
  }
  function nieuw(f) {
    vraag("Akkoord vragen", `<p><b>${esc(f.naam)}</b></p>${kiesMensen(stand().mensen.filter((m) => !m.ik))}
      <label>Vraag <small class="muted">Mag leeg blijven</small><textarea name="vraag" rows="2" maxlength="1000"></textarea></label><label>Antwoord voor <input type="date" name="tot" min="${vandaag()}"></label>`, "Vragen",
    async (v, form) => { await api("/api/team/akkoord", { method: "POST", body: { bestand: f.id, wie: gekozen(form), vraag: v.vraag.value, tot: v.tot.value || null } }); location.hash = "#deel/team/akkoord/door"; },
    "Wie het bestand nog niet heeft, kan het daarna lezen. Bij elk antwoord bewaren we over welke versie het ging.");
  }
  return { teken, nieuw };
}
