import { icoon } from "/shared/iconen.js";

/** Veel mensen tegelijk toevoegen (POST /api/users/veel): een lijst plakken of een bestand kiezen, nakijken, en voor iedereen een uitnodigingslink. */
const HOOFD = /^(naam|name|voornaam|display ?name)$/i;
/** Naam; adres; bedrijfsadres; groepen; rol; ruimte. Met puntkomma's, tabs of komma's, zoals Excel en Google het bewaren. Zonder adres maken we er een van de naam. */
export function leesLijst(tekst) {
  const regels = tekst.replace(/^\uFEFF/, "").split(/\r?\n/).filter((r) => r.trim()), teken = ["\t", ";", ","].find((t) => regels.some((r) => r.includes(t))) ?? "\t";
  const rijen = regels.map((r) => { const uit = []; let vak = "", dicht = false; for (const c of r) if (c === '"') dicht = !dicht; else if (c === teken && !dicht) { uit.push(vak); vak = ""; } else vak += c; return [...uit, vak].map((x) => x.trim()); });
  if (HOOFD.test(rijen[0]?.[0] ?? "")) rijen.shift();
  return rijen.map(([name = "", adres = "", bedrijf = "", groepen = "", rol = "", ruimte = ""]) => ({ name, localpart: adres || name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, ""), bedrijf, groepen, rol, ruimte }));
}

function createMensenveel({ api, esc }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "veelDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), kop = `<div class="row"><h3 class="grow">Veel mensen tegelijk</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  let tekst = "", klaar = () => {};
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) dialog.close(); });
  dialog.addEventListener("close", () => klaar());

  function begin(fout = "") {
    dialog.innerHTML = `${kop}<p class="muted">Eén persoon per regel: naam, mailadres in deze cloud, en als je wilt het adres van het bedrijfsaccount. Zonder mailadres maken we er een van de naam.</p>
      <details class="fold"><summary>Ook groep, rol of ruimte</summary><p class="muted">Zet er nog drie vakken achter: de groepen (met een komma ertussen), de rol (lid, betaler, controleur of administratie) en hoeveel GB iemand mag gebruiken. Wat je leeg laat, blijft gewoon.</p><p class="muted">Sanne de Boer; sanne; ; Verkoop, Kantoor; lid; 50</p></details>
      <form><textarea name="lijst" rows="8" required spellcheck="false" aria-label="Lijst met mensen" placeholder="Bijvoorbeeld:&#10;Sanne de Boer; sanne; sanne@bedrijf.nl">${esc(tekst)}</textarea><label class="link veel-bestand">Of kies een bestand uit Excel (csv)<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden></label><p class="error" role="alert">${esc(fout)}</p><div class="row"><span class="grow"></span><button class="primary">Nakijken</button></div></form>`;
    $("input[type=file]").onchange = async (e) => { const f = e.target.files[0]; if (f) $("textarea").value = (await f.text()).slice(0, 200_000); };
    $("form").onsubmit = async (e) => {
      e.preventDefault(); tekst = $("textarea").value; const mensen = leesLijst(tekst);
      if (!mensen.length || mensen.length > 200) return begin("Zet er minstens 1 en hooguit 200 mensen in.");
      try { nakijken(await api("/api/users/veel", { method: "POST", body: { mensen, proef: true } })); } catch (err) { $(".error").textContent = err.message; }
    };
    if (!dialog.open) dialog.showModal();
  }
  function nakijken({ rijen, fout }) {
    const mis = rijen.filter((r) => r.fout), goed = !mis.length && !fout, eerst = [...mis, ...rijen.filter((r) => !r.fout)];
    dialog.innerHTML = `${kop}<p>${goed ? (rijen.length === 1 ? "1 persoon staat klaar." : `${rijen.length} mensen staan klaar.`) : mis.length ? (mis.length === 1 ? "1 regel klopt nog niet." : `${mis.length} regels kloppen nog niet.`) : ""}</p>${fout ? `<p class="error" role="alert">${esc(fout)}</p>` : ""}
      <ul class="feature-list veel-lijst">${eerst.map((r) => `<li><span class="grow">${esc(r.name || "Zonder naam")}<small>${esc([r.localpart, r.bedrijf, r.groepen, r.rol, r.ruimte && `${r.ruimte.replace(/\s*gb$/i, "")} GB`].filter(Boolean).join(" · "))}</small>${r.fout ? `<small class="error">${esc(r.fout)}</small>` : ""}</span></li>`).join("")}</ul>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-terug>Lijst wijzigen</button><span class="grow"></span>${goed ? '<button type="button" class="primary" data-doe>Toevoegen</button>' : ""}</div>`;
    $("[data-terug]").onclick = () => begin();
    if (goed) $("[data-doe]").onclick = async (e) => { e.target.disabled = true; try { links((await api("/api/users/veel", { method: "POST", body: { mensen: rijen.map(({ fout, ...r }) => r) } })).mensen); } catch (err) { e.target.disabled = false; $("[role=alert]").textContent = err.message; } };
  }
  function links(mensen) {
    tekst = "";
    const cel = (s) => `"${String(s).replace(/^[=+\-@\t]/, "'$&").replaceAll('"', '""')}"`, csv = `\uFEFF${[["Naam", "Mailadres", "Link"], ...mensen.map((m) => [m.name, m.address, m.inviteUrl])].map((r) => r.map(cel).join(";")).join("\r\n")}\r\n`;
    dialog.innerHTML = `${kop}<p>${mensen.length === 1 ? "1 persoon is toegevoegd." : `${mensen.length} mensen zijn toegevoegd.`} Geef ieder zijn eigen link. Hij werkt één keer en is een week geldig. Wie een bedrijfsaccount heeft, kan daar meteen mee inloggen.</p>
      <ul class="feature-list veel-lijst">${mensen.map((m, i) => `<li><span class="grow">${esc(m.name)}<small>${esc(m.address)}</small></span><button type="button" class="ghost" data-kopie="${i}">Kopiëren</button></li>`).join("")}</ul>
      <div class="row"><button type="button" class="ghost" data-csv>${icoon("download")} Alle links als bestand</button><span class="grow"></span><button type="button" class="primary" data-dicht>Klaar</button></div>`;
    $("ul").onclick = (e) => { const b = e.target.closest("[data-kopie]"); if (b) { navigator.clipboard?.writeText(mensen[Number(b.dataset.kopie)].inviteUrl).catch(() => {}); b.textContent = "Gekopieerd"; } };
    $("[data-csv]").onclick = () => { const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" })), a = document.createElement("a"); a.href = url; a.download = "uitnodigingen.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  }
  document.querySelector("#userForm").insertAdjacentHTML("afterend", `<button type="button" class="ghost" id="userVeel">${icoon("personen")}Veel mensen tegelijk toevoegen</button>`);
  return { open(na) { klaar = na; begin(); }, /** De links voor wie er net bij kwam, ook van een ander scherm (bedrijfover.js). */ links(mensen) { klaar = () => {}; links(mensen); if (!dialog.open) dialog.showModal(); } };
}

export const onderdeel = { maak: createMensenveel };
