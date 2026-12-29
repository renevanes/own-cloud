/** Het moment dat een ander scherm voor de tijdmachine klaarzette, bijvoorbeeld "Bekijken" bij een back-up. Eén keer te pakken. */
let moment = null;
export const zetMoment = (at) => { moment = at; };
export const pakMoment = () => { const m = moment; moment = null; return m; };
