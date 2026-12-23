import { phoneScreen } from "./fold.js";
const PER_PAGINA = 7;
export function createContacts({ api, esc }) {
  const form = document.querySelector("#contactForm"), root = document.querySelector("#contactList"), status = document.querySelector("#contactMessage");
  let rows = [], pagina = 0, zoek = "";
  // Telefoon: eerst je contacten (met zoeken, een paar per bladzijde), het formulier pas bij een nieuw of gekozen contact.
  // Altijd gemaakt (CSS verbergt ze op een breed scherm): draaien of uitvouwen van de telefoon mag niets onbereikbaar maken.
  const tab = document.querySelector("#tab-contacten"), bar = document.createElement("div"), pager = document.createElement("div");
  bar.className = "contact-bar"; bar.innerHTML = `<input type="search" placeholder="Zoeken in contacten" aria-label="Zoeken in contacten"><button type="button" class="primary">Nieuw</button>`;
  pager.className = "contact-pager"; pager.innerHTML = `<button type="button" class="ghost" data-blad="-1">Vorige</button><span class="muted"></span><button type="button" class="ghost" data-blad="1">Volgende</button>`;
  root.before(bar); root.after(pager);
  bar.querySelector("input").oninput = (e) => { zoek = e.target.value.trim().toLowerCase(); pagina = 0; draw(); };
  bar.querySelector("button").onclick = () => { form.reset(); edit(true); };
  pager.onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { pagina += Number(b.dataset.blad); draw(); } };
  matchMedia("(max-width: 900px)").addEventListener("change", () => draw());
  function edit(on) { tab.classList.toggle("bewerken", on); if (on && phoneScreen()) { status.textContent = ""; form.elements.name.focus(); } }
  function draw() {
    let list = rows;
    const small = phoneScreen();
    form.querySelector("[type=reset]").textContent = small ? "Terug" : "Nieuw contact";
    if (small) {
      list = rows.filter((c) => !zoek || `${c.name} ${c.email} ${c.phone}`.toLowerCase().includes(zoek));
      const bladen = Math.max(1, Math.ceil(list.length / PER_PAGINA));
      pagina = Math.min(Math.max(pagina, 0), bladen - 1);
      pager.hidden = bladen < 2; pager.querySelector("span").textContent = `${pagina + 1} van ${bladen}`;
      pager.querySelector('[data-blad="-1"]').disabled = !pagina; pager.querySelector('[data-blad="1"]').disabled = pagina >= bladen - 1;
      list = list.slice(pagina * PER_PAGINA, (pagina + 1) * PER_PAGINA);
    }
    root.innerHTML = list.map((c) => `<li><button class="ghost grow" data-edit="${esc(c.id)}"><b>${esc(c.name)}</b><small>${esc(c.email)}${c.phone ? " · " + esc(c.phone) : ""}</small></button><button class="ghost danger" data-delete="${esc(c.id)}">Verwijderen</button></li>`).join("") || `<li>${zoek ? "Niets gevonden." : "Je adresboek is nog leeg."}</li>`;
  }
  async function load() {
    try { rows = await api("/api/contacts");
      draw();
    } catch (err) { status.textContent = err.message; }
  }
  form.onsubmit = async (e) => {
    e.preventDefault(); const f = form.elements, id = f.id.value;
    try { const r = await api(id ? `/api/contacts/${id}` : "/api/contacts", { method: id ? "PUT" : "POST", body: { name: f.name.value, email: f.email.value, phone: f.phone.value, ...(id ? { revision: Number(f.revision.value) } : {}) } });
      form.reset(); edit(false); status.textContent = r.queued ? "Wijziging staat op dit apparaat in de wachtrij." : "Contact opgeslagen."; load();
    } catch (err) { status.textContent = err.message; }
  };
  const bewerk = (c) => { for (const key of ["id", "revision", "name", "email", "phone"]) form.elements[key].value = c[key] ?? ""; edit(true); form.elements.name.focus(); };
  /** Vanuit zoeken: haal de nieuwste versie op en open dit contact. */
  async function open(id) {
    await load(); const c = rows.find((r) => r.id === id);
    if (c) bewerk(c); else status.textContent = "Dit contact bestaat niet meer.";
  }
  root.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return; const c = rows.find((r) => r.id === (b.dataset.edit ?? b.dataset.delete)); if (!c) return;
    if (b.dataset.edit) bewerk(c);
    if (b.dataset.delete && confirm(`Contact ${c.name} verwijderen?`)) try { await api(`/api/contacts/${c.id}`, { method: "DELETE", headers: { "If-Match": `"contact-${c.id}-${c.revision}"` } }); load(); } catch (err) { status.textContent = err.message; }
  };
  form.querySelector("[type=reset]").addEventListener("click", () => edit(false));
  form.onreset = () => { queueMicrotask(() => { form.elements.id.value = ""; form.elements.revision.value = ""; }); };
  return { load, ververs: load, open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createContacts };
