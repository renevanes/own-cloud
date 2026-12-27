/** Hoe een adres voor medewerkers eruitziet. */
import type { Perm } from "../staff.js";
import type { StaffRow } from "../verslag.js";
import type { FastifyRequest, FastifyReply } from "fastify";

export type AdminHandler = <R extends { Params?: any; Body?: any; Querystring?: any }>(perm: Perm, fn: (s: StaffRow, req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>) =>
  (req: FastifyRequest<R>, reply: FastifyReply) => Promise<unknown>;
export const inhoud = (req: { body?: unknown }) => (req.body ?? {}) as Record<string, any>;
