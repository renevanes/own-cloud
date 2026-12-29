/**
 * Zet licht of donker en het gekozen thema op de pagina voordat er iets te zien is, zodat hij niet eerst even in andere kleuren verschijnt.
 * Daarom een gewoon script bovenin de pagina en geen module. Wat er geldt staat klaar in dit toestel: `eigen-weergave` (web/shared/weergave.js)
 * en `eigen-stijl` (web/features/thema.js, al uitgerekend door stijl.js). Dat zijn alleen kleuren en letters, niets uit je cloud, en het moet
 * er meteen zijn; daarom staat het niet op slot. Wie iets wijzigt roept `eigenBegin(weergave, stijl)` aan.
 *
 * Is er een los pakket gekozen (src/stijlen), dan staat in `blad` waar de opmaak daarvan is. De eerste keer wacht de pagina daarop; wissel je later, dan
 * blijft de vorige staan tot de nieuwe binnen is.
 */
(() => {
  const root = document.documentElement, nacht = matchMedia("(prefers-color-scheme: dark)"); let gezet = [];
  const vanApp = root.dataset.skin; // in de Android-app zet de app hem zelf op de Kluis en Beheer (ThemaRegel.java)
  const lees = (naam) => { try { return JSON.parse(localStorage.getItem(naam)) ?? {}; } catch { return {}; } };
  let blad = null;
  function opmaak(adres) {
    if (adres === blad?.getAttribute("href") || adres && !/^\/stijlen\/[a-z0-9-]+\/[a-z0-9-]+\/stijl\.css$/.test(adres)) return;
    const vorige = blad, weg = () => vorige?.remove(); if (!adres) { blad = null; return weg(); }
    blad = document.createElement("link"); blad.rel = "stylesheet"; blad.href = adres; if (document.readyState === "loading") blad.blocking = "render";
    blad.onerror = weg; blad.onload = () => { weg(); dispatchEvent(new Event("stijl")); }; // de tekeningen meten hoe breed hun vlak nu is
    document.head.append(blad);
  }
  self.eigenBegin = (weergave = lees("eigen-weergave"), stijl = lees("eigen-stijl").nu) => {
    const thema = ["licht", "donker"].includes(weergave.thema) ? weergave.thema : stijl?.stand ?? "auto", donker = thema === "donker" || (thema === "auto" && nacht.matches);
    const soort = !donker ? "licht" : weergave.zwart ? "zwart" : "donker", tokens = stijl?.[soort] ?? {};
    root.dataset.thema = thema; root.toggleAttribute("data-zwart", !!weergave.zwart); const skin = stijl?.skin ?? vanApp; if (skin) root.dataset.skin = skin; else delete root.dataset.skin;
    opmaak(stijl?.blad);
    for (const naam of gezet) if (!(naam in tokens)) root.style.removeProperty(naam);
    gezet = Object.keys(tokens); for (const naam of gezet) root.style.setProperty(naam, tokens[naam]);
    document.querySelector("meta[name=theme-color]")?.setAttribute("content", tokens["--rand"] ?? tokens["--bg"] ?? { licht: "#f3f5f4", donker: "#0c1110", zwart: "#000000" }[soort]);
    return soort;
  };
  eigenBegin(); nacht.addEventListener?.("change", () => { eigenBegin(); window.dispatchEvent(new Event("nacht")); });
})();
