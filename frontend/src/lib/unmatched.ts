/**
 * Non-food conversational words (greetings, apologies, fillers, politeness,
 * payment/ordering chatter) that commonly appear around warung orders.
 * Used to keep `unmatched` focused strictly on food/drink items not on the menu.
 */
export const NON_FOOD_CHATTER = new Set([
  // Greetings & politeness (ID / EN / JV / SU)
  "permisi", "misi", "punten", "kulonuwun", "nuwun", "maturnuwun", "suwun", "monggo",
  "sorry", "sori", "maaf", "maap", "sory", "excuse", "me", "please", "pls",
  "halo", "hallo", "hello", "hai", "hei", "hey", "assalamualaikum", "waalaikumsalam",
  "makasih", "makasi", "terimakasih", "terima", "kasih", "trims", "thanks", "thank", "you", "sama",
  "pagi", "siang", "sore", "malam", "malem", "selamat",
  // Honorifics & pronouns
  "mas", "mbak", "mba", "bu", "ibu", "pak", "bapak", "bang", "abang", "kak", "kakak", "om", "tante", "dek", "dik", "bro", "bos", "neng", "kang",
  "saya", "aku", "gue", "gw", "lu", "lo", "kamu", "anda", "kita", "kami", "dia", "mereka",
  // Fillers, confirmations, timing, hesitation
  "ya", "yaa", "yah", "iya", "iyak", "yep", "yap", "yes", "oke", "ok", "okey", "okay", "sip", "siap", "baik", "betul", "benar", "bener",
  "eh", "ah", "oh", "uh", "hmm", "hm", "mm", "mmm", "anu", "itu", "ini", "nih", "tuh", "deh", "dong", "kok", "kan", "loh", "lho", "sih", "aja", "saja", "doang", "nggih", "enggih", "injih",
  "bentar", "sebentar", "tunggu", "sek", "sik", "dulu", "tadi", "ntar", "entar", "nanti", "lagi", "terus", "trus", "lalu", "habis", "udah", "sudah", "belum", "blom",
  "gak", "ga", "nggak", "ngga", "enggak", "tidak", "tak", "bukan", "jangan", "batal", "cancel", "ganti", "jadi", "jadinya",
  // Ordering / dining / payment chatter
  "dan", "atau", "sama", "pakai", "pake", "tanpa", "tambah", "nambah", "kurang", "lebih",
  "tolong", "minta", "pesan", "pesen", "beli", "order", "mau", "pengen", "ingin", "ambil", "bungkus", "dibungkus", "bawa", "pulang", "makan", "sini", "disini", "tempat",
  "catat", "jual", "laku", "ada", "yang", "untuk", "buat", "di", "ke", "dari", "nya", "x", "kali",
  "porsi", "piring", "gelas", "biji", "buah", "potong", "botol", "mangkok", "mangkuk", "cup", "kotak", "box", "dus",
  "berapa", "brp", "total", "totalnya", "semua", "semuanya", "harga", "harganya",
  "bayar", "uang", "uangnya", "duit", "kembalian", "kembaliannya", "pas", "tunai", "cash", "qris", "kris", "transfer", "lunas", "bon", "nota", "struk",
  "karyawan", "konsumsi", "staf", "staff", "pegawai", "anak",
  "silakan", "silahkan", "mari", "permisii", "dadah", "bye", "sampai", "jumpa",
]);

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Removes pure non-food conversational chatter from `unmatched` so greetings,
 * apologies, or fillers ("permisi", "sorry", "makasih") never force manual
 * review. Real food/drink items not in the menu (e.g. "coklat", "soto babat")
 * are preserved.
 */
export function filterUnmatchedFoodItems(entries: string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of entries) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const tokens = normalizeTokens(trimmed);
    if (!tokens.length) continue;
    // Strip leading/trailing pure chatter tokens (e.g. "permisi coklat ya" -> "coklat")
    let start = 0;
    let end = tokens.length;
    while (start < end && (NON_FOOD_CHATTER.has(tokens[start]) || /^\d+$/.test(tokens[start]))) start++;
    while (end > start && (NON_FOOD_CHATTER.has(tokens[end - 1]) || /^\d+$/.test(tokens[end - 1]))) end--;
    if (start >= end) continue;
    const meaningful = tokens.slice(start, end);
    if (meaningful.every((t) => NON_FOOD_CHATTER.has(t) || /^\d+$/.test(t))) continue;
    const cleaned = start === 0 && end === tokens.length ? trimmed : meaningful.join(" ");
    const key = meaningful.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(cleaned.slice(0, 1000));
  }
  return kept.slice(0, 100);
}
