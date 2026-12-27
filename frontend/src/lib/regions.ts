/*
 * Indonesian provinces and common warung cities, shared by onboarding, Pengaturan,
 * server validation and the admin region view. Cities are suggestions only:
 * any city name (max 80 chars) is accepted.
 */
export const PROVINCES = [
  "Aceh", "Sumatera Utara", "Sumatera Barat", "Riau", "Kepulauan Riau", "Jambi", "Sumatera Selatan", "Kepulauan Bangka Belitung", "Bengkulu", "Lampung",
  "DKI Jakarta", "Jawa Barat", "Banten", "Jawa Tengah", "DI Yogyakarta", "Jawa Timur", "Bali", "Nusa Tenggara Barat", "Nusa Tenggara Timur",
  "Kalimantan Barat", "Kalimantan Tengah", "Kalimantan Selatan", "Kalimantan Timur", "Kalimantan Utara",
  "Sulawesi Utara", "Gorontalo", "Sulawesi Tengah", "Sulawesi Barat", "Sulawesi Selatan", "Sulawesi Tenggara",
  "Maluku", "Maluku Utara", "Papua", "Papua Barat", "Papua Barat Daya", "Papua Tengah", "Papua Pegunungan", "Papua Selatan",
] as const;

/** city -> [province, lat, lng] (approximate city centre). */
export const CITIES: Record<string, [string, number, number]> = {
  "Jakarta Selatan": ["DKI Jakarta", -6.2615, 106.8106], "Jakarta Timur": ["DKI Jakarta", -6.225, 106.9004], "Jakarta Barat": ["DKI Jakarta", -6.1683, 106.7588],
  "Jakarta Pusat": ["DKI Jakarta", -6.1865, 106.8341], "Jakarta Utara": ["DKI Jakarta", -6.1384, 106.8636],
  Bekasi: ["Jawa Barat", -6.2383, 106.9756], Depok: ["Jawa Barat", -6.4025, 106.7942], Bogor: ["Jawa Barat", -6.595, 106.8166], Bandung: ["Jawa Barat", -6.9175, 107.6191],
  Cirebon: ["Jawa Barat", -6.732, 108.5523], Tangerang: ["Banten", -6.1783, 106.6319], "Tangerang Selatan": ["Banten", -6.2886, 106.7179], Serang: ["Banten", -6.1201, 106.1503],
  Semarang: ["Jawa Tengah", -6.9932, 110.4203], Surakarta: ["Jawa Tengah", -7.5755, 110.8243], Purwokerto: ["Jawa Tengah", -7.4246, 109.2343], Tegal: ["Jawa Tengah", -6.8694, 109.1402],
  Yogyakarta: ["DI Yogyakarta", -7.7956, 110.3695], Sleman: ["DI Yogyakarta", -7.7161, 110.3554],
  Surabaya: ["Jawa Timur", -7.2575, 112.7521], Malang: ["Jawa Timur", -7.9666, 112.6326], Sidoarjo: ["Jawa Timur", -7.4478, 112.7183], Kediri: ["Jawa Timur", -7.848, 112.0178],
  Denpasar: ["Bali", -8.6705, 115.2126], Mataram: ["Nusa Tenggara Barat", -8.5833, 116.1167], Kupang: ["Nusa Tenggara Timur", -10.1772, 123.607],
  Medan: ["Sumatera Utara", 3.5952, 98.6722], Padang: ["Sumatera Barat", -0.9471, 100.4172], Pekanbaru: ["Riau", 0.5071, 101.4478], Batam: ["Kepulauan Riau", 1.0456, 104.0305],
  Palembang: ["Sumatera Selatan", -2.9761, 104.7754], "Bandar Lampung": ["Lampung", -5.3971, 105.2668], "Banda Aceh": ["Aceh", 5.5483, 95.3238], Jambi: ["Jambi", -1.6101, 103.6131],
  Pontianak: ["Kalimantan Barat", -0.0263, 109.3425], Banjarmasin: ["Kalimantan Selatan", -3.3186, 114.5944], Balikpapan: ["Kalimantan Timur", -1.2379, 116.8529], Samarinda: ["Kalimantan Timur", -0.5022, 117.1536],
  Makassar: ["Sulawesi Selatan", -5.1477, 119.4327], Manado: ["Sulawesi Utara", 1.4748, 124.8421], Palu: ["Sulawesi Tengah", -0.8917, 119.8707], Kendari: ["Sulawesi Tenggara", -3.9985, 122.513],
  Ambon: ["Maluku", -3.6954, 128.1814], Jayapura: ["Papua", -2.5337, 140.7181],
};

export const isProvince = (v: unknown): v is string => typeof v === "string" && (PROVINCES as readonly string[]).includes(v);

/** Map pin inside Indonesia's bounding box (with margin). */
export const validPin = (lat: unknown, lng: unknown) =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && lat >= -11.5 && lat <= 6.5 && lng >= 94 && lng <= 141.5;

export const PIN_DIGITS = 4; // ~11 m: enough for a warung, coarse enough not to pinpoint a home

export const roundPin = (v: number) => Math.round(v * 10 ** PIN_DIGITS) / 10 ** PIN_DIGITS;
