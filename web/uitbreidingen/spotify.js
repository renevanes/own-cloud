import { icoon } from "/shared/iconen.js";
import { deelScherm, keus, leeg } from "/shared/deelscherm.js";
import { beeldVak } from "/shared/speler.js";

export const onderdeel = { maak: createSpotify, stijl: true };
const DELEN = [["", "Lijsten"], ["bieb", "Bibliotheek"], ["koppeling", "Koppeling"]];
const SOORT = {
  tracks: ["Nummers die je leuk vindt", "ster"], albums: ["Albums", "geluid"], artists: ["Artiesten die je volgt", "personen"], shows: ["Podcasts die je volgt", "radio"], episodes: ["Bewaarde afleveringen", "radio"], audiobooks: ["Luisterboeken", "boek"], geluisterd: ["Laatst geluisterd", "klok"],
  "top-artists-short": ["Topartiesten van 4 weken", "personen"], "top-artists-medium": ["Topartiesten van 6 maanden", "personen"], "top-artists-long": ["Topartiesten van een jaar", "personen"], "top-tracks-short": ["Topnummers van 4 weken", "geluid"], "top-tracks-medium": ["Topnummers van 6 maanden", "geluid"], "top-tracks-long": ["Topnummers van een jaar", "geluid"],
};

/** Spotify-backup (src/luisteren/spotify.ts). #deel/spotify/l<id> is een lijst, s-<soort> iets uit je bibliotheek, w-<soort> wat daaruit verdween. */
export function createSpotify(kit) {
  const { root, api, esc, melding } = kit, ds = deelScherm(kit, { id: "spotify", titel: "Spotify-backup", delen: DELEN }), { $, vak, dlg, ga } = ds;
  const st = { sub: "", alles: null, lijst: null, versie: 0, q: "", zichtbaar: false }; let beurt = 0, wacht, kijk;
  const zet = (url, method, body) => api(`/api/spotify${url}`, { method, body });
  const dag = (ms, uur) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }), ...(uur ? { hour: "2-digit", minute: "2-digit" } : {}) });
  const nummers = (n) => (n === 1 ? "1 nummer" : `${n} nummers`);

  // ───────── Schermen ─────────
  function lijsten() {
    const l = st.alles.lijsten; if (!l.length) return st.alles.koppeling?.aan ? leeg("muzieklijst", st.alles.bezig !== null ? "De eerste backup loopt." : "Er is nog geen backup.", st.alles.bezig !== null ? "" : `<button type="button" class="primary" data-doe="backup">Nu bewaren</button>`) : koppelen();
    const b = ds.bladen(l, ds.past(66, 300));
    return `${regelStand()}<ul class="file-list">${b.deze.map((x) => `<li class="${x.weg ? "weg" : ""}"><button type="button" class="file-row" data-lijst="${esc(x.id)}">${beeldVak(x.beeld, "muzieklijst")}<span class="grow"><b>${esc(x.naam)}</b><small>${x.weg ? "Niet meer in Spotify" : nummers(x.aantal)}${x.inhoud ? "" : " · alleen de naam"}</small></span></button></li>`).join("")}</ul>${b.knoppen}`;
  }
  function regelStand() {
    const { koppeling: k, bezig } = st.alles; if (bezig !== null) return `<p class="muted ds-uitleg">De backup loopt${bezig ? `: ${esc(bezig)}` : ""}…</p>`;
    if (!k?.aan) return `<p class="ds-uitleg error">${k ? "Koppel Spotify opnieuw om verder te gaan met bewaren." : "Er is geen koppeling. Wat bewaard is staat hier nog."} <a href="#deel/spotify/koppeling">Koppelen</a></p>`;
    return k.fout ? `<p class="ds-uitleg error">${esc(k.fout)}</p>` : k.gelukt ? `<p class="muted ds-uitleg">Bewaard op ${dag(k.gelukt, true)}. Elke dag vanzelf.</p>` : "";
  }
  const koppelen = () => `<ol class="sp-stappen"><li><b>Maak een app bij Spotify</b><span>Kies Create app. De naam mag je zelf bedenken. Je hebt er Premium voor nodig.</span><a class="btn ghost" href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer noopener">${icoon("extern")}Spotify openen</a></li>
      <li><b>Vul dit adres in bij Redirect URIs</b><span>Vink daar ook Web API aan.</span><span class="sp-adres"><code>${esc(st.alles.adres)}</code><button type="button" class="ghost icoonknop" data-doe="kopieer" aria-label="Adres kopiëren">${icoon("kopieer")}</button></span></li>
      <li><b>Plak hier de Client ID</b><span>Die staat bij Settings van je app.</span><form class="sp-form"><input name="clientId" aria-label="Client ID" autocomplete="off" autocapitalize="off" spellcheck="false" minlength="32" maxlength="40" required value="${esc(st.alles.koppeling?.clientId ?? "")}"><button class="primary">Koppelen</button></form></li></ol>`;
  function koppeling() {
    const k = st.alles.koppeling; if (!k?.aan) return `${k ? regelStand().replace(/ <a .*?<\/a>/, "") : ""}${koppelen()}`;
    return `<p>Gekoppeld als <b>${esc(k.naam)}</b>.</p>${regelStand()}<div class="row-actions"><button type="button" class="primary" data-doe="backup" ${st.alles.bezig !== null ? "disabled" : ""}>${icoon("ververs")}Nu bewaren</button><a class="btn ghost" href="/api/spotify/alles" download="spotify-backup.json">${icoon("download")}Alles downloaden</a><button type="button" class="ghost" data-doe="los">${icoon("los")}Ontkoppelen</button></div>
      <p class="muted ds-uitleg">Je cloud leest alleen mee. In Spotify verandert er pas iets als je zelf op Terugzetten tikt.</p>`;
  }
  function bieb() {
    const l = st.alles.bieb.flatMap((b) => [...(b.aantal ? [{ ...b, sub: `s-${b.soort}` }] : []), ...(b.weg ? [{ ...b, sub: `w-${b.soort}`, aantal: b.weg, uit: true }] : [])]), b = ds.bladen(l, ds.past(66, 300));
    return l.length ? `<ul class="file-list">${b.deze.map((x) => `<li><button type="button" class="file-row" data-ga="${x.sub}"><span class="tegel">${icoon(x.uit ? "prullenbak" : SOORT[x.soort][1])}</span><span class="grow"><b>${SOORT[x.soort][0]}</b><small>${x.uit ? `${x.aantal} niet meer in Spotify` : x.aantal}</small></span></button></li>`).join("")}</ul>${b.knoppen}` : leeg("muzieklijst", "Na de eerste backup staat hier wat je in Spotify bewaarde.");
  }
  const rijen = (l, podcasts) => l.map((x) => `<li><div class="file-row"><span class="grow"><b>${esc(x.n)}</b><small>${esc([x.a, x.al].filter(Boolean).join(" · "))}</small></span></div>${podcasts ? `<button type="button" class="ghost" data-podcast="${esc(x.u)}">Volgen</button>` : ""}</li>`).join("") || '<li class="files-empty">Niets gevonden.</li>';
  const zoekveld = (totaal, n) => (totaal > n || st.q ? `<input type="search" name="q" placeholder="Zoeken" aria-label="Zoeken" value="${esc(st.q)}">` : "");
  async function lijst(id) {
    const n = ds.past(66, 400), r = (st.lijst = await api(`/api/spotify/lijst/${encodeURIComponent(id)}?aantal=${n}&vanaf=${ds.blad * n}&q=${encodeURIComponent(st.q)}${st.versie ? `&versie=${st.versie}` : ""}`)), b = ds.bladen([], n, r.totaal), v = r.versies;
    const wat = (x) => `${dag(x.op)}: ${nummers(x.aantal)}${x.erbij || x.eraf ? ` (${[x.erbij && `+${x.erbij}`, x.eraf && `−${x.eraf}`].filter(Boolean).join(", ")})` : ""}`;
    return `<p class="muted ds-uitleg">${esc(r.lijst.eigenaar)}${r.lijst.weg ? ` · niet meer in Spotify sinds ${dag(r.lijst.weg)}` : ""}</p>${v.length > 1 ? keus("versie", "Versie", v.map((x) => [x.id, wat(x)]), r.versie) : ""}
      ${r.versie ? `<div class="row-actions sp-acties"><button type="button" class="${r.lijst.weg ? "primary" : "ghost"}" data-doe="terug">${icoon("terugdraai")}Terugzetten</button><a class="btn ghost" href="/api/spotify/lijst/${esc(r.lijst.id)}/csv?versie=${r.versie}" download="${esc(r.lijst.naam)}.csv">${icoon("download")}Downloaden</a>${r.lijst.weg ? "" : `<a class="btn ghost icoonknop" href="${esc(r.lijst.link)}" target="_blank" rel="noreferrer noopener" aria-label="Openen in Spotify" title="Openen in Spotify">${icoon("extern")}</a>`}</div>${zoekveld(r.totaal, n)}<ul class="file-list">${rijen(r.items)}</ul>${b.knoppen}` : leeg("muzieklijst", "Spotify geeft de nummers van deze lijst niet. Alleen de naam is bewaard.")}`;
  }
  async function soort(s, weg) {
    const n = ds.past(66, 330), r = await api(`/api/spotify/bieb/${s}?aantal=${n}&vanaf=${ds.blad * n}&q=${encodeURIComponent(st.q)}${weg ? "&weg=true" : ""}`), b = ds.bladen([], n, r.totaal);
    return `${weg ? `<div class="row-actions sp-acties"><button type="button" class="primary" data-doe="biebterug">${icoon("terugdraai")}Terugzetten in Spotify</button></div>` : ""}${zoekveld(r.totaal, n)}<ul class="file-list">${rijen(r.items, s === "shows" && kit.me().onderdelen?.includes("podcasts"))}</ul>${b.knoppen}`;
  }
  async function teken() {
    const mij = ++beurt, { sub } = st, l = /^l([A-Za-z0-9]+)$/.exec(sub), s = /^([sw])-([a-z-]+)$/.exec(sub); let html;
    try { if (!l && !s) st.alles = await api("/api/spotify"); html = l ? await lijst(l[1]) : s && SOORT[s[2]] ? await soort(s[2], s[1] === "w") : (({ bieb, koppeling })[sub] ?? lijsten)(); } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return; ds.kop(sub, l ? st.lijst?.lijst.naam : s ? SOORT[s[2]]?.[0] : undefined, !!(l || s));
    const actief = document.activeElement, veld = vak.contains(actief) && ["q", "clientId"].includes(actief.name) ? { naam: actief.name, w: actief.value } : null; vak.innerHTML = html;
    const terug = veld && $(`[name=${veld.naam}]`); if (terug) { terug.value = veld.w; terug.focus(); }
    // Zolang de backup loopt: meekijken.
    clearTimeout(kijk); if (!l && !s && st.alles?.bezig != null) kijk = setTimeout(() => { if (st.zichtbaar && !dlg.open) teken(); }, 1500);
  }

  // ───────── Knoppen ─────────
  const doe = {
    backup: async () => { await zet("/backup", "POST"); await teken(); },
    kopieer: async () => { await navigator.clipboard.writeText(st.alles.adres); melding("Het adres is gekopieerd.", null, 2500); },
    los: () => ds.venster("<h3>Spotify ontkoppelen?</h3><p>Er wordt dan niets meer bewaard. Wat er al bewaard is blijft hier staan.</p>", () => zet("/koppel", "DELETE"), { daarna: teken, knop: "Ontkoppelen" }),
    terug: () => ds.venster(`<h3>${esc(st.lijst.lijst.naam)} terugzetten?</h3><p>Je krijgt in Spotify een nieuwe afspeellijst met deze nummers. Wat er nu staat blijft zoals het is.</p>`, async () => {
      const r = await zet(`/lijst/${st.lijst.lijst.id}/terug`, "POST", { versie: st.lijst.versie }); melding(r.over ? `Teruggezet: ${nummers(r.aantal)}. ${r.over} eigen bestanden kunnen niet terug.` : `Teruggezet: ${nummers(r.aantal)}. De lijst staat in Spotify.`);
    }, { knop: "Terugzetten" }),
    biebterug: () => ds.venster("<h3>Terugzetten in Spotify?</h3><p>Alles in deze lijst komt weer in je bibliotheek van Spotify.</p>", async () => { const r = await zet(`/bieb/${st.sub.slice(2)}/terug`, "POST"); melding(`Teruggezet: ${r.aantal}.`); ga("bieb"); }, { knop: "Terugzetten" }),
  };
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (d.lijst) ga(`l${d.lijst}`); else if (d.ga) ga(d.ga); else if (d.blad) { ds.blad += Number(d.blad); await teken(); }
      else if (d.podcast) { k.disabled = true; const r = await zet("/podcast", "POST", { uri: d.podcast }); if (r.id) { k.textContent = "Gevolgd"; melding("Je volgt hem nu ook in Podcasts."); } else { k.disabled = false; melding("Deze podcast is niet gevonden. Misschien staat hij alleen in Spotify."); } }
      else if (d.doe) await doe[d.doe]();
    } catch (err) { k.disabled = false; melding(err.message); }
  });
  root.addEventListener("submit", async (e) => {
    e.preventDefault(); const f = e.target; if (!f.elements.clientId) return;
    try { const { url } = await zet("/koppel", "POST", { clientId: f.elements.clientId.value.trim() }); location.href = url; } catch (err) { melding(err.message); }
  });
  root.addEventListener("change", (e) => { if (e.target.name === "versie") { st.versie = Number(e.target.value); ds.blad = 0; teken(); } });
  root.addEventListener("input", (e) => { if (e.target.name !== "q") return; clearTimeout(wacht); wacht = setTimeout(() => { st.q = e.target.value.trim(); ds.blad = 0; teken(); }, 300); });

  return {
    async show(sub = "") { if (sub !== st.sub) { ds.blad = 0; st.q = ""; st.versie = 0; vak.innerHTML = ""; } st.sub = sub ?? ""; st.zichtbaar = true; await teken(); },
    leave() { st.zichtbaar = false; clearTimeout(kijk); },
    async ververs() { if (!dlg.open && !vak.contains(document.activeElement?.closest("input"))) await teken(); },
  };
}
