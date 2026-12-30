// Startscherm van de Android-app: verbinden met je cloud, of er zelf een opzetten.
(function () {
  "use strict";
  var phone = window.EigenPhone;
  var $ = function (s) { return document.querySelector(s); };
  var info = {};
  try { info = JSON.parse(phone.info()) || {}; } catch (e) { info = {}; }

  // De foto bovenaan: dezelfde als op het slot (startfoto.js zet hem neer).
  if (info.voorkant) { $("#startFoto").dataset.hoe = info.voorkant.hoe; $("#startFoto").dataset.foto = info.voorkant.foto; }

  var clouds = [];
  try { clouds = JSON.parse(phone.clouds()) || []; } catch (e) { clouds = []; }

  /** Eén van je clouds, om te openen. */
  function cloudKnop(c) {
    var b = document.createElement("button"), naam = document.createElement("b"), wie = document.createElement("span");
    b.className = "choice"; naam.textContent = c.naam; wie.className = "muted";
    wie.textContent = c.ingelogd ? c.wie || "" : "Hier moet je opnieuw inloggen";
    b.append(naam, wie);
    b.addEventListener("click", function () { phone.wissel(c.nr); });
    return b;
  }

  // Kluis op deze telefoon: beheer van je cloud; alleen een Dienst (nog geen cloud): toch een eigen cloud maken.
  function setup() {
    if (info.console && info.dienstOnly) {
      $("#setup b").textContent = "Ook een eigen cloud maken";
      $(".ask").textContent = "Wat wil je doen?";
      $("#setup .muted").textContent = "Mail, agenda en foto's voor jezelf, met dezelfde kluis. Je Dienst blijft zoals hij is.";
    } else if (info.console) {
      $("#setup b").textContent = "Beheer openen";
      $(".ask").textContent = "Wat wil je doen?";
      $("#setup .muted").textContent = "Je cloud starten, laten slapen of wakker maken, en instellingen van je servers.";
    }
  }
  setup();
  window.kort($("#about"), 0);

  // ── Aanbieder worden, of je eigen Dienst beheren ("ESAPE beheren") ──
  function provider() {
    var own = !!info.dienstOwn;
    var name = info.dienstName || (info.dienstOwn || "").replace(/^https:\/\//, "");
    var title = own ? name + " beheren" : "Aanbieder worden";
    $("#providerTitle").textContent = title;
    $("#providerText").textContent = own
      ? "Je Dienst: klanten, aanbod en prijzen, sleutels, server en back-ups. Alles op één plek."
      : "Draai je eigen Eigen Cloud Dienst, met je eigen naam en prijzen. Mensen nemen dan bij jou een cloud. Een eigen cloud is niet nodig.";
    $("#dienstOwn").textContent = title;
    $("#providerAbout").textContent = own
      ? "Je eigen Dienst (" + (info.dienstOwn || "").replace(/^https:\/\//, "") + ") beheer je in de app. Ben je ook medewerker van een andere Dienst? Open dan het beheer daarvan."
      : "Bied je Eigen Cloud aan anderen aan? Zet je eigen Dienst op, of open het beheer van een Dienst waar je medewerker bent.";
  }
  function openProvider() {
    if (phone.openConsoleAt) phone.openConsoleAt("#aanbieder"); else phone.openConsole();
  }
  provider();
  // Terug uit de console (bijv. net je Dienst opgezet): het startscherm bijwerken.
  document.addEventListener("visibilitychange", function () { if (!document.hidden) reload(); });

  var home = location.hash === "#offline" && info.cloud ? "offline" : "welcome";
  function show(id) {
    $("#connecting").hidden = id !== "connecting";
    $("#welcome").hidden = id !== "welcome";
    $("#offline").hidden = id !== "offline";
    $("#about").hidden = id !== "about";
    $(".foot").hidden = id === "about";
    $("#beeldmerk").style.display = $("#startFoto").style.display = id === "about" ? "none" : "";
    window.scrollTo(0, 0);
  }
  show(location.hash === "#over" ? "about" : home);
  // Laden van je cloud mislukt terwijl dit scherm nog openstond: alleen het anker verandert, dus zelf opnieuw tekenen.
  window.addEventListener("hashchange", function () { if (location.hash === "#offline") location.reload(); });

  // ── De voorgekozen cloud van deze app: bij de eerste start meteen erheen, alleen inloggen blijft over ──
  var PRESET_TEXT = "Je hoeft alleen in te loggen.";
  function presetMsg(error) {
    $("#presetText").textContent = error ? error + " Tik om het opnieuw te proberen." : PRESET_TEXT;
    $("#presetText").className = error ? "msg err" : "muted";
  }
  function goPreset() { presetMsg(""); show("connecting"); phone.connectPreset(); }
  function ownChoice() { if (info.preset && !info.cloud) phone.ownChoice(); }
  if (info.preset && !info.cloud) {
    document.querySelectorAll(".presethost").forEach(function (s) { s.textContent = info.preset.replace(/^https:\/\//, ""); });
    $("#presetGo").hidden = false;
    $("#haveCloud b").textContent = "Andere cloud verbinden";
    presetMsg(location.hash === "#offline" ? "Je cloud is nu niet bereikbaar." : "");
    $("#presetGo").addEventListener("click", goPreset);
    $("#presetOther").addEventListener("click", function () { ownChoice(); show("welcome"); });
    if (info.presetAuto && !location.hash) goPreset();
  }

  // ── "Nieuwe of andere cloud" (Meer, of het inlogscherm) terwijl deze telefoon al een cloud heeft ──
  if (info.cloud && home === "welcome") {
    var host = info.cloudNaam || info.cloud.replace(/^https?:\/\//, "");
    $("#backToCloud").hidden = false;
    $("#backToCloud span").textContent = host;
    $("#backToCloud button").addEventListener("click", function () { phone.retry(); });
    $(".ask").textContent = "Wat wil je doen?";
    if (!info.console) $("#setup b").textContent = "Nieuwe cloud opzetten";
    $("#haveCloud b").textContent = "Andere cloud verbinden";
    // Hij komt erbij: elke cloud houdt zijn eigen inlog en keuzes, en wat van de ene is komt niet in de andere.
    $("#haveCloud .muted").textContent = "Die komt erbij. Je wisselt met een tik op je naam bij Instellingen.";
    if (clouds.length > 1) {
      $("#backToCloud").hidden = true;
      $("#clouds").hidden = false;
      clouds.forEach(function (c) { $("#clouds").append(cloudKnop(c)); });
    }
  }

  // ── Over Eigen Cloud ──
  function reload() { try { info = JSON.parse(phone.info()) || {}; } catch (e) { /* oud */ } renderAbout(); provider(); setup(); }
  function when(ms) {
    if (!ms) return "nog niet";
    var d = new Date(ms), now = new Date();
    var t = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
    return d.toDateString() === now.toDateString() ? "vandaag om " + t : d.getDate() + "-" + (d.getMonth() + 1) + " om " + t;
  }
  var updMsg = "";
  function renderAbout() {
    var u = (info.updates || {}).status || {};
    $("#ver").textContent = info.version || "";
    $("#footVer").textContent = info.version || "";
    var line = u.installing ? "Versie " + u.installing + " wordt geïnstalleerd…"
      : u.available ? "Versie " + u.available + " is beschikbaar."
      : "Je hebt de nieuwste versie. Laatst gekeken: " + when(u.checked) + ".";
    if (u.geweigerd && u.available && u.error) line = u.error; // wat je dan kunt doen: weigering.js
    if (updMsg) line = updMsg;
    if (u.error && !u.available && !updMsg) line += " Laatste poging mislukte: " + u.error;
    $("#upd").textContent = line;
    $("#install").hidden = !u.available;
    $("#autoUpd").checked = !!(info.updates || {}).on;
    $("#cloud").textContent = info.kastje ? info.cloudNaam + ", " + info.kastje.adres : info.cloud ? info.cloud.replace(/^https:\/\//, "") : "nog niet verbonden";
    $("#beheer").textContent = info.console ? "kluis op deze telefoon" : "nog niet ingesteld";
    $("#device").textContent = (info.device || "") + (info.android ? " · Android " + info.android : "");
    $("#resetConsole").hidden = !info.console;
  }
  renderAbout();
  $("#aboutLink").addEventListener("click", function () { reload(); show("about"); });
  $("#back").addEventListener("click", function () {
    updMsg = "";
    // Vanuit je cloud (Instellingen → Telefoon) hierheen gekomen? Dan terug naar daar.
    if (location.hash === "#over" && history.length > 1) history.back(); else show(home);
  });
  $("#check").addEventListener("click", function (e) { e.target.disabled = true; updMsg = "Bezig met zoeken…"; renderAbout(); phone.checkUpdate(); });
  $("#install").addEventListener("click", function (e) { e.target.disabled = true; updMsg = "Bezig met bijwerken…"; renderAbout(); phone.installUpdate(); });
  $("#news").addEventListener("click", function () { if (phone.whatsNew) phone.whatsNew(); });
  $("#errors").hidden = !phone.foutenTonen;
  $("#errors").addEventListener("click", function () { phone.foutenTonen(); });
  $("#autoUpd").addEventListener("change", function (e) { phone.set("updates", e.target.checked); });
  var repo = "https://github.com/" + (info.repo || "renevanes/own-cloud");
  $("#source").addEventListener("click", function (e) { e.preventDefault(); location.href = repo + "/releases"; });
  // De uitleg op de openbare site, in de taal van de app (web/shared/hulplink.js doet hetzelfde voor de cloud).
  var site = "https://renevanes.github.io/own-cloud/" + (document.documentElement.lang === "en" ? "en/" : "");
  $("#manual").addEventListener("click", function (e) { e.preventDefault(); location.href = site + "hulp.html"; });
  $("#helpLink").addEventListener("click", function (e) { e.preventDefault(); location.href = site + "hulp-beginnen.html"; });
  $("#resetConsole").addEventListener("click", function () {
    if (confirm("Beheerkluis van deze telefoon wissen?\n\nDe sleutels voor het beheer van je cloud verdwijnen van deze telefoon. Je cloud blijft draaien. Met je herstelsleutel (op je herstelblad) zet je het beheer later weer terug.")) phone.resetApp("console");
  });
  $("#resetAll").addEventListener("click", function () {
    if (confirm("De app helemaal opnieuw instellen?\n\nDe app vergeet je cloud, je inlog, de beheerkluis en alle instellingen, alsof hij net is geïnstalleerd. Je cloud zelf en je foto's daarin blijven bestaan. Voor het beheer heb je daarna je herstelsleutel nodig.")) phone.resetApp("all");
  });

  // ── Voor aanbieders: beheer van je Eigen Cloud Dienst ──
  var dienstForm = $("#dienstForm");
  function dienstMsg(text) {
    var m = dienstForm.querySelector(".msg");
    m.textContent = text || "";
    m.className = text ? "msg err" : "msg";
  }
  $("#dienstOpen").addEventListener("click", function () {
    if (!phone.openDienst) { dienstMsg("Werk de app bij om het beheer van je dienst te openen."); dienstForm.hidden = false; return; }
    dienstForm.address.value = (info.dienst || "").replace(/^https:\/\//, "");
    dienstMsg("");
    dienstForm.hidden = false;
    $("#dienstOpen").hidden = true;
    dienstForm.address.focus();
  });
  $("#dienstCancel").addEventListener("click", function () {
    dienstForm.hidden = true;
    $("#dienstOpen").hidden = false;
    dienstMsg("");
  });
  dienstForm.addEventListener("submit", function (e) {
    e.preventDefault();
    dienstMsg("");
    if (phone.openDienst) phone.openDienst(dienstForm.address.value);
  });

  var form = $("#connect");
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = form.querySelector("button");
    btn.disabled = true;
    btn.textContent = "Bezig…";
    form.querySelector(".msg").textContent = "";
    phone.connect(form.address.value);
  });
  window.addEventListener("eigenphone", function (e) {
    var d = e.detail || {};
    if (d.type === "update" || d.type === "changed") {
      updMsg = d.error || (d.installing ? "Versie " + d.installing + " wordt geïnstalleerd…" : d.type === "update" && !d.available ? "Je hebt de nieuwste versie." : "");
      $("#check").disabled = false; $("#install").disabled = false;
      reload();
      return;
    }
    if (d.type === "dienst") {
      if (d.error) { dienstMsg(d.error); return; }
      info.dienst = d.url;
      dienstForm.hidden = true;
      $("#dienstOpen").hidden = false;
      return;
    }
    if (d.type === "preset") {
      presetMsg(d.error);
      if (!$("#connecting").hidden) show("welcome");
      return;
    }
    if (d.type !== "connect") return;
    var btn = form.querySelector("button");
    btn.disabled = false;
    btn.textContent = "Verbinden";
    var m = form.querySelector(".msg");
    m.textContent = d.error;
    m.className = "msg err";
  });
  // Nieuwe cloud: meteen naar de eerste stap ("Kies je adres"), zonder dezelfde vraag in Beheer nog eens.
  $("#setup").addEventListener("click", function () {
    ownChoice();
    if ((!info.console || info.dienstOnly) && phone.openConsoleAt) phone.openConsoleAt("#jij"); else phone.openConsole();
  });
  // "Ja, verbinden" en "Eerst alleen op deze telefoon" klappen hun keuzes open onder de knop.
  function toggle(btn, panel, focus) {
    btn.addEventListener("click", function () {
      var open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.classList.toggle("on", open);
      if (open && focus) focus();
    });
  }
  toggle($("#haveCloud"), $("#connect"), function () { $("#connect input").focus(); });

  // ── Een kastje thuis: de app zoekt het op je eigen netwerk (Kastje.java); jij zegt of het klopt ──
  var kastjes = 0, zoekt = false;
  function zoekKastjes() {
    if (zoekt) return;
    zoekt = true; kastjes = 0;
    $("#kastjeLijst").textContent = "";
    $("#kastjeWeer").hidden = true;
    $("#kastjeStand").className = "muted";
    $("#kastjeStand").textContent = "Bezig met zoeken…";
    phone.kastjes();
  }
  function kastjeKnop(k) {
    var b = document.createElement("button"), naam = document.createElement("b"), code = document.createElement("span");
    b.className = "choice"; naam.textContent = "Kastje op " + k.adres.replace(/:\d+$/, ""); code.className = "muted"; code.textContent = "Controlecode: " + k.code;
    b.append(naam, code);
    b.addEventListener("click", function () { ownChoice(); phone.kastje(k.adres, k.vinger); });
    $("#kastjeLijst").append(b);
  }
  if (phone.kastjes) {
    $("#kastje").hidden = false;
    toggle($("#kastje"), $("#kastjes"), zoekKastjes);
    $("#kastjeZoek").addEventListener("click", zoekKastjes);
    $("#kastjeAdres").addEventListener("click", function () { $("#kastje").click(); if ($("#connect").hidden) $("#haveCloud").click(); });
    window.addEventListener("eigenphone", function (e) {
      var d = e.detail || {};
      if (d.type === "connect" && d.error && !$("#kastjes").hidden) { $("#kastjeStand").textContent = d.error; $("#kastjeStand").className = "msg err"; }
      if (d.type !== "kastje") return;
      if (d.kastje) { kastjes++; kastjeKnop(d.kastje); return; }
      zoekt = false;
      $("#kastjeWeer").hidden = false;
      if (d.error) { $("#kastjeStand").textContent = d.error; $("#kastjeStand").className = "msg err"; return; }
      $("#kastjeStand").textContent = kastjes ? "Tik op je kastje." : "Geen kastje gevonden. Zit deze telefoon op de wifi van thuis? Staat het kastje aan, en zit het met een netwerkkabel aan je router? Wifi werkt niet op het kastje. Net aangezet? Wacht dan een paar minuten.";
    });
  }
  toggle($("#phoneOnly"), $("#onPhone"), ownChoice);
  $("#provider").addEventListener("click", openProvider);
  $("#dienstOwn").addEventListener("click", openProvider);
  $("#manage").addEventListener("click", function () { phone.openConsole(); });
  $("#retry").addEventListener("click", function () { phone.retry(); });
  // Is deze telefoon losgekoppeld, dan blijft de kopie nog even staan (Kopie.java).
  $("#kopieApart").hidden = !info.kopieApart || !!info.cloud;
  $("#kopieApart button").addEventListener("click", function () { phone.kopieOpen(); });

  // ── Je cloud antwoordt niet: zelf blijven kijken en vanzelf verder gaan ──
  // De app zelf bijwerken kan dan ook: die komt van GitHub, niet van je cloud.
  var WACHT = [5, 10, 10, 15, 20, 30], wekker = null, vraagt = false;
  function poging(zet) {
    try {
      if (zet !== undefined) sessionStorage.setItem("offline.poging", zet + "|" + Date.now());
      var p = (sessionStorage.getItem("offline.poging") || "").split("|");
      return Date.now() - Number(p[1]) < 120000 ? Number(p[0]) : 0; // een storing van daarnet: niet weer vooraan beginnen
    } catch (e) { return zet || 0; }
  }
  function kijk() {
    clearTimeout(wekker);
    if (vraagt || document.hidden || $("#offline").hidden) return;
    vraagt = true;
    $("#offlineStand").textContent = "Bezig met kijken…";
    phone.bereikbaar();
  }
  function straks() {
    var n = poging();
    poging(n + 1);
    clearTimeout(wekker);
    wekker = setTimeout(kijk, WACHT[Math.min(n, WACHT.length - 1)] * 1000);
  }
  function offlineUpdate() { $("#offlineUpdate").hidden = !((info.updates || {}).status || {}).available; }
  if (home === "offline" && info.kastje) {
    $("#offlineKop").textContent = "Je kastje is niet bereikbaar";
    $("#offlineUitleg").textContent = "Ben je thuis, met je telefoon op de wifi? Kijk dan of het kastje aan staat en met een netwerkkabel aan je router zit. Wifi werkt niet op het kastje. Buitenshuis kun je er nog niet bij. Zodra het antwoordt, gaat de app vanzelf verder.";
    $("#manage").hidden = true;
  }
  if (home === "offline") {
    $("#offlineToestel").hidden = typeof phone.openOnPhone !== "function";
    // Staat er een kopie op deze telefoon (Kopie.java), dan kun je daar ook zonder cloud in kijken.
    $("#offlineKopie").hidden = !(info.kopie && info.kopie.er || info.kopieApart);
    $("#kopieOpenen").addEventListener("click", function () { phone.kopieOpen(); });
    offlineUpdate();
    if (phone.checkUpdate) phone.checkUpdate();
    $("#offlineUpdate").addEventListener("click", function (e) { e.target.disabled = true; $("#offlineStand").textContent = "Bezig met bijwerken…"; phone.installUpdate(); });
    window.addEventListener("eigenphone", function (e) {
      var d = e.detail || {};
      if (d.type === "update" || d.type === "changed") {
        offlineUpdate();
        if (!$("#offlineUpdate").disabled) return;
        $("#offlineUpdate").disabled = !!d.installing;
        if (d.error) $("#offlineStand").textContent = d.error;
        return;
      }
      if (d.type !== "bereikbaar") return;
      vraagt = false;
      if (d.ok && !$("#offline").hidden) { straks(); phone.retry(); return; }
      $("#offlineStand").textContent = d.dicht ? d.dicht : d.internet ? "Nog geen antwoord. Laatst gekeken: " + when(Date.now()) + "." : "Je telefoon heeft nu geen internet.";
      straks();
    });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) kijk(); });
    if (phone.bereikbaar) straks();
  }

  // Met meer clouds is een andere openen genoeg; heb je er maar één, dan is dit de weg om een verkeerd adres kwijt te raken.
  if (clouds.length > 1) $("#other").textContent = "Andere cloud openen";
  $("#other").addEventListener("click", function () { if (clouds.length > 1) { location.href = "/start.html?#keuzes"; } else phone.forget(); });

  // ── Op deze telefoon: agenda, foto's en opslag (OnPhoneActivity) ──
  var onPhone = typeof phone.openOnPhone === "function";
  $("#phoneOnly").hidden = !onPhone;
  $("#onPhoneAbout").hidden = !onPhone;
  document.querySelectorAll("[data-onphone]").forEach(function (b) { b.addEventListener("click", function () { phone.openOnPhone(b.dataset.onphone); }); });
  var gmail = typeof phone.openGmail === "function";
  ["#gmailOpen", "#gmailAbout"].forEach(function (s) { $(s).hidden = !gmail; $(s).addEventListener("click", function () { phone.openGmail(); }); });
})();
