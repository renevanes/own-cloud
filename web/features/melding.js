/** Eén korte melding onderin beeld, met als het kan een knop om het terug te draaien. Een nieuwe melding vervangt de vorige. */
let timer;
export function melding(tekst, terug, duur = 8000) {
  let el = document.querySelector("#melding");
  if (!el) { el = document.createElement("div"); el.id = "melding"; el.setAttribute("role", "status"); document.body.append(el); }
  clearTimeout(timer); el.hidden = false;
  const t = document.createElement("span"); t.className = "grow"; t.textContent = tekst; el.replaceChildren(t);
  if (terug) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = "Ongedaan maken"; el.append(b);
    b.onclick = async () => { clearTimeout(timer); el.hidden = true; try { await terug(); } catch (err) { melding(err.message); } };
  }
  timer = setTimeout(() => { el.hidden = true; }, duur);
}
