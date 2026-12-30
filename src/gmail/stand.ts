import { getSetting } from "../db.js";

/** Gmail-koppeling: "naast" = proefperiode, mail komt nog bij Google binnen. */
export function gmailMode(): "uit" | "naast" | "vangnet" {
  const m = getSetting("gmail_mode");
  return m === "naast" || m === "vangnet" ? m : "uit";
}
