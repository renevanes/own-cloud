/** De eerste start op een kastje thuis (src/kastje/begin.ts): je naam, een wachtwoord en je herstelsleutel. Daarna sta je meteen in je eigen cloud. */
const $ = (s) => document.querySelector(s), slaap = (ms) => new Promise((r) => setTimeout(r, ms));
const vraag = async (pad, body) => {
  const r = await fetch(pad, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Dat lukte niet. Probeer het zo nog eens."), { status: r.status });
  return j;
};
const wie = $("#wie"), stukken = { wie, blad: $("#blad"), start: $("#start"), kwijt: $("#kwijt") };
function toon(naam) {
  for (const [k, el] of Object.entries(stukken)) el.hidden = k !== naam;
  scrollTo(0, 0); stukken[naam].querySelector("h1").focus?.();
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

/** Het kastje is intussen al begonnen. Zodra je cloud antwoordt log je meteen in, met het wachtwoord dat je net koos. */
async function start() {
  toon("start");
  for (let n = 0; ; n++) {
    try {
      const r = await fetch("/healthz?klaar=1", { cache: "no-store" });
      if (r.ok) {
        await vraag("/api/login", { password: $("#wachtwoord").value });
        try { window.EigenPhone?.loggedIn("", $("#wachtwoord").value, true); } catch { /* dan typ je het later zelf */ } // in de app: hij onthoudt het, net als bij gewoon inloggen
        return location.replace("/");
      }
    } catch (err) { if (err.status && err.status < 500) return location.replace("/"); } // dan gewoon het inlogscherm
    if (n === 45) $("#hoever").textContent = "Het duurt wat langer dan gewoon. Laat het kastje aan staan; dit scherm gaat vanzelf verder.";
    await slaap(2000);
  }
}
$("#bewaard").onclick = $("#later").onclick = start;

vraag("/api/kastje").then((s) => { if (s.kastje === "kwijt") toon("kwijt"); }, (err) => { if (err.status) location.replace("/"); }); // er staat al een cloud op
