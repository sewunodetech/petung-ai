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
