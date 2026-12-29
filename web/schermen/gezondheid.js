/** Gezondheid: de balk bovenin en de lijst met controles. */
import { tekenGezondheid } from "../features/gezondheid.js";
import { $, $$, api, esc } from "./basis.js";
import { features } from "./onderdelen.js";

export let healthData = null;

export async function refreshHealthBanner(fresh = false) {
  try { healthData = await api("/api/health" + (fresh ? "?fresh=1" : "")); } catch { return; }
  const { summary } = healthData;
  // Sleep je net een afspraak, dan zou de regel bovenaan de agenda onder je vinger wegschuiven.
  if ($("#healthBanner").hidden === !!summary.fail && $("#calWeek.sleept")) return setTimeout(refreshHealthBanner, 1000);
  const b = $("#healthBanner");
  const n = summary.fail + summary.warn;
  for (const dot of $$(".health-dot")) { dot.hidden = !n; dot.classList.toggle("fail", summary.fail > 0); } // op het tandwiel, en in de balk als Instellingen daar staat
  if (summary.fail) {
    b.hidden = false;
    b.className = "health-banner fail";
    b.innerHTML = `<span>${summary.fail === 1 ? "Er is één probleem" : `Er zijn ${summary.fail} problemen`} met je cloud.</span><a href="#instellingen/gezondheid">Bekijken en oplossen</a>`;
  } else b.hidden = true;
  if (!$("#tab-instellingen").hidden) { renderHealth(); features.menu.bij(); }
}

// Instellingen en de lijsten daaronder: features/menu.js, met de indeling in shared/menu.js.
export const phoneFold = { open: null }; // welk blok open staat bij Telefoon

export function renderHealth() { if (healthData) tekenGezondheid(healthData, { lijst: $("#healthList"), kop: $("#healthSummary"), esc }); }
