/**
 * Een AI van buiten. Die gebruikt alleen Compliance, en alleen als de eigenaar hem zelf koppelde, koos en vooraf zag wat erheen gaat (src/compliance/ai.ts).
 * De assistent zelf werkt altijd met een eigen model.
 *
 * Alle drie spreken ze dezelfde taal (POST /chat/completions). Bronnen, nagekeken op 28-12-2026: docs.mistral.ai/api/endpoint/chat en
 * scaleway.com/en/docs/generative-apis/api-cli/using-generative-apis.
 */
import { FEATURES } from "../cluster/updates.js";
import { veiligAdres } from "../veiligophalen.js";
import { type Dienst, fout, type Koppeling, registreerKoppeling } from "./basis.js";

const FUNCTIE = "koppel-ai-v1";
FEATURES.push(FUNCTIE);
/** Te vervangen in een test, waar een nagebootste dienst staat. */
export const AI = { mistral: "https://api.mistral.ai/v1", scaleway: "https://api.scaleway.ai/v1" };
/** Welk model als iemand er geen koos: een klein model dat goed Nederlands schrijft. Namen veranderen vaak, dus we kijken wat er nu is. */
const LIEVER = [/^mistral-small-latest$/, /^mistral-small/, /^gemma-\d.*it$/, /^qwen3.*/, /^gpt-oss-120b$/];
const FOUT = (status: number, naam: string) => status === 401 || status === 403 ? fout(`${naam} neemt deze sleutel niet aan`) : status === 429 ? fout(`${naam} heeft het nu te druk, of je tegoed is op`, 502) : fout(`${naam} gaf geen antwoord. Probeer het later opnieuw.`, 502);

async function modelVan(k: Koppeling, basis: string): Promise<string> {
  const r = await k.haal(`${basis}/models`, { tijd: 15_000 }); if (!r.ok) throw FOUT(r.status, k.dienst.naam);
  const ids = (r.json<{ data?: { id?: unknown }[] }>().data ?? []).map((m) => String(m.id ?? "")).filter(Boolean), wil = k.velden.model;
  if (wil) { if (ids.length && !ids.includes(wil)) throw fout(`${k.dienst.naam} kent het model ${wil} niet`); return wil; }
  const gevonden = LIEVER.map((l) => ids.find((id) => l.test(id))).find(Boolean) ?? ids[0]; if (!gevonden) throw fout(`${k.dienst.naam} heeft geen model voor je klaarstaan`);
  return gevonden;
}
function ai(d: Pick<Dienst, "id" | "naam" | "uitleg" | "site" | "stappen" | "velden" | "hosts" | "weetjes">, basis: (k: Koppeling) => string) {
  registreerKoppeling({ ...d, soort: "ai", alleenJij: true, functie: FUNCTIE, kop: (v): Record<string, string> => (v.sleutel ? { Authorization: `Bearer ${v.sleutel}` } : {}),
    test: async (k) => `${d.naam}, ${await modelVan(k, basis(k))}`,
    async schrijf(k, berichten, max) {
      const r = await k.haal(`${basis(k)}/chat/completions`, { json: { model: await modelVan(k, basis(k)), messages: berichten, max_tokens: max, temperature: 0.2 }, tijd: 60_000, max: 1024 * 1024 }); if (!r.ok) throw FOUT(r.status, d.naam);
      const c = r.json<{ choices?: { message?: { content?: unknown } }[] }>().choices?.[0]?.message?.content;
      // Meestal is het tekst; Mistral stuurt soms stukjes, waarvan alleen de tekst telt.
      const tekst = typeof c === "string" ? c : Array.isArray(c) ? c.map((x: { type?: string; text?: unknown }) => (x?.type === "text" ? String(x.text ?? "") : "")).join("") : "";
      if (!tekst.trim()) throw fout(`${d.naam} gaf een leeg antwoord`, 502);
      return tekst.trim();
    } });
}
const model = { id: "model", naam: "Model", voorbeeld: "mistral-small-latest", uitleg: "Laat je dit leeg, dan kiest je cloud een klein model dat goed Nederlands schrijft.", optioneel: true };
ai({ id: "ai-mistral", naam: "Mistral", uitleg: "Een Franse AI die meeschrijft bij Compliance.", site: "https://console.mistral.ai/api-keys",
  stappen: ["Maak een sleutel aan bij Mistral.", "Zet bij Privacy uit dat Mistral je gegevens gebruikt om te verbeteren.", "Plak de sleutel hier."], velden: [{ id: "sleutel", naam: "API-sleutel", geheim: true }, model], hosts: () => [new URL(AI.mistral).hostname],
  weetjes: [{ tekst: "Bij Mistral zet je zelf uit dat ze je gegevens gebruiken om hun modellen te verbeteren.", bron: "https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training" }] }, () => AI.mistral);
ai({ id: "ai-scaleway", naam: "Scaleway AI", uitleg: "AI-modellen in een datacenter in Europa, die meeschrijven bij Compliance.", site: "https://console.scaleway.com/iam/api-keys",
  stappen: ["Maak bij Scaleway een sleutel met alleen recht op Generative APIs.", "Plak het geheime deel van de sleutel hier."], velden: [{ id: "sleutel", naam: "Geheime sleutel", geheim: true }, model], hosts: () => [new URL(AI.scaleway).hostname],
  weetjes: [{ tekst: "Scaleway zegt dat het je vragen niet bewaart en er niets mee traint. Bij een fout blijft een vraag tot twee weken staan.", bron: "https://www.scaleway.com/en/docs/generative-apis/reference-content/data-privacy/" }] }, () => AI.scaleway);
const eigen = (k: Pick<Koppeling, "velden">) => veiligAdres(k.velden.adres).href.replace(/\/+$/, "");
ai({ id: "ai-eigen", naam: "Eigen AI-adres", uitleg: "Een andere AI-dienst of een eigen AI-server, die via internet te bereiken is en werkt zoals die van OpenAI.",
  velden: [{ id: "adres", naam: "Adres", voorbeeld: "https://ai.voorbeeld.nl/v1", adres: true }, { id: "sleutel", naam: "API-sleutel", geheim: true, optioneel: true }, { ...model, voorbeeld: "naam-van-het-model" }], hosts: (v) => { try { return [new URL(v.adres).hostname].map((h) => (h.includes(".") ? h : "ongeldig.invalid")); } catch { return ["ongeldig.invalid"]; } } }, eigen);
