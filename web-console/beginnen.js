/** Je eigen cloud beginnen: je naam en adres, en de velden voor opslag. */
import { $, api, busy, esc, eurStr, FLAGS, formMsg, root } from "./basis.js";
import { enrollAfterCreate, fingerVault, vaultBody, vaultFields } from "./kluis.js";
import { boot } from "./scherm.js";
import { state } from "./stand.js";
import { wizardShell } from "./stappen.js";
import { aanname, geenAanname, mailboxVoorstel, makePassword, naamVoorstel } from "./wachtwoorden.js";

/** deSEC neemt sinds december 2026 geen nieuwe namen onder dedyn.io aan (te veel misbruik); bestaande namen werken door. */
export const DEDYN_DICHT = true;
const DEDYN_UITLEG = "deSEC geeft tijdelijk geen nieuwe gratis namen onder dedyn.io uit.";

export const DOMAIN_HINTS = {
  own: "Het koppelen komt later; de console vertelt dan precies wat je moet invullen. Een .nl-domein kost een paar euro per jaar.",
  buy: "De Eigen Cloud Dienst registreert hem voor je; de kosten zitten in je abonnement.",
  free: "Gratis van deSEC (open source, non-profit, Berlijn). Prima om te beginnen. Voor mail is een eigen domein beter: sommige ontvangers vertrouwen gratis adressen minder.",
};

