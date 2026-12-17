import type { IconName } from "@/components/Icon";
import type { MenuItem } from "./api/types";

/** Seed menu: contoh warung makan, Yogyakarta (harga per porsi, 2026). */
export const SEED_MENU: MenuItem[] = [
  { id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi putih", "nasi", "sego"] },
  { id: "rendang", name: "Rendang", price: 18000, category: "lauk", aliases: ["rendang", "randang", "rendang sapi"] },
  { id: "ayam-pop", name: "Ayam Pop", price: 16000, category: "lauk", aliases: ["ayam pop", "ayampop", "ayam pok"] },
  { id: "ayam-gulai", name: "Ayam Gulai", price: 16000, category: "lauk", aliases: ["ayam gulai", "gulai ayam"] },
  { id: "ayam-bakar", name: "Ayam Bakar", price: 17000, category: "lauk", aliases: ["ayam bakar", "ayam panggang"] },
  { id: "dendeng", name: "Dendeng Balado", price: 18000, category: "lauk", aliases: ["dendeng balado", "dendeng"] },
  { id: "tunjang", name: "Gulai Tunjang", price: 17000, category: "lauk", aliases: ["gulai tunjang", "tunjang", "kikil"] },
  { id: "gulai-ikan", name: "Gulai Ikan Tongkol", price: 14000, category: "lauk", aliases: ["gulai ikan", "ikan tongkol", "tongkol", "ikan"] },
  { id: "telur-balado", name: "Telur Balado", price: 6000, category: "lauk", aliases: ["telur balado", "telor balado", "telur", "telor"] },
  { id: "telur-dadar", name: "Telur Dadar", price: 7000, category: "lauk", aliases: ["telur dadar", "telor dadar", "dadar"] },
  { id: "perkedel", name: "Perkedel", price: 4000, category: "tambahan", aliases: ["perkedel", "bergedel", "perkedel kentang"] },
  { id: "daun-singkong", name: "Daun Singkong", price: 4000, category: "sayur", aliases: ["daun singkong", "daun ubi", "sayur singkong"] },
  { id: "gulai-nangka", name: "Gulai Nangka", price: 4000, category: "sayur", aliases: ["gulai nangka", "nangka", "gori"] },
  { id: "kuah-gulai", name: "Kuah Gulai", price: 2000, category: "tambahan", aliases: ["kuah gulai", "kuah"] },
  { id: "kerupuk", name: "Kerupuk Kulit", price: 3000, category: "tambahan", aliases: ["kerupuk kulit", "kerupuk", "krupuk", "jangek"] },
  { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh manis", "es teh", "teh es"] },
  { id: "teh-hangat", name: "Teh Hangat", price: 3000, category: "minuman", aliases: ["teh hangat", "teh panas", "teh anget", "teh"] },
  { id: "es-jeruk", name: "Es Jeruk", price: 6000, category: "minuman", aliases: ["es jeruk", "jeruk"] },
  { id: "air-mineral", name: "Air Mineral", price: 4000, category: "minuman", aliases: ["air mineral", "aqua", "air putih"] },
];

export const CATEGORY_LABEL: Record<MenuItem["category"], string> = {
  nasi: "Nasi",
  lauk: "Lauk",
  sayur: "Sayur",
  tambahan: "Tambahan",
  minuman: "Minuman",
};

export const CATEGORY_ICON: Record<MenuItem["category"], IconName> = {
  nasi: "bowl",
  lauk: "drumstick",
  sayur: "leaf",
  tambahan: "egg",
  minuman: "cup",
};

export interface MenuPreset {
  id: string;
  label: string;
  description: string;
  items: MenuItem[];
}

export const MENU_PRESETS: MenuPreset[] = [
  {
    id: "padang",
    label: "Warung Padang",
    description: "Nasi, rendang, ayam pop, gulai, es teh",
    items: SEED_MENU,
  },
  {
    id: "warteg",
    label: "Warteg / Warung Makan",
    description: "Nasi, orek tempe, telur dadar, ayam goreng, sayur asem",
    items: [
      { id: "nasi", name: "Nasi Putih", price: 4000, category: "nasi", aliases: ["nasi putih", "nasi", "sego"] },
      { id: "ayam-goreng", name: "Ayam Goreng", price: 12000, category: "lauk", aliases: ["ayam goreng", "ayam"] },
      { id: "tongkol-balado", name: "Tongkol Balado", price: 8000, category: "lauk", aliases: ["tongkol balado", "tongkol", "ikan tongkol"] },
      { id: "telur-dadar", name: "Telur Dadar", price: 6000, category: "lauk", aliases: ["telur dadar", "telor dadar", "dadar"] },
      { id: "telur-bulat", name: "Telur Bulat", price: 6000, category: "lauk", aliases: ["telur bulat", "telor bulat", "telur balado"] },
      { id: "orek-tempe", name: "Orek Tempe", price: 4000, category: "tambahan", aliases: ["orek tempe", "orek", "tempe orek"] },
      { id: "tempe-goreng", name: "Tempe / Tahu Goreng", price: 2000, category: "tambahan", aliases: ["tempe goreng", "tahu goreng", "gorengan", "tempe", "tahu"] },
      { id: "sayur-asem", name: "Sayur Asem", price: 4000, category: "sayur", aliases: ["sayur asem", "asem"] },
      { id: "tumis-kangkung", name: "Tumis Kangkung", price: 4000, category: "sayur", aliases: ["tumis kangkung", "kangkung", "cah kangkung"] },
      { id: "kerupuk", name: "Kerupuk", price: 2000, category: "tambahan", aliases: ["kerupuk", "krupuk"] },
      { id: "es-teh", name: "Es Teh", price: 3000, category: "minuman", aliases: ["es teh manis", "es teh", "teh es"] },
      { id: "teh-hangat", name: "Teh Hangat", price: 3000, category: "minuman", aliases: ["teh hangat", "teh panas", "teh tawar", "teh"] },
      { id: "es-jeruk", name: "Es Jeruk", price: 5000, category: "minuman", aliases: ["es jeruk", "jeruk"] },
      { id: "air-mineral", name: "Air Mineral", price: 4000, category: "minuman", aliases: ["air mineral", "aqua", "air putih"] },
    ],
  },
  {
    id: "bakso",
    label: "Bakso & Mie Ayam",
    description: "Bakso urat, bakso biasa, mie ayam, pangsit, es jeruk",
    items: [
      { id: "bakso-biasa", name: "Bakso Biasa", price: 14000, category: "lauk", aliases: ["bakso biasa", "bakso", "baso"] },
      { id: "bakso-urat", name: "Bakso Urat", price: 18000, category: "lauk", aliases: ["bakso urat", "baso urat", "urat"] },
      { id: "bakso-telur", name: "Bakso Telur", price: 18000, category: "lauk", aliases: ["bakso telur", "bakso telor", "baso telor"] },
      { id: "mie-ayam", name: "Mie Ayam", price: 13000, category: "nasi", aliases: ["mie ayam", "mi ayam", "mie"] },
      { id: "mie-ayam-bakso", name: "Mie Ayam Bakso", price: 18000, category: "nasi", aliases: ["mie ayam bakso", "mi ayam bakso", "mie bakso"] },
      { id: "pangsit-goreng", name: "Pangsit Goreng", price: 3000, category: "tambahan", aliases: ["pangsit goreng", "pangsit"] },
      { id: "ceker", name: "Ceker", price: 5000, category: "tambahan", aliases: ["ceker", "ceker ayam"] },
      { id: "kerupuk", name: "Kerupuk", price: 2000, category: "tambahan", aliases: ["kerupuk", "krupuk"] },
      { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh manis", "es teh", "teh es"] },
      { id: "teh-hangat", name: "Teh Hangat", price: 3000, category: "minuman", aliases: ["teh hangat", "teh panas", "teh"] },
      { id: "es-jeruk", name: "Es Jeruk", price: 6000, category: "minuman", aliases: ["es jeruk", "jeruk"] },
      { id: "air-mineral", name: "Air Mineral", price: 4000, category: "minuman", aliases: ["air mineral", "aqua", "air putih"] },
    ],
  },
  {
    id: "warkop",
    label: "Warkop / Kedai Kopi",
    description: "Kopi hitam, kopi susu, indomie, roti bakar, gorengan",
    items: [
      { id: "kopi-hitam", name: "Kopi Hitam", price: 5000, category: "minuman", aliases: ["kopi hitam", "kopi ireng", "kopi panas", "kopi"] },
      { id: "kopi-susu", name: "Kopi Susu", price: 8000, category: "minuman", aliases: ["kopi susu", "es kopi susu", "kopsus"] },
      { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh", "es teh manis", "teh es"] },
      { id: "teh-tarik", name: "Teh Tarik", price: 7000, category: "minuman", aliases: ["teh tarik", "es teh tarik"] },
      { id: "nutrisari", name: "Es Jeruk / Nutrisari", price: 5000, category: "minuman", aliases: ["nutrisari", "es jeruk", "jeruk"] },
      { id: "indomie-goreng", name: "Indomie Goreng", price: 8000, category: "nasi", aliases: ["indomie goreng", "mie goreng", "mi goreng"] },
      { id: "indomie-rebus", name: "Indomie Rebus", price: 8000, category: "nasi", aliases: ["indomie rebus", "indomie kuah", "mie rebus", "mie kuah"] },
      { id: "indomie-telur", name: "Indomie Telur", price: 12000, category: "nasi", aliases: ["indomie telur", "indomie telor", "mie telor", "intel"] },
      { id: "roti-bakar", name: "Roti Bakar", price: 10000, category: "lauk", aliases: ["roti bakar", "robak"] },
      { id: "pisang-bakar", name: "Pisang Bakar", price: 10000, category: "lauk", aliases: ["pisang bakar", "pisang goreng"] },
      { id: "gorengan", name: "Gorengan", price: 2000, category: "tambahan", aliases: ["gorengan", "mendoan", "bakwan", "tahu isi"] },
      { id: "air-mineral", name: "Air Mineral", price: 4000, category: "minuman", aliases: ["air mineral", "aqua"] },
    ],
  },
  {
    id: "penyetan",
    label: "Pecel Lele / Penyetan",
    description: "Nasi, lele goreng, ayam penyet, tahu tempe, sambal, lalapan",
    items: [
      { id: "nasi", name: "Nasi Putih", price: 5000, category: "nasi", aliases: ["nasi putih", "nasi", "nasi uduk"] },
      { id: "lele-goreng", name: "Lele Goreng", price: 14000, category: "lauk", aliases: ["lele goreng", "pecel lele", "lele"] },
      { id: "ayam-goreng", name: "Ayam Goreng", price: 16000, category: "lauk", aliases: ["ayam goreng", "ayam penyet", "ayam"] },
      { id: "ayam-bakar", name: "Ayam Bakar", price: 17000, category: "lauk", aliases: ["ayam bakar"] },
      { id: "bebek-goreng", name: "Bebek Goreng", price: 24000, category: "lauk", aliases: ["bebek goreng", "bebek"] },
      { id: "ati-ampela", name: "Ati Ampela", price: 6000, category: "tambahan", aliases: ["ati ampela", "ati", "ampela"] },
      { id: "tahu-tempe", name: "Tahu / Tempe", price: 3000, category: "tambahan", aliases: ["tahu tempe", "tahu", "tempe"] },
      { id: "terong-goreng", name: "Terong Goreng", price: 4000, category: "sayur", aliases: ["terong goreng", "terong", "kol goreng"] },
      { id: "cah-kangkung", name: "Cah Kangkung", price: 8000, category: "sayur", aliases: ["cah kangkung", "kangkung"] },
      { id: "es-teh", name: "Es Teh", price: 4000, category: "minuman", aliases: ["es teh", "es teh manis", "teh es"] },
      { id: "es-jeruk", name: "Es Jeruk", price: 6000, category: "minuman", aliases: ["es jeruk", "jeruk"] },
      { id: "air-mineral", name: "Air Mineral", price: 4000, category: "minuman", aliases: ["air mineral", "aqua"] },
    ],
  },
];

/** Prefer complete names, then spend the remaining hint budget on spoken variants. */
export function buildWhisperPrompt(items: MenuItem[]): string {
  const active = items.filter(item => item.active !== false && item.name.trim());
  if (!active.length) return "";
  const terms = new Set<string>();
  let hint = "Menu warung: ";
  for (const value of [...active.map(item => item.name), "bungkus", "QRIS", "tunai", ...active.flatMap(item => item.aliases)]) {
    const word = value.trim().replace(/\s+/g, " ");
    if (!word || terms.has(word.toLowerCase())) continue;
    const next = hint + (terms.size ? ", " : "") + word;
    if (next.length >= 580) continue;
    terms.add(word.toLowerCase());
    hint = next;
  }
  return hint + ".";
}
