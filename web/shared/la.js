/**
 * Een la onder aan een scherm: dicht zie je het begin, met je vinger trek je hem open, en de terugknop doet hem weer dicht. Een tik op de greep kan ook.
 * Alleen op de telefoon. Hoe hoog hij dicht is staat in de opmaak (`--la-dicht`, shared/opbouw.css).
 */
export function trekLa(vak, inhoud) {
  const greep = document.createElement("button"), binnen = document.createElement("div"); let sleep = null, open = false;
  greep.type = "button"; greep.className = "la-greep"; greep.dataset.geenIcoon = ""; binnen.className = "la-in"; binnen.append(...inhoud); vak.append(greep, binnen);
  const eigenStap = () => history.state?.venster === "la", zoom = () => Number(getComputedStyle(document.body).zoom) || 1;
  /** Zo hoog als wat erin zit, en nooit zo hoog dat je het scherm erachter niet meer ziet. */
  const hoogst = () => Math.min(vak.parentElement.clientHeight - 64, greep.offsetHeight + binnen.scrollHeight + 8);
  function stand(aan, stap = true) {
    if (aan === open) { vak.style.height = open ? `${hoogst()}px` : ""; return; }
    open = aan; vak.classList.toggle("open", open); vak.style.height = open ? `${hoogst()}px` : ""; greep.setAttribute("aria-expanded", String(open)); greep.setAttribute("aria-label", open ? "Minder laten zien" : "Meer laten zien"); if (!open) binnen.scrollTop = 0;
    if (open && stap) history.pushState({ venster: "la" }, ""); else if (!open && stap && eigenStap()) history.back();
  }
  greep.setAttribute("aria-expanded", "false"); greep.setAttribute("aria-label", "Meer laten zien");
  greep.onclick = () => { if (!sleep?.bezig) stand(!open); };
  const terug = () => { if (open && !eigenStap()) stand(false, false); }; addEventListener("popstate", terug);

  vak.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && !e.target.closest(".la-greep") || !e.isPrimary || (open && !e.target.closest(".la-greep, .stuk-kop"))) return; sleep = { id: e.pointerId, y: e.clientY, x: e.clientX, van: vak.offsetHeight, laatst: e.clientY, op: e.timeStamp, snel: 0 }; });
  vak.addEventListener("pointermove", (e) => {
    const s = sleep; if (!s || s.id !== e.pointerId || s.klaar) return; const dy = (s.y - e.clientY) / zoom();
    if (!s.bezig) { if (Math.abs(e.clientX - s.x) > 10 && Math.abs(e.clientX - s.x) > Math.abs(dy)) { sleep = null; return; } if (Math.abs(dy) < 8) return; s.bezig = true; vak.setPointerCapture(e.pointerId); vak.classList.add("sleept"); }
    s.snel = (s.laatst - e.clientY) / Math.max(1, e.timeStamp - s.op); s.laatst = e.clientY; s.op = e.timeStamp; vak.style.height = `${Math.max(60, Math.min(hoogst() + 12, s.van + dy))}px`;
  });
  const los = (e) => {
    const s = sleep; if (!s || s.id !== e.pointerId) return; if (!s.bezig) { sleep = null; return; }
    s.klaar = true; vak.classList.remove("sleept"); const midden = (hoogst() + s.van) / 2, nu = vak.offsetHeight; stand(Math.abs(s.snel) > 0.35 ? s.snel > 0 : open ? nu > hoogst() * 0.75 : nu > Math.min(midden, s.van + 90));
    setTimeout(() => { sleep = null; }, 50); // loslaten is geen tik op wat eronder ligt
  };
  vak.addEventListener("pointerup", los); vak.addEventListener("pointercancel", los);
  vak.addEventListener("click", (e) => { if (sleep?.bezig) { e.preventDefault(); e.stopPropagation(); } }, true);
  return { /** Zonder stap in de geschiedenis: er gaat al een ander scherm open. */ dicht: () => stand(false, false), weg() { removeEventListener("popstate", terug); } };
}
