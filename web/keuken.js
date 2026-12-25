/** Het keukenscherm (src/gezin/keuken.ts) bijhouden: de klok loopt, het scherm blijft aan, en elke halve minuut komt de nieuwste stand binnen. */
const vol = () => document.querySelector(".vakken"), kop = document.querySelector("#klok");
if (kop) {
  const tijd = new Intl.DateTimeFormat(document.documentElement.lang, { hour: "2-digit", minute: "2-digit", hour12: false }), klok = () => { document.querySelector("#klok").textContent = tijd.format(new Date()); };
  let beurt = 0;
  /** De pagina zelf is de bron: we wisselen alleen de vakken om, zodat er niets knippert. Wie net iets typt houdt zijn tekst. */
  async function haal(vraag, eigen = false) {
    const mij = ++beurt;
    try {
      const r = await fetch(...vraag); if (!r.ok || mij !== beurt) return;
      const nieuw = new DOMParser().parseFromString(await r.text(), "text/html"); if (mij !== beurt) return;
      if (!nieuw.querySelector(".vakken")) return location.reload(); // ontkoppeld
      const veld = vol().querySelector('[name="tekst"]'), tekst = veld.value, actief = document.activeElement === veld;
      if (actief && tekst && !eigen) return;
      vol().replaceWith(nieuw.querySelector(".vakken")); document.querySelector("header h1").replaceWith(nieuw.querySelector("header h1"));
      if (actief) vol().querySelector('[name="tekst"]').focus();
    } catch { /* geen verbinding: straks weer */ }
  }
  document.addEventListener("submit", (e) => { e.preventDefault(); e.target.closest("li")?.classList.add("af"); haal([e.target.action, { method: "POST", body: new URLSearchParams(new FormData(e.target)) }], true); });
  const wakker = async () => { try { await navigator.wakeLock?.request("screen"); } catch { /* mag niet of kan niet */ } };
  const bij = () => { if (!document.hidden) haal([location.pathname]); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { wakker(); bij(); } });
  document.addEventListener("pointerdown", wakker, { once: true });
  klok(); wakker(); setInterval(klok, 1000); setInterval(bij, 30_000);
}
