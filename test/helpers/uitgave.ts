/**
 * Draait dit bij een uitgave, dus niet bij een voorstel of op je eigen computer? Twee voorstellen die elk goed waren, missen er samen soms een icoon of een
 * vertaling van een icoontekst. Daar houden we geen nieuwe versie voor tegen: het eerstvolgende voorstel zegt het.
 */
export const UITGAVE = !["pull_request", undefined].includes(process.env.GITHUB_EVENT_NAME);
