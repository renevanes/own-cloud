import { icoon } from "/shared/iconen.js";

/** Klaarzetten (src/sets): kies wat voor bedrijf of club je hebt, zie wat er komt, en zet het neer. Alleen voor de eigenaar. */
const DEEL = { ruimtes: "Ruimtes en spullen", mappen: "Mappen", agendas: "Agenda's", lijsten: "Takenlijsten", boeken: "Boekingspagina, nog uit; aanzetten kan bij Agenda" };
const NAAR = [["ruimtes", "#instellingen/samenplannen", "Ruimtes"], ["mappen", "#bestanden", "Bestanden"], ["agendas", "#agenda", "Agenda"], ["lijsten", "#taken", "Taken"]];

function maak({ api, esc, section }) {
  const root = section("klaarzetten", "Klaarzetten"); let sets = [], groepen = [], groep = 0, open = null, klaar = null;
  function teken() {
    const s = sets.find((x) => x.id === open);
    root.innerHTML = `<h2>Klaarzetten</h2>${!s ? `<p class="muted">Kies wat het meest op jouw bedrijf of club lijkt. Je ziet eerst wat er komt.</p>
      ${groepen.length ? `<label>Voor wie<select name="groep"><option value="0">Voor mezelf</option>${groepen.map((g) => `<option value="${g.id}" ${g.id === groep ? "selected" : ""}>Voor de groep ${esc(g.naam)}</option>`).join("")}</select></label>` : ""}
      <ul class="file-list">${sets.map((x) => `<li><button type="button" class="meer-row" data-set="${esc(x.id)}">${icoon(x.icoon)}<span class="grow"><b>${esc(x.naam)}</b><small>${esc(x.uitleg)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`
      : klaar ? `<p>${klaar.aantal ? (groep ? "Het staat klaar. Iedereen in de groep kan erbij." : "Het staat klaar. Je kunt alles wijzigen of weggooien.") : "Alles stond er al."}</p><div class="row wrap">${NAAR.filter(([d]) => klaar.delen.includes(d)).map(([, naar, naam]) => `<a class="btn ghost" href="${naar}">${naam}</a>`).join("")}</div><p><button type="button" class="ghost" data-terug>Terug</button></p>`
      : `<p class="muted"><b>${esc(s.naam)}</b>. Haal een vinkje weg bij wat je niet nodig hebt.</p><form>${s.delen.map((d) => { const nieuw = d.dingen.filter((x) => !x.er); return `<label class="check"><input type="checkbox" name="deel" value="${d.id}" ${nieuw.length ? "checked" : "disabled"}><span><b>${DEEL[d.id]}</b><small class="muted" style="display:block">${nieuw.length ? esc(nieuw.map((x) => x.naam).join(", ")) : "Staat er al"}</small></span></label>`; }).join("")}
        <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Terug</button><span class="grow"></span><button class="primary">Klaarzetten</button></div></form>`}`;
  }
  async function show() { open = null; klaar = null; try { ({ sets, groepen } = await api(`/api/sets${groep ? `?groep=${groep}` : ""}`)); teken(); } catch (err) { root.innerHTML = `<h2>Klaarzetten</h2><p class="error" role="alert">${esc(err.message)}</p>`; groep = 0; } }
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-set]"); if (b) { open = b.dataset.set; teken(); } else if (e.target.closest("[data-terug]")) show(); });
  root.addEventListener("change", (e) => { if (e.target.name === "groep") { groep = Number(e.target.value); show(); } });
  root.addEventListener("submit", async (e) => {
    e.preventDefault(); const delen = [...root.querySelectorAll("[name=deel]:checked")].map((i) => i.value), knop = root.querySelector("button.primary");
    if (!delen.length) { root.querySelector(".error").textContent = "Kies minstens één onderdeel"; return; }
    knop.disabled = true;
    try { klaar = { delen, aantal: (await api(`/api/sets/${open}`, { method: "POST", body: { delen, ...(groep ? { groep } : {}) } })).gemaakt }; teken(); } catch (err) { root.querySelector(".error").textContent = err.message; knop.disabled = false; }
  });
  return { show };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "klaarzetten") d.show(); } };
