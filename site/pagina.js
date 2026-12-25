// De proef op de beginpagina: zet een cloud uit en zie wat er gebeurt. Zonder bibliotheken en zonder iets te bewaren.
const proef = document.getElementById("proef");
if (proef) {
  const aan = [true, true, true];
  let leider = 0, gewisseld = false;
  const wolken = [...proef.querySelectorAll(".wolk")];
  const uitslag = () => {
    const [a, b, c] = aan, n = aan.filter(Boolean).length;
    if (n === 3) return [true, "Alles draait. Wat je opslaat staat op twee servers en in twee back-ups."];
    if (n === 2 && !c) return [true, "Je merkt niets. De twee servers met je gegevens draaien door."];
    if (n === 2) return [true, gewisseld ? "De reserve heeft het overgenomen. Dat duurt meestal minder dan een minuut." : "Je merkt niets. De hoofdserver werkt door, met de scheidsrechter erbij."];
    if (n === 0) return [false, "Alles staat uit. Komen er twee terug, dan gaat je cloud vanzelf verder. Een kopie bij je thuis zou je nu nog hebben. Daar werken we aan."];
    if (!a && !b) return [false, "Beide servers en beide back-ups zijn even onbereikbaar. Er is niets gewist, maar je moet wachten tot er één terug is."];
    return [false, "Eén server alleen stopt met opslaan, zodat er nooit twee versies ontstaan. Komt er een cloud terug, dan gaat hij verder. Anders bouw je hem elders op met je herstelsleutel."];
  };
  const teken = () => {
    if (!aan[leider] && aan[1 - leider] && aan[2]) { leider = 1 - leider; gewisseld = true; }
    if (aan[0] && aan[1]) gewisseld = false;
    const [werkt, tekst] = uitslag();
    wolken.forEach((w, i) => {
      w.classList.toggle("uit", !aan[i]);
      w.querySelector("button").setAttribute("aria-checked", String(aan[i]));
      const naam = w.querySelector("[data-naam]");
      if (naam) naam.textContent = !aan[i] ? "Uitgevallen" : i === leider ? "Hoofdserver" : "Reserve";
      w.classList.toggle("leidt", werkt && i === leider);
    });
    proef.classList.toggle("stil", !werkt);
    document.getElementById("appstand").textContent = werkt ? "werkt gewoon" : "wacht op je cloud";
    document.getElementById("uitslag").textContent = tekst;
  };
  wolken.forEach((w, i) => { w.querySelector("button").onclick = () => { aan[i] = !aan[i]; teken(); }; });
  teken();
}
