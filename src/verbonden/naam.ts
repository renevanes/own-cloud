/** Een naam van buiten: één regel, zonder tekens die de tekst omdraaien of iets verbergen. */
export const nette = (s: unknown, max = 60, anders = "") => (typeof s === "string" ? s.normalize("NFC").replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "") || anders;
