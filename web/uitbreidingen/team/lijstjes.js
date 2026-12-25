/** Iemand komt in dienst of gaat weg (src/team/lijstjes.ts): van een vast lijstje een gedeelde takenlijst maken, en het lijstje aanpassen. */
export function maakLijstjes({ api, esc, vraag, kiesMensen, gekozen, vandaag, stand, dialog }) {
  const NAAM = { in: "In dienst", uit: "Uit dienst" };
  async function open(soort = "in") {
    const s = stand(), form = vraag("In of uit dienst", `<div class="team-soort" role="radiogroup" aria-label="Soort">${Object.entries(NAAM).map(([k, n]) => `<label class="check"><input type="radio" name="soort" value="${k}" ${k === soort ? "checked" : ""}><span>${n}</span></label>`).join("")}</div>
      <label>Om wie gaat het? <input name="naam" maxlength="80" required></label><label><span data-dag></span><input type="date" name="dag" value="${vandaag()}" required></label>${kiesMensen(s.mensen.filter((m) => !m.ik), "Wie helpt mee")}
      ${s.eigenaar ? `<p class="muted" data-over hidden>Het account zelf draag je over of sluit je bij <a href="#instellingen/gebruikers" data-dicht>Gebruikers</a>.</p><button type="button" class="ghost" data-pas>Lijstje aanpassen</button>` : ""}`, "Lijst maken",
    async (v, f) => { const r = await api("/api/team/lijstjes", { method: "POST", body: { soort: v.soort.value, naam: v.naam.value, dag: v.dag.value, met: gekozen(f) } }); setTimeout(() => { location.hash = `#taken/lijst-${r.lijst}`; }); },
    "Je krijgt een takenlijst met een datum per taak. Kies je één ander, dan staan de taken op diens naam.");
    const bij = () => { form.querySelector("[data-dag]").textContent = form.elements.soort.value === "in" ? "Eerste werkdag" : "Laatste werkdag"; const o = form.querySelector("[data-over]"); if (o) o.hidden = form.elements.soort.value === "in"; };
    form.onchange = bij; bij();
    form.querySelector("[data-pas]")?.addEventListener("click", () => pas(form.elements.soort.value));
  }
  /** Eén taak per regel, met ervoor hoeveel dagen ervoor of erna. */
  async function pas(soort) {
    let r; try { r = await api("/api/team/lijstjes"); } catch (err) { dialog.querySelector(".error").textContent = err.message; return; }
    const form = vraag(NAAM[soort], `<label>Taken <textarea name="regels" rows="9" spellcheck="false">${esc(r[soort].map((x) => `${x.dagen} ${x.titel}`).join("\n"))}</textarea></label>${r.eigen ? `<button type="button" class="ghost" data-terug>Weer zoals het was</button>` : ""}`, "Opslaan",
    async (v) => {
      const regels = v.regels.value.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => { const m = /^([+-]?\d{1,3})\s+(.+)$/.exec(x); return { dagen: m ? Number(m[1]) : 0, titel: m ? m[2] : x }; });
      await api("/api/team/lijstjes", { method: "PUT", body: { [soort]: regels } });
    }, "Eén taak per regel. Het getal ervoor is het aantal dagen na de eerste of laatste werkdag; met een min ervoor is het eerder.");
    form.querySelector("[data-terug]")?.addEventListener("click", async () => { try { await api("/api/team/lijstjes", { method: "PUT", body: { standaard: true } }); pas(soort); } catch (err) { form.querySelector(".error").textContent = err.message; } });
  }
  return { open };
}
