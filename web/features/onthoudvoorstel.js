// taal: niet vertalen (iets over jezelf herkennen gaat per taal anders)
const VOLK = "vrouw|man|partner|vriend|vriendin|zoon|zoontje|dochter|dochtertje|kind|moeder|vader|broer|zus|opa|oma|baas|hond|kat|poes|paard|huisarts|tandarts|auto|naam";
const NL = [
  /^(?:ik|we|wij) (?:eet|eten|drink|drinken|lust|lusten) (?:geen|nooit|alleen|liever|graag|niet)\b.+/i,
  /^(?:ik|we|wij) (?:ben|zijn) (?:allergisch|vegetari[eë]r|vegetarisch|veganist|veganistisch|getrouwd|gescheiden|gepensioneerd|met pensioen|geboren|\d+ jaar|slechthorend|slechtziend|kleurenblind|linkshandig|diabeet|zwanger)\b.*/i,
  /^(?:ik|we|wij) (?:woon|wonen|werk|werken|studeer|studeren) (?:in|bij|op|aan|als|nabij|vlak bij)\b.+/i,
  /^(?:ik|we|wij) (?:heb|hebben) (?:een|twee|drie|vier|vijf|\d+) (?:\p{L}+ )?(?:hond|honden|kat|katten|paard|paarden|kind|kinderen|kleinkinderen|zoon|zoons|zonen|dochter|dochters|notenallergie|pinda-allergie)\b.*/iu,
  new RegExp(`^mijn (?:\\p{L}+ )?(?:${VOLK}) (?:heet|is jarig op|werkt bij|eet geen|is allergisch voor) .+`, "iu"), /^(?:ik heet|mijn naam is) .+/i, /^ik (?:hou|houd) (?:niet )?van .+/i, /^(?:ik|we|wij) (?:rijd|rijden) (?:in )?een .+/i,
];
const EN = [
  /^(?:i|we) (?:never |don'?t |do not |only )(?:eat|drink|like)\b.+/i, /^(?:i'?m|i am|we'?re|we are) (?:allergic to|a vegetarian|vegetarian|vegan|a vegan|married|divorced|retired|\d+ years old|colou?r ?blind|left-handed|pregnant)\b.*/i,
  /^(?:i|we) (?:live|work|study) (?:in|at|for|as|near|on)\b.+/i, /^(?:i|we) have (?:an?|two|three|four|five|\d+) (?:\p{L}+ )?(?:dogs?|cats?|horses?|child|children|kids?|sons?|daughters?|grandchildren|nut allergy)\b.*/iu,
  /^my (?:\p{L}+ )?(?:wife|husband|partner|boyfriend|girlfriend|son|daughter|child|mother|father|brother|sister|boss|dog|cat|horse|doctor|dentist|car) (?:is called|is named|works (?:at|for)|is allergic to|doesn'?t eat) .+/iu, /^my name is .+/i, /^(?:i|we) (?:love|hate|drive an?) .+/i,
];
/** Iets van dit moment is niets om te onthouden, en wachtwoorden en zulke nummers horen in de Kluis. */
const TIJDELIJK = /\b(vandaag|morgen|overmorgen|gisteren|vanavond|vanmiddag|vanochtend|nu|straks|zo meteen|deze (?:week|maand)|volgende (?:week|maand)|misschien|today|tomorrow|yesterday|tonight|now|this (?:week|month|morning|evening)|next (?:week|month)|maybe)\b/i;
const GEHEIM = /\b(wachtwoord\w*|pincode|pin|bsn|burgerservicenummer|password|passcode|iban)\b|\d{6,}/i;

/**
 * Vertel je in een vraag iets blijvends over jezelf ("ik eet geen vlees, wat kan ik koken?"), dan stelt de assistent voor om dat te
 * onthouden. Dat herkennen we zelf, zonder het taalmodel: het kost niets en is voorspelbaar. Er wordt pas iets bewaard na een ja.
 * `kent` is wat hij al weet. Geeft de zin, of null.
 */
export function onthoudvoorstel(vraag, kent = [], taal = globalThis.document?.documentElement.lang === "en" ? "en" : "nl") {
  const plat = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(), weet = plat(kent.join(" . "));
  for (const zin of vraag.split(/[.!?;\n]+|,(?!\d)| (?=(?:en|dus|want|maar|so|but) (?:wat|hoe|welke?|kun|kan|wil|waar|what|how|which|can|could|where)\b)/i)) {
    const t = zin.replace(/\s+/g, " ").trim().replace(/^(?:en|dus|want|maar|omdat|so|and|but|because) /i, "");
    if (t.length < 8 || t.length > 120 || TIJDELIJK.test(t) || GEHEIM.test(t) || !(taal === "en" ? EN : NL).some((r) => r.test(t))) continue;
    if (!weet.includes(plat(t))) return t[0].toUpperCase() + t.slice(1);
  }
  return null;
}
