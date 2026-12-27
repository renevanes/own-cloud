/** Waar een foto staat: "thumb", "beeld", "original" of "download". Die van iemand in een andere cloud ("cloud:…") gaan langs src/verbonden/albums.ts. */
export const fotoAdres = (id, wat, versie) => `/api/${String(id).startsWith("cloud:") ? "verbonden/fotos" : "photos"}/${id}/${wat}${versie ? `?v=${versie}` : ""}`;
