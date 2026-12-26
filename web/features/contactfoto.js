/** De foto van een contact (src/contacten/foto.ts): kiezen, klein maken en tonen. De foto gaat pas mee als je het contact opslaat. */
const ZIJDE = 360;

/** Het rondje met de letter, met de foto eroverheen als die er is. Laadt de foto niet (geen verbinding), dan blijft de letter over. */
export const metFoto = (rondje, c) => (c.foto ? rondje.replace("</span>", `<img src="/api/contacts/${encodeURIComponent(c.id)}/foto?v=${Number(c.revision)}" alt="" loading="lazy"></span>`) : rondje);
document.addEventListener("error", (e) => { if (e.target.matches?.(".ava img")) e.target.remove(); }, true);

/** Een vierkante jpg, als base64. Bij een staande foto iets boven het midden: daar zit meestal het gezicht. */
async function klein(bestand) {
  let beeld; try { beeld = await createImageBitmap(bestand); } catch { throw new Error("Deze foto kan ik niet lezen. Kies een jpg of png."); }
  const maat = Math.min(beeld.width, beeld.height), vlak = document.createElement("canvas"), pen = vlak.getContext("2d");
  vlak.width = vlak.height = Math.min(ZIJDE, maat); pen.fillStyle = "#fff"; pen.fillRect(0, 0, ZIJDE, ZIJDE); pen.imageSmoothingQuality = "high";
  pen.drawImage(beeld, (beeld.width - maat) / 2, (beeld.height - maat) / 3, maat, maat, 0, 0, vlak.width, vlak.width); beeld.close();
  return vlak.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export function createContactfoto({ form, rondje, zeg }) {
  const vak = document.createElement("div"); vak.className = "contact-foto"; form.prepend(vak);
  vak.innerHTML = `<span data-rondje></span><button type="button" class="ghost" data-foto-kies>Foto kiezen</button><button type="button" class="ghost" data-foto-weg aria-label="Foto weghalen">Weghalen</button><input type="file" accept="image/*" hidden aria-label="Foto kiezen">`;
  const $ = (s) => vak.querySelector(s), kies = $("input");
  let nu = null, nieuw, beurt = 0; // nieuw: niets veranderd (undefined), weggehaald (null) of een nieuwe foto
  function teken() {
    const heeft = nieuw === undefined ? !!nu?.foto : !!nieuw;
    $("[data-rondje]").innerHTML = rondje({ ...nu, name: form.elements.name.value || nu?.name, foto: heeft && !nieuw });
    if (nieuw) { const img = new Image(); img.alt = ""; img.src = `data:image/jpeg;base64,${nieuw}`; $(".ava").append(img); }
    $("[data-foto-kies]").textContent = heeft ? "Andere foto" : "Foto kiezen"; $("[data-foto-weg]").hidden = !heeft;
  }
  $("[data-foto-kies]").onclick = () => kies.click();
  $("[data-foto-weg]").onclick = () => { beurt++; nieuw = nu?.foto ? null : undefined; teken(); };
  form.elements.name.addEventListener("input", () => teken());
  kies.onchange = async () => {
    const bestand = kies.files[0], mijn = ++beurt; kies.value = ""; if (!bestand) return;
    try { const b = await klein(bestand); if (mijn === beurt) { nieuw = b; zeg(""); teken(); } } catch (err) { if (mijn === beurt) zeg(err.message); }
  };
  return {
    vul(c) { beurt++; nu = c; nieuw = undefined; teken(); },
    lees: () => (nieuw === undefined ? {} : { foto: nieuw }),
    alleenKijken(kijk) { $("[data-foto-kies]").hidden = kijk; if (kijk) $("[data-foto-weg]").hidden = true; },
  };
}
