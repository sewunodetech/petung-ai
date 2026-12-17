import type { MenuItem } from "./api/types";

// Observed mishearings only. Never infer a dish from "telur" or change quantities.
const candidates = [
  { pattern: /\btel\s+uda\b/gi, target: "telur dadar", heard: "tel uda" },
  { pattern: /\bester(?=\s+(?:\d+|satu|dua|tiga|empat|lima)\b)/gi, target: "es teh", heard: "ester" },
];

export function reviewMenuSpeech(raw: string, catalog: MenuItem[]) {
  const active = catalog.filter(item => item.active !== false);
  const changes: string[] = [];
  let text = raw;
  for (const { pattern, target, heard } of candidates) {
    const matches = active.filter(item => item.name.trim().toLowerCase() === target);
    if (matches.length !== 1) continue;
    const conflict = active.some(item => [item.name, ...item.aliases].some(value => {
      const term = value.trim().toLowerCase().replace(/\s+/g, " ");
      return term === heard || (item !== matches[0] && term === target);
    }));
    if (conflict) continue;
    text = text.replace(pattern, (original, offset: number) => {
      if (heard === "ester" && !/\b(?:\d+|satu|dua|tiga|empat|lima|tambah)\s+$/i.test(text.slice(0, offset))) return original;
      changes.push(`“${original}” → ${matches[0].name}`);
      return matches[0].name;
    });
  }
  return { text, notice: changes.length ? `Cek menu: ${changes.join(", ")}` : null };
}
