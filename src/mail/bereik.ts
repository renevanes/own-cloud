import { getSetting } from "../db.js";

/**
 * Lukt verbinden met een mailserver niet, dan kan het aan de proefperiode van de aanbieder liggen: die laat dan alleen
 * webverkeer naar buiten en houdt poort 993 dicht. De leider bewaart die stand in host_firewall (zie cluster/firewall.ts).
 */
export function proefHoudtMailTegen(code: string | undefined): boolean {
  if (!["CONNECT_TIMEOUT", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"].includes(code ?? "")) return false;
  try { return Object.values(JSON.parse(getSetting("host_firewall") || "{}") as Record<string, { state?: string }>).some((f) => f?.state === "proef"); } catch { return false; }
}

export const PROEF_UITLEG = "Je serveraanbieder laat tijdens de proefperiode geen mail ophalen. Stort daar het minimale bedrag om de proefperiode te beëindigen; daarna probeert je cloud het vanzelf opnieuw.";
