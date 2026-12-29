/** Zo heten de tijdelijke servers van je cloud bij een aanbieder. Elk soort oefening heeft een eigen naam: anders ruimt de een de servers van de ander op. */
export const oefengroep = (cluster: string) => `oefening-${cluster}`;
/** De proefcloud die van aanbieder wisselt (overstap.ts). */
export const overstapgroep = (cluster: string) => `overstap-${cluster}`;
/** Is dit een tijdelijke server van deze cloud? */
export const isOefening = (naam: string | undefined, cluster: string) => naam === oefengroep(cluster) || naam === overstapgroep(cluster);
