/** Het blad met de herstelsleutel, om af te drukken of als pdf te bewaren. */
import type { StoreConfig } from "../cluster/stores.js";
import { keyCheckCode, keyGroups } from "./routes/sleutel.js";
import type { AdminConfig } from "./vault.js";

export const herstelblad = (c: AdminConfig) => recoverySheet(c, keyGroups(c), keyCheckCode(c));

function recoverySheet(c: AdminConfig, g: string[], check: string) {
  const plek = (s: StoreConfig) => { try { return new URL(s.endpoint!).host; } catch { return s.name; } };
  const esc = (s: string) => s.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]!);
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Herstelblad ${esc(c.domain ?? "")}</title>
<link rel="stylesheet" href="/shared/tokens.css"><style>
body{font-family:var(--font);color:#1d2a2f;background:#fff;max-width:720px;margin:40px auto;padding:0 24px;line-height:1.5}
h1{font-size:28px;margin:0 0 4px}.sub{color:#5b6b70;margin:0 0 28px}
.key{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:18px 0}.key div{border:1.5px solid #1d2a2f;border-radius:8px;padding:12px 8px;text-align:center;font-size:22px;letter-spacing:.06em;font-variant-numeric:tabular-nums}
.key small{display:block;font-size:11px;color:#5b6b70;letter-spacing:0}
ol li{margin:6px 0}.box{background:#e1f2eb;padding:12px 16px;border-radius:6px;margin:22px 0}
@media print{button{display:none}body{margin:0 auto}}
</style></head><body>
<h1>Herstelblad</h1><p class="sub">Eigen Cloud van ${esc(c.domain ?? c.cluster)} · gemaakt op ${new Date().toLocaleDateString("nl-NL", { dateStyle: "long" })}</p>
<p>Met deze sleutel en de toegang tot één opslagplaats krijg je alles terug: mail, agenda, foto's en de instellingen van je cloud. Zonder deze sleutel kan niemand je back-ups lezen — ook jij niet.</p>
<div class="key">${g.map((x, i) => `<div>${x}<small>groep ${i + 1}</small></div>`).join("")}</div>
<p>Controlegetal: <b>${check}</b></p>
<div class="box"><b>Bewaar dit blad op twee plekken</b>, bijvoorbeeld thuis in een map met belangrijke papieren en bij iemand die je vertrouwt. Niet als foto op je telefoon.</div>
<h2>Zo haal je alles terug</h2>
<ol><li>Installeer de Eigen Cloud-app op een telefoon, of de beheerconsole op een computer. Een ander toestel dan je oude mag.</li>
<li>Kies <b>Ik heb al een Eigen Cloud</b>.</li>
<li>Vul deze sleutel in en de toegangssleutel van één opslag. De naam van de bucket hoef je niet te weten.</li>
<li>Staat er dat je cloud slaapt of niet bereikbaar is? Kies <b>Wakker maken</b>. Meestal draait hij binnen een kwartier weer.</li></ol>
<p>Hier staan je gegevens:</p>
<ul>${c.stores.map((s) => `<li><b>${esc(plek(s))}</b>, bucket <b>${esc(s.bucket ?? s.dir ?? "")}</b></li>`).join("")}</ul>
<p>Heb je de toegangssleutel van je opslag niet meer? Log in bij die aanbieder en maak een nieuwe. Zorg dus dat je daar zonder je oude telefoon kunt inloggen. Heb je een pakket bij een Eigen Cloud Dienst, dan zijn je e-mailadres en de sleutel op dit blad genoeg.</p>
<button onclick="print()">Afdrukken</button></body></html>`;
}
