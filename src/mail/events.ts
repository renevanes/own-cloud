import { EventEmitter } from "node:events";

/** Interne seintjes, bijvoorbeeld voor mailprogramma's die wachten op nieuwe mail (IMAP IDLE). */
export const mailEvents = new EventEmitter();
mailEvents.setMaxListeners(1000);
