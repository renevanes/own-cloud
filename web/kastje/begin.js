/** De eerste start op een kastje thuis (src/kastje/begin.ts): je naam, een wachtwoord en je herstelsleutel. Daarna sta je meteen in je eigen cloud.
 * Of je gaat verder met de back-up die op een schijf staat. */
const $ = (s) => document.querySelector(s), slaap = (ms) => new Promise((r) => setTimeout(r, ms));
const vraag = async (pad, body) => {
  const r = await fetch(pad, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Dat lukte niet. Probeer het zo nog eens."), { status: r.status });
  return j;
};
const wie = $("#wie"), stukken = { wie, terug: $("#terug"), blad: $("#blad"), start: $("#start"), kwijt: $("#kwijt") };
let kijkt;
function toon(naam) {
  for (const [k, el] of Object.entries(stukken)) el.hidden = k !== naam;
  scrollTo(0, 0); clearInterval(kijkt); stukken[naam].querySelector("h1").focus?.();
}

$("#toon").onclick = (e) => {
  const open = $("#wachtwoord").type === "password";
  $("#wachtwoord").type = open ? "text" : "password"; e.target.setAttribute("aria-pressed", open); e.target.textContent = open ? "Verberg" : "Toon";
};
wie.onsubmit = async (e) => {
  e.preventDefault();
  const knop = $("#wie .hoofd"), mis = $("#mis"); mis.hidden = true; knop.disabled = true;
  try {
    const { sleutel } = await vraag("/api/kastje/nieuw", { naam: $("#naam").value, wachtwoord: $("#wachtwoord").value });
    $("#groepen").replaceChildren(...sleutel.toUpperCase().match(/.{8}/g).map((g, i) => {
      const li = document.createElement("li"), n = document.createElement("b"); n.textContent = i + 1; li.append(n, `${g.slice(0, 4)} ${g.slice(4)}`); return li;
    }));
    toon("blad");
  } catch (err) { mis.textContent = err.status ? err.message : "Het kastje antwoordt even niet. Probeer het zo nog eens."; mis.hidden = false; }
  knop.disabled = false;
};

// ───────── Verder met een back-up ─────────

/** De schijven die er nu aan zitten. Steekt iemand er een in, dan komt hij erbij zonder dat wat al gekozen of getypt is verandert. */
let staat = "";
async function kijk() {
  const l = (await vraag("/api/kastje").catch(() => null))?.schijven ?? [], nu = JSON.stringify(l), vak = $("#schijven"), gekozen = vak.querySelector(":checked")?.value;
  if (nu === staat) return;
  staat = nu; vak.hidden = !l.length; $("#zoek").hidden = !!l.length;
  vak.querySelectorAll("label").forEach((x) => x.remove());
  for (const d of l) {
    const regel = document.createElement("label"), keus = document.createElement("input"), naam = document.createElement("span");
    keus.type = "radio"; keus.name = "schijf"; keus.value = d.id; keus.checked = l.length === 1 || d.id === gekozen;
    naam.textContent = `${d.naam} (${Math.round(d.bytes / 1e9)} GB)`; regel.append(keus, naam); vak.append(regel);
  }
}
$("#had").onclick = () => { toon("terug"); staat = ""; void kijk(); kijkt = setInterval(kijk, 3000); };
$("#toch").onclick = () => toon("wie");
$("#sleutel").oninput = (e) => { const n = e.target.value.replace(/[^0-9a-z]/gi, "").length; $("#telt").textContent = n ? `${n} van de 64 letters en cijfers` : "De acht groepjes die je opschreef."; };
stukken.terug.onsubmit = async (e) => {
  e.preventDefault();
  const knop = $("#terug .hoofd"), mis = $("#mis2"), schijf = $("#schijven :checked")?.value; mis.hidden = true;
  const zeg = (t) => { mis.textContent = t; mis.hidden = false; };
  if (!schijf) return zeg("Kies eerst de schijf met je back-up.");
  knop.disabled = true;
  try { await vraag("/api/kastje/terug", { schijf, sleutel: $("#sleutel").value }); $("#wachtwoord").value = ""; void start(true); }
  catch (err) { zeg(err.status ? err.message : "Het kastje antwoordt even niet. Probeer het zo nog eens."); }
  knop.disabled = false;
};

/** Het kastje is intussen al begonnen. Zodra je cloud antwoordt log je meteen in, met het wachtwoord dat je net koos. */
async function start(terug = false) {
  toon("start");
  if (terug) $("#hoever").textContent = "Je gegevens komen terug van de schijf. Daarna log je in met het wachtwoord dat je al had.";
  for (let n = 0; ; n++) {
    try {
      const r = await fetch("/healthz?klaar=1", { cache: "no-store" });
      if (r.ok) {
        if (terug) return location.replace("/");
        await vraag("/api/login", { password: $("#wachtwoord").value });
        try { window.EigenPhone?.loggedIn("", $("#wachtwoord").value, true); } catch { /* dan typ je het later zelf */ } // in de app: hij onthoudt het, net als bij gewoon inloggen
        return location.replace("/");
      }
    } catch (err) { if (err.status && err.status < 500) return location.replace("/"); } // dan gewoon het inlogscherm
    if (n === 45) $("#hoever").textContent = terug ? "Veel mail en foto's terughalen duurt even. Laat het kastje aan staan; dit scherm gaat vanzelf verder." : "Het duurt wat langer dan gewoon. Laat het kastje aan staan; dit scherm gaat vanzelf verder.";
    await slaap(2000);
  }
}
$("#bewaard").onclick = $("#later").onclick = () => start();

vraag("/api/kastje").then((s) => { if (s.kastje === "kwijt") toon("kwijt"); }, (err) => { if (err.status) location.replace("/"); }); // er staat al een cloud op
