/**
 * Het herstelblad, om af te drukken of als pdf te bewaren: genoeg om op een nieuwe telefoon alles terug te halen. De code is om te scannen; hetzelfde
 * staat eronder uitgeschreven, voor als de code beschadigd is of de camera niet wil.
 */
import qrcode from "qrcode";
import type { StoreConfig } from "../cluster/stores.js";
import { bladCode, opBlad } from "./herstelsleutel.js";
import { keyCheckCode, keyGroups } from "./routes/sleutel.js";
import type { AdminConfig } from "./vault.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]!);
const plek = (s: StoreConfig) => { try { return new URL(s.endpoint!).host; } catch { return s.name; } };

/** Zwarte vakjes als één vorm, zodat er bij het afdrukken geen naden tussen komen. */
export function codeBeeld(tekst: string): string {
  const { size, data } = qrcode.create(tekst, { errorCorrectionLevel: "M" }).modules, rand = 4;
  let d = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!data[y * size + x]) continue;
    let n = 1; while (x + n < size && data[y * size + x + n]) n++;
    d += `M${x + rand} ${y + rand}h${n}v1h-${n}z`; x += n;
  }
  return `<svg viewBox="0 0 ${size + 2 * rand} ${size + 2 * rand}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${size + 2 * rand}v${size + 2 * rand}H0z"/><path fill="#000" d="${d}"/></svg>`;
}

/** `knop`: op de computer staat het blad in een eigen tabblad, met een knop om af te drukken. */
export function herstelblad(c: AdminConfig, knop = true): string {
  const g = keyGroups(c), op = opBlad(c), ook = c.stores.filter((s) => !op.includes(s)), dienst = !!c.console.alleenDienst;
  const toegang = op.map((s) => `<table><caption>${esc(plek(s))}</caption>${([["Bucket", s.bucket ?? s.dir], ["Toegangssleutel", s.accessKey], ["Geheime sleutel", s.secretKey]] as const)
    .map(([n, w]) => (w ? `<tr><th>${n}</th><td>${esc(w)}</td></tr>` : "")).join("")}</table>`).join("");
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Herstelblad ${esc(c.domain ?? "")}</title>
<link rel="stylesheet" href="/shared/tokens.css"><style>
body{font-family:var(--font);color:#1d2a2f;background:#fff;max-width:720px;margin:32px auto;padding:0 24px;line-height:1.45;font-size:15px}
h1{font-size:28px;margin:0 0 4px}h2{font-size:18px;margin:20px 0 6px}.sub{color:#5b6b70;margin:0 0 18px}
.kop{display:flex;gap:24px;align-items:flex-start}.kop>div{flex:1}.kop svg{width:62mm;height:62mm;flex:none}
.key{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:8px 0}.key div{border:1.5px solid #1d2a2f;border-radius:8px;padding:8px 6px;text-align:center;font-size:19px;letter-spacing:.06em;font-variant-numeric:tabular-nums}
.key small{display:block;font-size:11px;color:#5b6b70;letter-spacing:0}
ol{margin:6px 0;padding-left:1.4em}ol li{margin:4px 0}.box{background:#e1f2eb;padding:10px 14px;border-radius:6px;margin:14px 0}
table{border-collapse:collapse;margin:8px 0 12px}caption{text-align:left;font-weight:600}th{text-align:left;font-weight:400;color:#5b6b70;padding:1px 14px 1px 0;white-space:nowrap}td{font-family:monospace;font-size:14px;word-break:break-all}
@media print{button{display:none}body{margin:0 auto}table,.key,.kop{break-inside:avoid}}
</style></head><body>
<h1>Herstelblad</h1><p class="sub">Eigen Cloud van ${esc(c.domain ?? c.cluster)} · gemaakt op ${new Date().toLocaleDateString("nl-NL", { dateStyle: "long" })}</p>
<div class="kop"><div><p style="margin-top:0">${op.length ? (dienst ? "Met alleen dit blad krijg je op een nieuwe telefoon het beheer van je Dienst terug." : "Met alleen dit blad krijg je op een nieuwe telefoon alles terug: je mail, agenda, foto's en bestanden, en het beheer van je cloud.") : dienst ? "Er zijn nog geen back-ups van je Dienst. Druk dit blad opnieuw af zodra je die hebt ingesteld: dan staat ook de toegang daartoe erop." : "Er is nog geen opslag gekoppeld. Druk dit blad opnieuw af zodra je cloud draait: dan staat ook de toegang tot je opslag erop."}</p>
<div class="box"><b>Bewaar het zoals je paspoort.</b> Wie dit blad heeft, kan bij alles. Leg het op twee plekken, bijvoorbeeld thuis en bij iemand die je vertrouwt. Maak er geen foto van.</div>
<ol><li>Installeer de Eigen Cloud-app op een telefoon, of de beheerconsole op een computer.</li>
<li>Kies <b>Ik heb al een Eigen Cloud</b>.</li>
<li>Scan de code, of typ over wat hieronder staat.</li>
${dienst ? "" : `<li>Slaapt je cloud of is hij niet bereikbaar? Kies <b>Wakker maken</b>. Meestal draait hij binnen een kwartier weer.</li>`}</ol></div>${codeBeeld(bladCode(c))}</div>
<h2>Je herstelsleutel</h2>
<div class="key">${g.map((x, i) => `<div>${x}<small>groep ${i + 1}</small></div>`).join("")}</div>
<p>Controlegetal: <b>${keyCheckCode(c)}</b></p>
${toegang ? `<h2>De toegang tot je opslag</h2>${op.length > 1 ? `<p style="margin:0">Eén is genoeg.</p>` : ""}${toegang}` : ""}
${ook.length ? `<p>Je gegevens staan ook bij: ${ook.map((s) => esc(`${plek(s)}${s.bucket ? ` (${s.bucket})` : ""}`)).join(", ")}.</p>` : ""}
<p>Werken de sleutels van je opslag niet meer? Log in bij die aanbieder en maak een nieuwe. Zorg dus dat je daar zonder je oude telefoon kunt inloggen.${c.console.dienst?.orderId ? " Heb je een pakket bij een aanbieder van Eigen Cloud, dan zijn je e-mailadres en de herstelsleutel op dit blad genoeg." : ""}</p>
${knop ? `<button onclick="print()">Afdrukken</button>` : ""}</body></html>`;
}
