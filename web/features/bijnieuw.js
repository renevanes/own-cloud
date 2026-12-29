/** Bij Gebruiker toevoegen: meteen een rol, groepen en ruimte meegeven. Het formulier zelf staat in schermen/gebruikers.js. */

function maak({ api, esc }) {
  const vak = () => document.querySelector("#userMeer"), GB = 1e9;
  let laatste = 0;
  async function toon(d) {
    const deze = ++laatste, [{ groepen }, { rollen }] = await Promise.all([api("/api/groepen").catch(() => ({ groepen: [] })), api("/api/rechten").catch(() => ({ rollen: [] }))]);
    // Vult de eigenaar het net in, dan blijft het staan.
    if (deze !== laatste || (vak().open && vak().querySelector("select"))) return;
    vak().querySelector("div").innerHTML = `${rollen.length ? `<label>Rol<select name="rol">${rollen.map((r) => `<option value="${esc(r.id)}">${esc(r.naam)}</option>`).join("")}</select><small id="rolUitleg"></small></label>` : ""}
      ${groepen.length ? `<fieldset class="postvak-leden"><legend>Groepen</legend>${groepen.map((g) => `<label class="check"><input type="checkbox" name="groep" value="${g.id}"> ${esc(g.naam)}</label>`).join("")}</fieldset>` : ""}
      <label>Ruimte<select name="ruimte"><option value="">${d.defaultLimit ? `Standaard, ${Math.round(d.defaultLimit / GB)} GB` : "Standaard, geen limiet"}</option>${[5, 10, 25, 50, 100, 250, 500, 1000].map((n) => `<option value="${n * GB}">${n} GB</option>`).join("")}</select></label>`;
    const rol = vak().querySelector("[name=rol]"), uitleg = () => { vak().querySelector("#rolUitleg").textContent = rollen.find((r) => r.id === rol.value).uitleg; };
    if (rol) { rol.onchange = uitleg; uitleg(); }
  }
  return {
    toon,
    /** Wat er bij het toevoegen meegaat; alleen wat afwijkt van gewoon. Daarna klapt het weer dicht. */
    keuzes() {
      const rol = vak().querySelector("[name=rol]")?.value, ruimte = Number(vak().querySelector("[name=ruimte]")?.value), groepen = [...vak().querySelectorAll("[name=groep]:checked")].map((g) => Number(g.value));
      return { ...(rol && rol !== "lid" ? { rol } : {}), ...(groepen.length ? { groepen } : {}), ...(ruimte ? { ruimte } : {}) };
    },
    klaar() { vak().open = false; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
