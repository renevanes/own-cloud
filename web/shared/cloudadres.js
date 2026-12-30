/**
 * Het adres van je cloud, zoals een ander apparaat of programma het nodig heeft. Bijna altijd wat er in de adresbalk staat. Alleen bij een kastje thuis niet:
 * daar gaat de app langs een eigen lijn (KastjeLijn.java), en dat adres werkt nergens anders dan in die app. Dan zegt de cloud zelf waar hij staat (src/mij.ts).
 */
let echt = null;
export const zetCloudAdres = (adres) => { echt = adres || null; };
export const cloudAdres = () => echt ?? location.origin;
/** Gaat dit langs de eigen lijn van de app? Die is versleuteld, ook al staat er http. */
export const langsEigenLijn = () => echt !== null && echt !== location.origin;
