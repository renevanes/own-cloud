/** Aanbieder worden: je eigen Eigen Cloud Dienst opzetten. */
import { icoon } from "/shared/iconen.js";
import { $, $$, api, busy, esc, eur, fieldInputs, FLAGS, formMsg, heb, resultItems, uitleg } from "./basis.js";
import { dnsChooser } from "./hub-adres.js";
import { nodigCtx, regelKnop, renderHub, wireRegel } from "./hub.js";
import { telefoon, vouw } from "./kort.js";
import { renderNodig } from "./nodig.js";
import { isDienstHash } from "./scherm.js";
import { aanbiederTimer, config, state } from "./stand.js";
import { goHash, rememberDienst } from "./terug.js";
import { aanname } from "./wachtwoorden.js";

const A_STEPS = [["bedrijf", "Bedrijf"], ["accounts", "Accounts"], ["adres", "Adres"], ["server", "Server en back-ups"], ["opzetten", "Opzetten"]];
export const A_HELP = {
  scaleway: `Hiermee zet je Dienst de clouds van je klanten op. Het makkelijkst: plak één eigen sleutel, de app maakt dan een sleutel met alleen de rechten die je Dienst nodig heeft.`,
  scalewayHand: `Maak in de Scaleway-console onder IAM een applicatie "eigen-cloud-dienst" met de rechten ProjectManager, IAMManager, InstancesFullAccess, ObjectStorageFullAccess en TransactionalEmailFullAccess, en maak daarvoor een API-sleutel. Het organisatie-ID staat bij Organisatie → Instellingen. De server van je Dienst zelf mag ook bij een andere aanbieder staan. <a href="https://console.scaleway.com/iam/applications" target="_blank" rel="noopener">IAM openen</a>`,
  mollie: `Voor de betalingen van je klanten. Begin met de testsleutel (test_…); later zet je hier de live-sleutel. <a href="https://my.mollie.com/dashboard/developers/api-keys" target="_blank" rel="noopener">Sleutels bij Mollie</a>`,
  desec: `Voor de DNS van je klanten. Nog geen account? Laat de app er een maken, met een token dat zones mag maken en weghalen. Of maak bij deSEC zelf een token dat domeinen mag aanmaken. <a href="https://desec.io/tokens" target="_blank" rel="noopener">Tokens bij deSEC</a>`,
  smtp: `Voor inlogcodes, facturen en meldingen. Leeg laten = via de mail van je eigen cloud.`,
  smtpZelf: `Voor inlogcodes, facturen en meldingen, bijvoorbeeld Scaleway Transactional Email of de SMTP-server van je mailprovider: smtp://gebruiker:wachtwoord@server:587. Of laat de app het bij Scaleway regelen.`,
  dns: `Op dit adres vinden je klanten je Dienst. Kies wie het in de DNS zet. Met een DNS-aanbieder doet de console het zelf, ook als je server later een ander IP-adres krijgt.`,
  openprovider: `Alleen nodig als klanten via jou een domein kopen. Zet bij Openprovider het IP-adres van je server op de lijst. <a href="https://cp.openprovider.eu" target="_blank" rel="noopener">Openprovider</a>`,
  servers: `Standaard staan de servers van je klanten bij Scaleway, in een eigen project per klant. Met een token van Hetzner staan ze daar, en dat is het goedkoopst; met een token van UpCloud kun je ze per bundel daar kiezen (alleen Europese datacenters). Het token blijft bij je Dienst; elke klant ziet alleen zijn eigen servers. <a href="https://hub.upcloud.com" target="_blank" rel="noopener">UpCloud</a> · <a href="https://console.hetzner.com" target="_blank" rel="noopener">Hetzner</a>`,
  adres: `Gratis adressen (naam.eigencloud.nl) voor je klanten, via de centrale adressendienst. Leeg laten = vanzelf: staat je Dienst op de lijst van aanbieders, dan gebruikt hij de adressendienst van het project.`,
  adressen: `Alleen voor de beheerders van het open-sourceproject. De gratis-adressendienst geeft klanten van <b>alle</b> aanbieders een gratis adres (bijvoorbeeld vanes.eigencloud.nl) dat ze houden als ze van aanbieder wisselen. Hij draait mee op de server van je Dienst. Je hebt nodig: een domein voor die adressen (de "gedeelde zone"), dat mag een stukje zijn van een domein dat je al hebt, en een deSEC-token dat tokens mag beheren. De app maakt de zone bij deSEC. Vraag deSEC om een hogere zonelimiet: elk gratis adres is een zone. <a href="https://desec.io/tokens" target="_blank" rel="noopener">Tokens bij deSEC</a>`,
};

