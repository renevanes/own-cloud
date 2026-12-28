export const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
export const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
