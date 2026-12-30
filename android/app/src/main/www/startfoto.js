// De foto boven het beginscherm, in de kleur van je thema: dezelfde als op het slot en bij het openen (Voorkant.java).
import { GROEN } from "/shared/stijl.js";
import { deelVan, tinten, voorkant } from "/shared/voorkant.js";

const vak = document.querySelector("#startFoto"), img = vak.querySelector("img"), merk = getComputedStyle(document.documentElement).getPropertyValue("--merk").trim();
tinten(/^#[0-9a-f]{6}$/i.test(merk) ? merk : GROEN).forEach((kleur, i) => vak.style.setProperty(["--vk-licht", "--vk-diep"][i], kleur));
img.onload = () => vak.classList.add("klaar");
if (vak.dataset.hoe !== "geen") img.src = `/beelden/achterfotos/${vak.dataset.foto ?? voorkant().fotos[deelVan(new Date().getHours())]}-tel.webp`;
