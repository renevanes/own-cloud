/** De letters naast de lijst met contacten: tik op een letter, of schuif er met je vinger langs. `naar(letter)` brengt je erheen. */
export function maakLetters(naar) {
  const balk = document.createElement("nav"), groot = document.createElement("div"); let nu = "", druk = false;
  balk.className = "contact-letters"; balk.setAttribute("aria-label", "Naar een letter"); balk.hidden = true;
  groot.className = "contact-letter-groot"; groot.setAttribute("aria-hidden", "true"); groot.hidden = true; balk.append(groot);
  const ga = (el) => { const b = el?.closest?.(".contact-letters button"); if (!b || b.textContent === nu) return; nu = b.textContent; groot.textContent = nu; naar(nu); };
  // De balk houdt de vinger vast; welke letter eronder zit, vraag je aan de hoogte. Zo telt het ook als je er net naast schuift.
  const onder = (y) => [...balk.querySelectorAll("button")].find((b, i, alle) => y < b.getBoundingClientRect().bottom || i === alle.length - 1);
  balk.addEventListener("pointerdown", (e) => { if (e.button) return; druk = true; nu = ""; balk.setPointerCapture(e.pointerId); groot.hidden = e.pointerType === "mouse"; ga(onder(e.clientY)); });
  balk.addEventListener("pointermove", (e) => { if (druk) ga(onder(e.clientY)); });
  for (const s of ["pointerup", "pointercancel", "lostpointercapture"]) balk.addEventListener(s, () => { druk = false; groot.hidden = true; });
  balk.addEventListener("click", (e) => { if (!e.detail) { nu = ""; ga(e.target); } }); // met het toetsenbord of een schermlezer
  return {
    balk,
    /** `letters` = wat er in de balk staat, `hier` = de letters die nu in beeld zijn (op een bladzijde). */
    teken(letters, hier = []) {
      balk.hidden = letters.length < 2; balk.style.setProperty("--n", letters.length);
      if (balk.dataset.letters !== letters.join("")) { balk.dataset.letters = letters.join(""); for (const b of balk.querySelectorAll("button")) b.remove(); balk.insertAdjacentHTML("afterbegin", letters.map(() => `<button type="button"></button>`).join("")); balk.querySelectorAll("button").forEach((b, i) => { b.textContent = letters[i]; }); }
      for (const b of balk.querySelectorAll("button")) { if (hier.includes(b.textContent)) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); }
    },
  };
}