export async function aStep(step) {
  await api("/api/aanbieder/stap", { method: "POST", body: { step } });
  renderAanbieder();
}

/** Op het overzicht: "Aanbieder worden", de stappen, of "Je dienst" met status en knoppen. */
export async function renderAanbieder(msg) {
  const box = $("#aanbieder");
  if (!box) return;
  clearInterval(aanbiederTimer);
  let a;
  try { a = await api("/api/aanbieder"); } catch { return; }
  rememberDienst(a);
  if (!a.started || location.hash.slice(1).startsWith("aanbieder/nodig")) {
    // Eerste scherm (en #aanbieder/nodig tijdens de stappen): wat je nodig hebt, met per onderdeel "Regelen".
    box.innerHTML = `${a.started ? `<p style="margin:0"><button type="button" class="link" id="aBack">Terug naar de stappen</button></p>` : `<div class="panel alleen-pc"><p style="margin:0">Draai zelf een Eigen Cloud Dienst: mensen nemen dan bij jou een cloud, met jouw prijzen en jouw naam, en betalen via je eigen Mollie. De console zet de Dienst op een eigen server bij een Europese aanbieder naar keuze, maakt elk uur een back-up en houdt hem bij.</p></div>`}
      <h2 class="astep">Wat je nodig hebt</h2><div id="nodigBox"></div>`;
    $("#aBack")?.addEventListener("click", () => goHash("aanbieder"));
    renderNodig($("#nodigBox"), nodigCtx(a), { start: !a.started, open: location.hash.split("/")[2] ?? null });
    return;
  }
  if (a.step === "klaar" && a.hub) return renderHub(isDienstHash(location.hash.slice(1)) ? location.hash.slice(1) : "aanbieder", msg);
  if (a.step === "klaar") a.step = "opzetten";
  const i = A_STEPS.findIndex(([id]) => id === a.step);
  const head = `<ol class="atrail" aria-label="Stappen">${A_STEPS.map(([, l], k) => `<li class="${k < i ? "done" : k === i ? "now" : ""}" ${k === i ? 'aria-current="step"' : ""}><span class="pip">${k < i ? icoon("vink", "klein") : k + 1}</span><span class="t">${esc(l)}</span></li>`).join("")}</ol>
    <h2 class="astep">Stap ${i + 1} van ${A_STEPS.length}: ${esc(A_STEPS[i][1])}</h2><p class="muted" style="margin:0"><a class="link" href="#aanbieder/nodig">Wat je nodig hebt</a></p>`;
  const nav = (canNext, nextLabel = "Volgende") => `<div class="actions" style="margin:0"><button type="button" class="btn" id="aPrev"${i > 0 || a.server || a.removed ? "" : " data-stop"}>${i > 0 ? "Vorige" : a.server || a.removed ? "Terug" : "Stoppen"}</button><button class="btn primary" ${canNext === false ? "disabled" : ""}>${nextLabel}</button></div>`;
  const wire = () => {
    $("#aPrev").onclick = () => {
      if (i === 0 && !a.server && !a.removed && !confirm("Stoppen met aanbieder worden? Wat je hebt ingevuld, wordt vergeten.")) return;
      (i > 0 ? aStep(A_STEPS[i - 1][0]) : aStep(a.server || a.removed ? "klaar" : "uit")).catch((e) => formMsg($("#af"), e.message));
    };
  };
  const co = a.company ?? {};
  if (a.step === "bedrijf") {
    box.innerHTML = `${head}<form class="fields panel" id="af"><p class="muted" style="margin:0">Alleen een naam en je e-mailadres zijn nodig om te beginnen. De rest komt op je facturen en kan later.</p>
      <label>Bedrijfsnaam<input name="name" required value="${esc(co.name ?? "")}"></label>
      <label>E-mailadres van de eigenaar<input type="email" name="email" required value="${esc(co.email ?? "")}"></label>
      <details ${(co.kvk || co.vat || (co.address ?? []).length) && !telefoon() ? "open" : ""}><summary>Gegevens voor facturen (kan later)</summary><div class="fields" style="margin-top:10px">
      <label>Adres<textarea name="address" rows="2" placeholder="Bijvoorbeeld:&#10;Blaak 10&#10;3011 TA Rotterdam">${esc((co.address ?? []).join("\n"))}</textarea></label>
      <div class="row"><label>KvK-nummer<input name="kvk" inputmode="numeric" value="${esc(co.kvk ?? "")}"></label><label>Btw-nummer<input name="vat" placeholder="Bijv. NL001234567B01" value="${esc(co.vat ?? "")}"></label></div>
      <div class="row"><label>Btw-percentage op je facturen<input name="vatPercent" inputmode="decimal" value="${esc(co.vatPercent ?? "21")}"><small>Je prijzen zijn inclusief deze btw.</small></label></div>
      <label class="check"><input type="checkbox" name="enforce" ${co.enforce ? "checked" : ""}> Extra servers van klanten echt uitzetten<small>De Dienst kijkt elk uur of een klant meer servers draait dan zijn bundel toestaat. Uit: je krijgt alleen een melding.</small></label>
      </div></details>
      <p class="msg"></p>${nav()}</form>`;
    wire();
    {
      const f = $("#af"), dom = (config.domain ?? "").split(".")[0];
      aanname(f.elements.name, dom ? `${dom.charAt(0).toUpperCase()}${dom.slice(1)} Cloud` : "Mijn Eigen Cloud", "Zo heet je Dienst in de app en in mails. Later te wijzigen bij Bedrijf.");
      aanname(f.email, a.defaultEmail, "Je meldadres. Hier komen meldingen en de inlog voor het beheer.");
    }
    $("#af").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try { await busy($("button.primary", f), () => api("/api/aanbieder/bedrijf", { method: "POST", body: { name: f.elements.name.value, address: f.address.value, kvk: f.kvk.value, vat: f.vat.value, email: f.email.value, vatPercent: f.vatPercent.value, enforce: f.enforce.checked } })); await aStep("accounts"); }
      catch (err) { formMsg(f, err.message); }
    };
    return;
  }
  if (a.step === "accounts") {
    const ac = a.accounts ?? {};
    const field = (name, label, value, extra = "") => `<label>${label}<input name="${name}" value="${esc(value ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false" ${extra}></label>`;
    box.innerHTML = `${head}<form class="fields panel" id="af"><p class="muted" style="margin:0">Deze accounts heb je pas nodig als je klanten wilt aannemen. Vul in wat je al hebt; de rest kan later.</p>
      <div><button type="button" class="btn" id="aLater">Overslaan, later koppelen</button></div>
      <h3 style="margin:0">Scaleway${heb(ac.scalewaySecretKey)}</h3><small class="muted">${A_HELP.scaleway}</small>
      ${regelKnop("scaleway", ac.scalewaySecretKey ? "Opnieuw regelen met één sleutel" : "Regel het met één sleutel")}
      <details ${ac.scalewaySecretKey && !telefoon() ? "open" : ""}><summary>Of vul de Scaleway-sleutel zelf in</summary><div class="fields" style="margin-top:10px">${uitleg(A_HELP.scalewayHand)}
      <div class="row">${field("scalewaySecretKey", "Geheime sleutel", ac.scalewaySecretKey, 'placeholder="8-4-4-4-12 tekens"')}${field("scalewayOrgId", "Organisatie-ID", ac.scalewayOrgId)}</div></div></details>
      <h3 style="margin:0">Mollie${heb(ac.mollieKey)}</h3><small class="muted">${A_HELP.mollie}</small>
      ${field("mollieKey", "API-sleutel", ac.mollieKey, 'placeholder="test_…"')}
      ${regelKnop("mollie", "Nagaan wat er bij Mollie nog aan moet")}
      <h3 style="margin:0">deSEC${heb(ac.desecToken)}</h3>${uitleg(A_HELP.desec)}
      ${ac.desecToken ? "" : regelKnop("desec", "Nog geen deSEC-account? Laat de app er een maken")}
      ${field("desecToken", "Token", ac.desecToken)}
      <h3 style="margin:0">Mail versturen${heb(ac.smtp)}</h3>${uitleg(config?.mailRelay ? A_HELP.smtp : A_HELP.smtpZelf)}
      ${regelKnop("mail", "Regel de mail via Scaleway")}
      ${config?.mailRelay ? `<label class="check"><input type="checkbox" name="smtpCloud" ${!ac.smtp || ac.smtpFromCloud ? "checked" : ""}> Via de mail van mijn eigen cloud${ac.smtpFromCloud ? ` (${esc(ac.smtp)})` : ""}</label>` : ""}
      <div class="row">${field("smtpUrl", "Andere mailserver", "", `placeholder="${ac.smtp && !ac.smtpFromCloud ? `Nu ${esc(ac.smtp)}; leeg = zo laten` : "Bijv. smtp://gebruiker:wachtwoord@smtp.tem.scaleway.com:587"}"`)}${field("mailFrom", "Afzender", ac.mailFrom, 'type="email"')}</div>
      <details ${(ac.openproviderUser || ac.adresUrl) && !telefoon() ? "open" : ""}><summary>Optioneel: domeinen verkopen en gratis adressen</summary><div class="fields" style="margin-top:10px">
        <small class="muted">${A_HELP.openprovider}</small>
        <div class="row">${field("openproviderUser", "Openprovider-gebruiker", ac.openproviderUser)}${field("openproviderPass", "Wachtwoord", ac.openproviderPass, 'type="password"')}</div>
        <small class="muted">${A_HELP.adres}</small>
        ${field("adresUrl", "Adressendienst", ac.adresUrl, 'placeholder="Bijvoorbeeld https://adressen.eigencloud.nl"')}
      </div></details>
      <details ${(ac.upcloudToken || ac.hetznerToken) && !telefoon() ? "open" : ""}><summary>Optioneel: servers bij UpCloud of Hetzner</summary><div class="fields" style="margin-top:10px">
        ${uitleg(A_HELP.servers)}
        <div class="row">${field("upcloudToken", "UpCloud-token", ac.upcloudToken)}${field("hetznerToken", "Hetzner-token", ac.hetznerToken)}</div>
      </div></details>
      <ul class="results" id="aChecks"></ul>
      <p class="msg"></p>${nav(undefined, "Controleren en verder")}</form>`;
    wire();
    $("#aLater").onclick = () => aStep("adres").catch((e) => formMsg($("#af"), e.message));
    vouw($("#af"), "h3", { open: -1 });
    wireRegel($("#af"), a, () => renderAanbieder());
    $("#af").smtpUrl.oninput = (e) => { if (e.target.value.trim() && $("#af").smtpCloud) $("#af").smtpCloud.checked = false; };
    $("#af").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = Object.fromEntries(["scalewaySecretKey", "scalewayOrgId", "mollieKey", "desecToken", "mailFrom", "openproviderUser", "openproviderPass", "adresUrl", "upcloudToken", "hetznerToken"].map((n) => [n, f[n].value]));
      // Mailserver: leeg laten = de bewaarde houden (het wachtwoord staat er niet in het scherm bij).
      if (f.smtpCloud?.checked && !f.smtpUrl.value.trim()) body.smtpUrl = "";
      else if (f.smtpUrl.value.trim()) body.smtpUrl = f.smtpUrl.value;
      try {
        const r = await busy($("button.primary", f), () => api("/api/aanbieder/accounts", { method: "POST", body }));
        $("#aChecks").innerHTML = resultItems(r.checks);
        if (r.ok) { formMsg(f, r.checks.length ? (r.klanten ? "Alles werkt." : "Wat je invulde, werkt. De rest kan later.") : "Niets ingevuld; dat kan later.", true); setTimeout(() => aStep("adres").catch(() => {}), 900); }
        else formMsg(f, "Een sleutel werkt nog niet; pas aan wat rood is, of maak het veld leeg om het later te doen.");
      } catch (err) { formMsg(f, err.message); }
    };
    return;
  }
  if (a.step === "adres") {
    box.innerHTML = `${head}<form class="fields panel" id="af"><p class="muted" style="margin:0">Op dit adres vinden je klanten en de app je Dienst, en log je in op het beheer.</p>
      <label>Adres van je Dienst<input name="url" value="${esc(a.url ?? "")}" placeholder="Bijvoorbeeld dienst.jouwbedrijf.nl" autocapitalize="off" spellcheck="false" required></label>
      ${a.server ? `<p class="note warn" style="margin:0">Een nieuw adres gaat pas in na <b>Opnieuw opzetten</b>.</p>` : ""}
      <div id="aDns" class="fields"></div>
      <details ${a.adressen && !telefoon() ? "open" : ""}><summary>Ook de gratis-adressendienst draaien</summary><div class="fields" style="margin-top:10px">
        ${uitleg(A_HELP.adressen)}
        <label class="check"><input type="checkbox" name="adrAan" ${a.adressen ? "checked" : ""}> Ja, draai de gratis-adressendienst op de server van mijn Dienst</label>
        <div class="row"><label>Gedeelde zone<input name="adrZone" value="${esc(a.adressen?.zone ?? a.defaultAdressenZone ?? "")}" placeholder="Bijv. eigencloud.nl" autocapitalize="off" spellcheck="false"></label>
          <label>deSEC-token voor die zone<input name="adrToken" value="${esc(a.adressen?.desecToken ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false"></label></div>
        <label>Adres van de adressendienst<input name="adrHost" value="${esc(a.adressen?.host ?? a.defaultAdressenHost ?? "")}" autocapitalize="off" spellcheck="false"><small>Dit adres komt in de DNS op dezelfde manier als dat van je Dienst. Andere Diensten vinden het via de lijst van aanbieders ("adressen" op de standaardregel).</small></label>
        ${a.server ? `<p class="note warn" style="margin:0">Aan- of uitzetten gaat in na <b>Opnieuw opzetten</b>.</p>` : ""}
        <ul class="results" id="adrChecks"></ul>
      </div></details>
      <p class="msg"></p>${nav()}</form>`;
    wire();
    aanname($("#af").url, a.defaultUrl, "Afgeleid van je eigen domein. Later te wijzigen.");
    const dnsUi = dnsChooser($("#aDns"), a, $("#af").url);
    vouw($("#aDns"), "h3");
    vouw($("#af"), "h3");
    $("#af").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        await busy($("button.primary", f), async () => {
          await api("/api/aanbieder/adres", { method: "POST", body: { url: f.url.value } });
          await dnsUi.save();
          if (f.adrAan.checked) {
            const r = await api("/api/aanbieder/adressen", { method: "POST", body: { zone: f.adrZone.value, desecToken: f.adrToken.value, host: f.adrHost.value } });
            $("#adrChecks").innerHTML = resultItems(r.checks);
            if (!r.ok) throw new Error("De adressendienst kan zo nog niet: pas aan wat rood is.");
          } else if (a.adressen) await api("/api/aanbieder/adressen", { method: "POST", body: { aan: false } });
        });
        await aStep("server");
      } catch (err) { formMsg(f, err.message); }
    };
    return;
  }
  if (a.step === "server") return aanbiederServer(box, a, head, nav, wire);
  // opzetten
  const missing = [!a.ready.bedrijf && "je bedrijfsgegevens", !a.ready.accounts && "een sleutel bij Accounts die nog niet werkt", !a.ready.adres && "het adres", !a.ready.server && "de server"].filter(Boolean);
  const h = a.hosting ?? {}, bk = a.backup ?? {};
  const moved = a.server && (a.server.provider !== h.provider || a.server.region !== h.region);
  box.innerHTML = `${head}<form class="fields panel" id="af">
    <p style="margin:0">${a.server ? `Je Dienst krijgt een <b>nieuwe server</b>${moved ? ` bij ${esc(h.name)} in ${esc(h.city)}` : ""} met de nieuwe instellingen. De huidige server maakt eerst een laatste back-up; de nieuwe zet die terug. Een paar minuten is de Dienst niet bereikbaar.` : `De console zet een server op bij <b>${esc(h.name ?? "")}</b> in ${esc(h.city ?? "")} (${esc(h.size ?? "")}${h.monthly != null ? `, ${eur(h.monthly)} per maand` : ""}) ${a.backup ? ` en bewaart de back-ups bij <b>${esc(bk.name ?? "")}</b> (${esc(bk.regionLabel ?? "")})` : ""}.${h.provider === "scaleway" || bk.auto ? " Bij Scaleway komt dat in een eigen project <b>eigen-cloud-dienst</b>." : ""} De Dienst staat daarna op <b>${esc(a.url ?? "")}</b>.`}</p>
    <p class="muted" style="margin:0"><small>${a.backup ? "Elk uur een versleutelde back-up, 30 dagen niet te wissen. " : "Nog zonder back-ups: regel die later bij Server en back-ups. "}De server werkt zichzelf 's nachts bij naar de nieuwste versie en zet de vorige terug als dat misgaat.</small></p>
    ${!a.server && a.ready.klanten === false ? `<p class="note" style="margin:0">Je Dienst draait straks al. Om klanten aan te nemen koppel je later Scaleway, Mollie, deSEC en mail, bij <a class="link" href="#aanbieder/nodig">Wat je nodig hebt</a>.</p>` : ""}
    ${missing.length ? `<p class="note warn" style="margin:0">Nog niet klaar: ${esc(missing.join(", "))}.</p>` : ""}
    ${a.server && a.wijzigingen !== "opnieuw" && !missing.length ? `<p class="note" style="margin:0">Alleen bedrijfsgegevens, sleutels of mail gewijzigd? Dan is een nieuwe server niet nodig: <button type="button" class="link" id="aApply2">wijzigingen toepassen</button> (de Dienst start even opnieuw).</p>` : ""}
    <ul class="results" id="aSteps"></ul>
    <p class="msg"></p>${nav(!missing.length, a.server ? "Opnieuw opzetten" : "Dienst opzetten")}</form>`;
  wire();
  $("#aApply2")?.addEventListener("click", async (e) => {
    try {
      const r = await busy(e.target, () => api("/api/aanbieder/toepassen", { method: "POST" }));
      await api("/api/aanbieder/stap", { method: "POST", body: { step: "klaar" } });
      renderAanbieder({ ok: true, text: r.restart ? "Toegepast. Je Dienst start nu opnieuw met de nieuwe instellingen." : "Toegepast." });
    } catch (err) { formMsg($("#af"), err.message); }
  });
  $("#af").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await busy($("button.primary", f), () => api("/api/aanbieder/opzetten", { method: "POST" }));
      $("#aSteps").innerHTML = resultItems(r.steps);
      setTimeout(() => renderAanbieder({ ok: true, text: r.replaced ? "De nieuwe server start op; over een paar minuten is je Dienst weer bereikbaar." : "Je Dienst start op. Dat duurt meestal 3 à 5 minuten." }), 1500);
    } catch (err) { if (err.data?.steps) $("#aSteps").innerHTML = resultItems(err.data.steps); formMsg(f, err.message); }
  };
}

/** Stap "Server en back-ups": aanbieder en regio (live prijzen, kleinste geschikte formaat) en de plek van de back-ups. */
function aanbiederServer(box, a, head, nav, wire) {
  const servers = state.offers.servers ?? [];
  const stores = (state.offers.stores ?? []).filter((o) => o.id !== "localfs");
  const linked = (config?.stores ?? []).filter((s) => s.type === "s3");
  const h = a.hosting, bk = a.backup;
  const hasKey = (id) => id === "scaleway" || !!config?.providers?.[id] || (a.hostingKeys ?? []).includes(id);
  box.innerHTML = `${head}<form class="fields panel" id="af">
    <p class="muted" style="margin:0">Kies waar de server van je Dienst draait. Back-ups kun je meteen of later regelen, ook bij een andere aanbieder. Alles is later te wijzigen met <b>Opnieuw opzetten</b>.</p>
    <h3 style="margin:0">Server</h3>
    <label>Aanbieder<select name="provider">${servers.map((o) => `<option value="${esc(o.id)}" ${o.id === (h?.provider ?? "scaleway") ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>
    <p class="muted" id="aGeen" style="margin:0" hidden></p>
    <div id="aKeys" class="fields"></div>
    <div><button type="button" class="btn" id="aPrices">Regio's en prijzen ophalen</button></div>
    <div id="aRegions" class="fields"></div>
    <h3 style="margin:0">Back-ups</h3>
    ${bk?.bucket ? `<p style="margin:0">De back-ups staan in <b>${esc(bk.bucket)}</b> bij ${esc(bk.name)} (${esc(bk.regionLabel)}). Die plek blijft hetzelfde, zodat een nieuwe server ze terug kan zetten.</p>`
      : `<label>Waar<select name="bwhere">${bk ? "" : `<option value="" selected>Later regelen (eerst zonder back-ups)</option>`}${linked.map((s) => `<option value="store:${esc(s.name)}">Gekoppelde opslag van je cloud: ${esc(s.name)}</option>`).join("")}${stores.map((o) => `<option value="${esc(o.id)}" ${bk && o.id === bk.provider ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select></label>
      <div id="aBackup" class="fields"></div>`}
    <p class="msg"></p>${nav()}</form>`;
  wire();
  const f = $("#af");
  vouw(f, "h3");
  const offer = () => servers.find((o) => o.id === f.provider.value);
  const now = () => (h && h.provider === f.provider.value ? `<p class="muted" style="margin:0">Nu gekozen: ${esc(h.name)}, ${esc(h.regionLabel)} (${esc(h.size)}, ${esc(eur(h.monthly))} per maand)</p>` : "");
  const keys = () => {
    const o = offer();
    $("#aKeys").innerHTML = !o ? "" : o.id === "scaleway"
      ? `<small class="muted">Met je Scaleway-sleutel van stap 2, in een eigen project eigen-cloud-dienst.</small>`
      : `${o.keyHelp ? `<small class="muted">${esc(o.keyHelp)}</small>` : ""}${fieldInputs(o.fields, { optional: hasKey(o.id), placeholder: () => (hasKey(o.id) ? "Bewaard; leeg laten = zo laten" : "") })}`;
    $("#aRegions").innerHTML = now();
    const geen = $("#aGeen"), zin = o?.geenNieuweData || o?.regions.find((r) => r.geenNieuw)?.geenNieuw;
    if (geen) { geen.hidden = !zin; geen.textContent = zin || ""; }
  };
  keys();
  f.provider.onchange = keys;
  const fields = () => Object.fromEntries($$("#aKeys input").map((i) => [i.name, i.value]));
  $("#aPrices").onclick = async (e) => {
    try {
      const r = await busy(e.target, () => api("/api/aanbieder/server", { method: "POST", body: { provider: f.provider.value, fields: fields() } }));
      const pick = h?.provider === f.provider.value ? h.region : r.regions.find((x) => !x.error)?.region;
      $("#aRegions").innerHTML = r.regions.map((x) => `<label class="check"><input type="radio" name="region" value="${esc(x.region)}" ${x.error ? "disabled" : x.region === pick ? "checked" : ""}> ${FLAGS[x.country] ?? ""} ${esc(x.label)} <small class="muted">${x.error ? esc(x.error) : `${esc(x.sizeLabel)} (${esc(x.size)}), ${esc(eur(x.monthly))} per maand`}</small></label>`).join("");
      formMsg(f, "");
    } catch (err) { formMsg(f, err.message); }
  };
  const backupForm = () => {
    const w = f.bwhere?.value;
    if (f.bwhere && !w) { $("#aBackup").innerHTML = `<small class="muted">Je Dienst draait dan eerst zonder back-ups. Kies later een plek en zet hem opnieuw op; dat duurt een paar minuten.</small>`; return; }
    if (!w) return;
    if (w.startsWith("store:")) { $("#aBackup").innerHTML = `<small class="muted">Met de sleutels van deze opslag. De Dienst krijgt er een eigen bucket, 30 dagen niet te wissen.</small>`; return; }
    const o = stores.find((x) => x.id === w);
    const same = bk?.provider === o.id;
    $("#aBackup").innerHTML = `<small class="muted">${esc(o.help ?? "")}</small>
      ${o.regions.length > 1 ? `<label>Locatie<select name="bRegion">${o.regions.map((r) => `<option value="${esc(r.id)}" ${same && r.id === bk.region ? "selected" : ""}>${FLAGS[r.country] ?? ""} ${esc(r.label)}</option>`).join("")}</select></label>` : `<input type="hidden" name="bRegion" value="${esc(o.regions[0]?.id ?? "")}">`}
      ${o.customEndpoint ? `<label>Endpoint<input name="bEndpoint" placeholder="https://…" autocomplete="off" spellcheck="false"></label>` : ""}
      ${o.id === "scaleway" ? `<small class="muted">Sleutels leeg laten: de console maakt zelf een sleutel die alleen opslag in het project eigen-cloud-dienst mag.</small>` : ""}
      <div class="row"><label>Toegangssleutel<input name="bAccess" autocomplete="off" spellcheck="false" ${same ? 'placeholder="Bewaard; leeg laten = zo laten"' : ""}></label><label>Geheime sleutel<input name="bSecret" type="password" autocomplete="off" ${same ? 'placeholder="Bewaard; leeg laten = zo laten"' : ""}></label></div>`;
  };
  backupForm();
  if (f.bwhere) f.bwhere.onchange = backupForm;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const region = $("input[name=region]:checked", f)?.value;
    try {
      await busy($("button.primary", f), async () => {
        if (region) await api("/api/aanbieder/server", { method: "POST", body: { provider: f.provider.value, region, fields: fields() } });
        else if (!h || h.provider !== f.provider.value) throw new Error("Haal eerst de regio's en prijzen op en kies een regio");
        const w = f.bwhere?.value;
        if (!w) return;
        if (w.startsWith("store:")) return api("/api/aanbieder/backup", { method: "POST", body: { store: w.slice(6) } });
        // Zelfde plek en geen nieuwe sleutels: laten zoals het is.
        if (bk?.provider === w && (w !== "scaleway" || bk.region === f.bRegion.value) && !f.bAccess.value.trim() && !f.bSecret.value.trim() && !f.bEndpoint?.value.trim()) return;
        return api("/api/aanbieder/backup", { method: "POST", body: { provider: w, region: f.bRegion.value, endpoint: f.bEndpoint?.value ?? "", accessKey: f.bAccess.value, secretKey: f.bSecret.value } });
      });
      await aStep("opzetten");
    } catch (err) { formMsg(f, err.message); }
  };
}
