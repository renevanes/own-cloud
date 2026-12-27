import { getSetting, setSetting } from "../db.js";

/** Staan links aan in deze cloud? */
export const linksOn = () => getSetting("file_links") === "on";
export const setLinks = (on: boolean) => setSetting("file_links", on ? "on" : "off");
