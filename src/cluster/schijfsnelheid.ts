/**
 * Een server met een langzamere schijf kiest je cloud nooit uit zichzelf, behalve bij het profiel Zuinig. Bij Groter maken en in de console staat hij er
 * wel bij, met de zin erbij dat hij langzamer is: dan kiest de eigenaar hem zelf.
 */
import type { SizeOption } from "./adapters/types.js";

/** Wat je cloud zelf mag kiezen. */
export const nietTraag = <T extends Pick<SizeOption, "traag">>(l: T[]) => l.filter((x) => !x.traag);
export const magTraag = (v: { profiel: string } | null | undefined) => v?.profiel === "zuinig";
