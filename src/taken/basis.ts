/** Een taak zoals die in de lijst staat, en een fout in gewone taal. */

export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export interface TaskRow {
  id: number; user_id: number; list_id: number | null; title: string; note: string; due: string | null;
  remind_at: number | null; reminded_at: number | null; repeat: Repeat; repeat_day: number | null; tz: string;
  done_at: number | null; created: number; updated: number; deleted_at: number | null;
}

export const REPEATS = ["", "dag", "werkdag", "week", "maand", "jaar"] as const;
export type Repeat = (typeof REPEATS)[number];