/** Stap "Jij en je adres". `upgrade`: je hebt al een kluis voor je Dienst; er komt een eigen cloud bij (geen nieuwe kluis). */
export function renderCreate(upgrade = false) {
  root.innerHTML = wizardShell("jij", `
    ${upgrade ? `<p><a class="link" href="#aanbieder">Terug naar je dienst</a></p>` : ""}
    <h1>Kies je adres</h1>
    <p class="lead">Hieraan hangen je mailadres en de link naar je cloud. Meer is nu niet nodig; de rest kan later.</p>
    <form class="fields" id="f">
      <fieldset class="radios">
        ${DEDYN_DICHT ? "" : `<label class="check"><input type="radio" name="domainMode" value="free" checked> Gratis adres, meteen klaar</label>`}
        <label class="check"><input type="radio" name="domainMode" value="own" ${DEDYN_DICHT ? "checked" : ""}> Ik heb een eigen domein</label>
        ${state.dienst ? `<label class="check"><input type="radio" name="domainMode" value="buy"> Nieuw domein kopen</label>` : ""}
      </fieldset>
      <label><span id="domTitle">Domeinnaam</span><div class="suffix"><input name="domain" placeholder="Bijvoorbeeld jouwnaam.nl" autocomplete="off" autocapitalize="off" required><span id="domSuffix" hidden>.dedyn.io</span></div><small id="domHint"></small></label>
      <p class="msg" id="avail" style="margin:-6px 0 0"></p>
      ${DEDYN_DICHT ? `<p class="muted" style="margin:0"><small>Een gratis adres kan nu niet: ${DEDYN_UITLEG}</small></p>` : ""}
      <label>Je e-mailadres<div class="suffix"><input name="mailbox" placeholder="Bijv. sanne" autocapitalize="off" required><span id="at">@…</span></div></label>
      <details class="passopt kort"><summary>Liever zelf een wachtwoord kiezen</summary><div class="fields" style="margin-top:10px">
      <p class="muted" style="margin:0">Kies je niets, dan maakt de console je wachtwoord en bewaart het in je kluis${fingerVault() ? ", achter je vingerafdruk" : ""}. Je vindt het terug bij Wachtwoorden.</p>
      <label>Wachtwoord om in je cloud in te loggen<input type="password" name="appPassword" minlength="10" autocomplete="new-password"><small>Minstens 10 tekens.</small></label></div></details>
      <details id="alertBox" class="kort"><summary>Je huidige mailadres, voor meldingen (kan later)</summary><div class="fields" style="margin-top:10px">
      <label>Je huidige mailadres<input type="email" name="alertEmail" placeholder="Bijvoorbeeld je Gmail"><small>Meldingen bij problemen komen hier aan, ook als je nieuwe mail nog niet werkt. Het moet een adres buiten je nieuwe domein zijn.</small></label>
      </div></details>
      ${upgrade ? "" : vaultFields("Kluis van deze console")}
      <p class="msg"></p>
      <div class="next"><button class="btn primary">Verder</button></div>
    </form>`);
  const f = $("#f");
  const full = () => { const v = f.domain.value.trim().toLowerCase(); return f.domainMode.value === "free" ? (v ? v.replace(/\.dedyn\.io$/, "") + ".dedyn.io" : "") : v; };
  let checkTimer = null;
  const upd = () => {
    const m = f.domainMode.value;
    $("#domTitle").textContent = m === "free" ? "Kies een naam" : "Domeinnaam";
    f.domain.placeholder = m === "free" ? "Bijv. jouwnaam" : "Bijvoorbeeld jouwnaam.nl";
    $("#domSuffix").hidden = m !== "free";
    $("#domHint").textContent = DOMAIN_HINTS[m];
    // Bij een gratis adres kiezen we zelf een vrije naam; een eigen of te kopen domein moet van jou komen.
    if (m === "free") aanname(f.domain, naamVoorstel(f.alertEmail.value), "Een vrije naam die we voor je kozen.");
    else geenAanname(f.domain);
    aanname(f.mailbox, mailboxVoorstel(f.alertEmail.value), f.alertEmail.value ? "Zoals in je huidige mailadres." : "Een gangbaar adres om mee te beginnen.");
    $("#at").textContent = "@" + (full() || "…");
    $("#avail").textContent = "";
    clearTimeout(checkTimer);
    if (m === "buy" && /\.[a-z]{2,}$/.test(full())) {
      checkTimer = setTimeout(async () => {
        try {
          const r = await api(`/api/dienst/check?name=${encodeURIComponent(full())}`);
          if (!$("#avail")) return; // intussen verder gegaan
          $("#avail").textContent = r.available ? `✓ ${r.domain} is vrij${r.price ? ` (${eurStr(r.price)} per jaar, zit in je abonnement)` : ""}` : `✕ ${r.domain} is al bezet. Heb jij hem? Kies dan "Ik heb een eigen domein".`;
          $("#avail").className = "msg " + (r.available ? "ok" : "err");
        } catch (err) { if ($("#avail")) { $("#avail").textContent = err.message; $("#avail").className = "msg err"; } }
      }, 500);
    }
  };
  f.onchange = upd;
  f.domain.oninput = upd;
  f.mailbox.oninput = upd;
  f.alertEmail.oninput = upd;
  upd();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const own = f.appPassword.value;
    const body = { domain: f.domain.value, domainMode: f.domainMode.value, mailbox: f.mailbox.value, appPassword: own || makePassword(), bewaarWachtwoord: !own, alertEmail: f.alertEmail.value };
    if (upgrade) {
      try {
        const r = await busy($("button.primary", f), () => api("/api/setup/cloud", { method: "POST", body }));
        state.step = r.step;
        location.hash = r.step;
        boot();
      } catch (err) { formMsg(f, err.message); }
      return;
    }
    try {
      const vb = vaultBody(f);
      await busy($("button.primary", f), async () => { await api("/api/setup/create", { method: "POST", body: { ...body, ...vb } }); await enrollAfterCreate(vb); });
      location.hash = "sleutel";
      boot();
    } catch (err) { formMsg(f, err.message); }
  };
}

export function storeFields(offers, prefix = "") {
  return `<label>Aanbieder<select name="${prefix}offer">${offers.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select></label>
    <label>Locatie<select name="${prefix}region"></select></label>
    <label class="ep" hidden>Endpoint-URL<input name="${prefix}endpoint" placeholder="https://…"></label>
    <div class="row creds"><label>Toegangssleutel<input name="${prefix}accessKey" autocomplete="off"></label><label>Geheime sleutel<input type="password" name="${prefix}secretKey" autocomplete="off"></label></div>`;
}

export function wireStoreFields(form, offers) {
  const upd = () => {
    const o = offers.find((x) => x.id === form.offer.value);
    form.region.innerHTML = o.regions.map((r) => `<option value="${r.id}">${FLAGS[r.country] ?? ""} ${esc(r.label)}</option>`).join("");
    $(".ep", form).hidden = !o.customEndpoint;
    $(".creds", form).hidden = o.id === "localfs";
  };
  form.offer.onchange = upd;
  upd();
}
