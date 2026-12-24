/** Venster "Op je computer": maakt een apart wachtwoord voor de netwerkmap en legt uit hoe je hem koppelt (src/bestanden/dav.ts). */
export function openComputer({ api, esc, dialog, open }) {
  const $ = (s) => dialog.querySelector(s), folder = `${location.origin}/dav/files/`;
  const system = /Mac/.test(navigator.userAgent) ? "mac" : /Linux/.test(navigator.userAgent) ? "linux" : "windows";
  const HOW = {
    windows: { name: "Windows", steps: ["Open Verkenner en klik met rechts op Deze pc.", "Kies Netwerkverbinding maken en plak het adres bij Map.", "Vink Verbinding maken met andere referenties aan en vul naam en wachtwoord in."], tip: "Windows opent zo bestanden tot 50 MB; grotere haal je op in de app. Komt er geen verbinding? Start dan de Windows-service WebClient." },
    mac: { name: "Mac", steps: ["Open Finder en kies Ga, Verbind met server.", "Plak het adres en klik Verbind.", "Vul naam en wachtwoord in en laat je Mac ze bewaren."], tip: "Kopieer je oude bestanden, dan geeft een Mac hun datum niet door. Upload ze in de app als je die wilt houden." },
    linux: { name: "Linux", address: folder.replace(/^http/, "dav"), steps: ["Open Bestanden en kies Andere locaties.", "Plak het adres bij Verbinden met server.", "Vul naam en wachtwoord in."] },
  };
  open(`<h3>Een map op je computer</h3><p>Je bestanden staan dan in een gewone map op je Windows-computer, Mac of Linux. Daarvoor krijg je een apart wachtwoord, dat alleen bij je bestanden kan.</p>
    <form><label>Je eigen wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label><label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p>
    <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Verder</button></div></form>`);
  $("form").onsubmit = async (e) => {
    e.preventDefault(); const el = e.target.elements;
    try { show(await api("/api/security/credentials", { method: "POST", body: { label: "Map op je computer", password: el.password.value, code: el.code.value, scopes: ["bestanden"] } }), system); }
    catch (err) { $(".error").textContent = err.message; }
  };
  function show(made, chosen) {
    const how = HOW[chosen], field = (label, value) => `<label>${label}<span class="kopie"><input readonly value="${esc(value)}"><button type="button" class="ghost" data-kopie>Kopiëren</button></span></label>`;
    open(`<h3>Koppel de map</h3><div class="files-soort" role="group" aria-label="Soort computer">${Object.entries(HOW).map(([id, h]) => `<button type="button" class="ghost" data-soort="${id}" aria-pressed="${id === chosen}">${h.name}</button>`).join("")}</div>
      <ol class="files-stappen">${how.steps.map((s) => `<li>${s}</li>`).join("")}</ol>${field("Adres", how.address ?? folder)}${field("Naam", made.username)}${field("Wachtwoord", made.password)}
      <p class="muted">Dit wachtwoord zie je maar één keer. Intrekken kan bij Beveiliging. ${how.tip ?? ""}</p><div class="row"><span class="grow"></span><button type="button" class="primary" data-close>Klaar</button></div>`);
    $(".files-soort").onclick = (e) => { const b = e.target.closest("[data-soort]"); if (b) show(made, b.dataset.soort); };
    for (const b of dialog.querySelectorAll("[data-kopie]")) b.onclick = async () => { const input = b.previousElementSibling; input.select(); try { await navigator.clipboard.writeText(input.value); } catch { document.execCommand("copy"); } b.textContent = "Gekopieerd"; };
  }
}
