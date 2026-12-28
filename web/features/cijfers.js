/** Meehelpen (src/cijfers): zelf kiezen of er geteld wordt welke functies je opent, en precies zien wat dat is. */
function maak({ api, esc, me, section }) {
  const root = section("cijfers", "Meehelpen"), gemeld = new Set();

  function teken(d) {
    me().cijfers = d.aan;
    const naam = new Date(`${d.maand}-15T12:00`).toLocaleDateString(document.documentElement.lang || "nl", { month: "long", year: "numeric" });
    root.innerHTML = `<h2>Meehelpen</h2><p class="muted">Laat zien welke functies je gebruikt, dan is te zien wat het meest helpt. Dit staat uit tot jij het aanzet, en niemand anders kan dat voor je doen.</p>
      ${d.reden ? `<p class="note">${esc(d.reden)}</p>` : ""}
      <label class="check"><input type="checkbox" ${d.aan ? "checked" : ""} ${d.reden && !d.aan ? "disabled" : ""}> Tel mee welke functies ik open</label><p class="error" role="alert"></p>
      <p>${d.aanbieder ? "Na afloop van de maand gaat er één optelling naar je aanbieder, zoals: Mail, 3 mensen. Zonder namen, en je aanbieder bewaart niet uit welke cloud het komt." : "Deze cloud hoort niet bij een aanbieder. Er gaat dus niets naar buiten."}</p>
      ${d.aan ? `<h3>${esc(`Geteld in ${naam}`)}</h3><p>${esc(d.gemeten.join(", ")) || "Nog niets"}</p>` : ""}
      <details><summary>Wat er geteld kan worden</summary><p class="muted">${esc(d.kan.join(", "))}</p></details>
      <p class="muted">Nooit: wat je leest, schrijft of zoekt, hoe vaak of hoe laat. Zet je het uit, dan is alles wat hier geteld is meteen weg.</p>`;
  }
  root.addEventListener("change", async (e) => {
    if (e.target.type !== "checkbox") return;
    const v = e.target; v.disabled = true;
    try { gemeld.clear(); teken(await api("/api/gebruikscijfers", { method: "PUT", body: { aan: v.checked } })); } catch (err) { v.disabled = false; v.checked = !v.checked; root.querySelector(".error").textContent = err.message; }
  });
  return {
    async show(naam) { if (naam === "cijfers") try { teken(await api("/api/gebruikscijfers")); } catch (err) { root.innerHTML = `<h2>Meehelpen</h2><p class="error" role="alert">${esc(err.message)}</p>`; } },
    /** Aangeroepen bij elke wissel van scherm (schermen/tabs.js). Doet niets als je dit niet aanzette. */
    open(tab, sub) {
      if (!me()?.cijfers) return;
      const f = tab === "instellingen" ? sub?.split("/")[0] : tab === "deel" ? `deel-${sub.split("/")[0]}` : tab;
      if (!f || gemeld.has(f)) return;
      gemeld.add(f); api("/api/gebruikscijfers", { method: "POST", body: { functie: f } }).catch(() => {});
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => d.show(naam) };
