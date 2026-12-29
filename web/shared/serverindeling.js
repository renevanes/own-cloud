/**
 * Wat een server voor je doet hangt af van welke andere servers er zijn. De regel hoort bij `neemtOver` in src/cluster/stemmers.ts
 * (test/stemmers.test.ts houdt ze gelijk). `data`: servers met je gegevens, `beslist`: scheidsrechters.
 */
export const neemtOver = (data, beslist) => data > 1 && data + beslist > 2;

/** Eén zin per server in de lijst. `leidt`: deze doet nu het werk. */
export function rolZin(soort, leidt, data, beslist) {
  if (soort === "witness") return data > 1 ? "Scheidsrechter · beslist mee bij storingen" : "Scheidsrechter · doet pas iets als er een reserve is";
  if (leidt) return "Hoofdcloud";
  return neemtOver(data, beslist) ? "Reserve · houdt alles bij en neemt het over bij een storing" : "Reserve · houdt alles bij, neemt het zonder scheidsrechter niet vanzelf over";
}

/** Wat er gebeurt als een server met deze rol (hoofd, reserve of getuige) uitvalt. */
export function alsWeg(soort, data, beslist) {
  if (soort === "hoofd") return neemtOver(data, beslist) ? "Dan neemt een reserve het na een korte pauze over."
    : data > 1 ? "Dan ligt je cloud stil tot hij terug is. De reserve heeft alles, maar neemt het zonder scheidsrechter niet vanzelf over."
    : "Dan ligt je cloud stil tot hij terug is, of tot er een nieuwe server is gemaakt uit je back-up.";
  if (soort === "getuige" && data < 2) return "Je cloud werkt gewoon door. Zonder reserve heeft hij niets te beslissen.";
  // Is er nog genoeg over om een tweede storing op te vangen? Dan moet meer dan de helft van alle servers er daarna nog zijn.
  if (data + beslist - 2 > (data + beslist) / 2 && (soort === "getuige" || data > 2)) return "Je cloud werkt gewoon door. Ook daarna kan een andere server het nog overnemen.";
  return soort === "getuige" ? "Je cloud werkt gewoon door. Tot hij terug is, neemt de reserve het niet vanzelf over." : "Je cloud werkt gewoon door. Tot hij terug is, kan niemand het van de hoofdserver overnemen.";
}

/** Wat er gebeurt als je deze server zelf opnieuw start. Is het de hoofdserver, dan neemt een reserve het eerst over; daar is geen scheidsrechter voor nodig. */
export function bijHerstart(soort, data, beslist) {
  if (soort !== "hoofd") return alsWeg(soort, data, beslist);
  return data > 1 ? "Eerst neemt je reserve het over. Je cloud is dan een paar tellen niet te gebruiken." : "Je cloud is een paar minuten niet te gebruiken, tot de server weer aan staat. Mail die dan binnenkomt, komt daarna alsnog.";
}
