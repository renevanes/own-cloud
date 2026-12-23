/**
 * De balk bovenaan over bijwerken: hoe ver de app op deze telefoon is, en dat de cloud zelf wordt bijgewerkt.
 * De app geeft zijn stand door als { versie, fase, procent } (UpdateStand.java); een oudere app doet dat niet.
 */
const LANG = 15 * 60_000;

function maak({ esc }) {
  const balk = document.createElement("div");
  balk.id = "bijwerkBalk"; balk.className = "health-banner bijwerk-balk"; balk.hidden = true;
  document.querySelector("#offlineBanner").after(balk);
  const telefoon = window.EigenPhone ?? null;
  let app = null;
  /** De cloud: stand is "bezig", "weg" (start opnieuw op) of "klaar"; van is de versie toen het begon. */
  let cloud = { stand: null, van: null, nu: null, sinds: 0 };

  const APP = {
    ophalen: (p) => `Nieuwe versie van de app ophalen: ${p}%`,
    wacht: (p) => `Even geen verbinding. Het ophalen van de nieuwe app gaat zo verder bij ${p}%.`,
    wifi: (p) => `De nieuwe app wacht op wifi. ${p}% is binnen.`,
    later: (p) => `Het ophalen van de nieuwe app gaat straks verder. ${p}% is binnen.`,
    half: (p) => `De nieuwe app is nog niet helemaal binnen: ${p}%.`,
    installeren: () => "De nieuwe app wordt geïnstalleerd. De app sluit zo even.",
  };
  const CLOUD = {
    bezig: () => "Je cloud wordt bijgewerkt. Een scherm kan zo even niet laden.",
    weg: () => "Je cloud start opnieuw op met de nieuwe versie. Dat duurt meestal een minuut.",
    klaar: () => `Je cloud is bijgewerkt naar versie ${esc(cloud.nu)}.`,
  };

  function teken() {
    const delen = [];
    if (cloud.stand) delen.push(`<div role="status"><span>${CLOUD[cloud.stand]()}</span>${cloud.stand === "klaar" ? `<button class="ghost" data-vernieuw>Vernieuwen</button>` : ""}</div>`);
    if (app && APP[app.fase]) {
      const p = Math.max(0, Math.min(100, Math.round(Number(app.procent) || 0))), rust = ["wifi", "later", "half"].includes(app.fase);
      delen.push(`<div><span>${APP[app.fase](p)}</span>${rust ? `<button class="ghost" data-verder>Nu verder</button>` : ""}<progress max="100" ${app.fase === "installeren" ? "" : `value="${p}"`} aria-label="Voortgang van het bijwerken"></progress></div>`);
    }
    balk.innerHTML = delen.join(""); balk.hidden = !delen.length;
    balk.querySelector("[data-vernieuw]")?.addEventListener("click", () => location.reload());
    balk.querySelector("[data-verder]")?.addEventListener("click", (e) => { e.target.disabled = true; telefoon.installUpdate(); });
  }

  if (telefoon) {
    window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "updateStand") { app = e.detail.voortgang; teken(); } });
    try { app = JSON.parse(telefoon.info() ?? "null")?.updates?.status?.voortgang ?? null; } catch { /* oudere app */ }
    if (app) teken();
  }

  return {
    /**
     * Na elke blik op de cloud: info van /api/login/info, of null als hij niet antwoordt. Geeft true als het de moeite
     * waard is om over een paar tellen weer te kijken.
     */
    cloud(info) {
      const was = cloud.stand;
      if (info?.bijwerken) cloud = was === "bezig" || was === "weg" ? { ...cloud, stand: "bezig" } : { stand: "bezig", van: info.version, nu: null, sinds: Date.now() };
      else if (was === "bezig" || was === "weg") {
        if (!info) cloud.stand = "weg";
        else cloud = { ...cloud, stand: info.version !== cloud.van ? "klaar" : null, nu: info.version };
        if (cloud.stand === "weg" && Date.now() - cloud.sinds > LANG) cloud.stand = null; // dan is er iets anders aan de hand
      }
      if (cloud.stand !== was) teken();
      return cloud.stand === "bezig" || cloud.stand === "weg";
    },
  };
}

export const onderdeel = { maak };
