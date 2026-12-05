/**
 * Non-food conversational words (greetings, apologies, fillers, politeness,
 * payment/ordering chatter) that commonly appear around warung orders.
 * Used to keep `unmatched` focused strictly on food/drink items not on the menu.
 */
export const NON_FOOD_CHATTER = new Set([
  // Greetings & politeness (ID / EN / JV / SU)
  "permisi", "misi", "punten", "kulonuwun", "nuwun", "matur", "maturnuwun", "suwun", "monggo", "sumonggo",
  "ngapunten", "nyuwun", "pangapunten", "sepurane", "nggeh", "nggih", "enggih", "injih",
  "sorry", "sori", "maaf", "maap", "sory", "excuse", "me", "please", "pls",
  "halo", "hallo", "hello", "hai", "hei", "hey", "assalamualaikum", "waalaikumsalam",
  "makasih", "makasi", "terimakasih", "terima", "kasih", "trims", "thanks", "thank", "you", "sama",
  "pagi", "siang", "sore", "malam", "malem", "selamat", "enjing", "sonten", "dalu",
  // Honorifics & pronouns
  "mas", "mbak", "mba", "bu", "ibu", "pak", "bapak", "bang", "abang", "kak", "kakak", "om", "tante", "dek", "dik", "bro", "bos", "neng", "kang",
  "pakdhe", "pakde", "budhe", "bude", "paklik", "bulik", "bulek", "lik", "lek", "mbah", "mbakyu", "yu", "cak", "ning", "rek", "nduk", "le", "thole",
  "saya", "aku", "gue", "gw", "lu", "lo", "kamu", "anda", "kita", "kami", "dia", "mereka", "kula", "kulo", "sampeyan", "panjenengan",
  // Fillers, confirmations, timing, hesitation
  "ya", "yaa", "yah", "iya", "iyak", "yep", "yap", "yes", "oke", "ok", "okey", "okay", "sip", "siap", "baik", "betul", "benar", "bener",
  "eh", "eeh", "eee", "ah", "aah", "oh", "ooh", "uh", "hmm", "hm", "mm", "mmm", "anu", "itu", "ini", "nih", "tuh", "deh", "dong", "kok", "kan", "loh", "lho", "sih", "aja", "saja", "doang",
  "wae", "ae", "mawon", "kemawon", "to", "tho", "ngono", "ngoten", "ngene", "ngaten", "kene", "mriki", "kono",
  "gitu", "begitu", "gini", "begini", "maksud", "maksudnya", "salah", "kliru", "keliru", "ralat", "koreksi", "canda", "bercanda", "tapi", "cuma", "cuman", "malah", "soalnya",
  "bentar", "sebentar", "tunggu", "sek", "sik", "dulu", "dhisik", "disik", "rumiyin", "riyin", "tadi", "mau", "ntar", "entar", "nanti", "lagi", "terus", "trus", "lalu", "habis", "udah", "sudah", "sampun", "mpun", "pun", "belum", "blom", "durung", "dereng",
  "gak", "ga", "nggak", "ngga", "enggak", "tidak", "tak", "ora", "ra", "ndak", "mboten", "boten", "bukan", "dudu", "sanes", "jangan", "batal", "cancel", "ganti", "gantos", "jadi", "jadinya", "sido", "sios",
  // Ordering / dining / payment chatter
  "dan", "atau", "karo", "kalih", "pakai", "pake", "tanpa", "tambah", "nambah", "kurang", "lebih", "sak",
  "tolong", "minta", "pesan", "pesen", "beli", "tuku", "tumbas", "mundhut", "order", "pengen", "ingin", "ambil", "jupuk", "njupuk", "bungkus", "dibungkus", "bawa", "pulang", "kondur", "makan", "mangan", "maem", "dhahar", "dahar", "minum", "ngombe", "sini", "disini", "tempat",
  "catat", "jual", "laku", "ada", "wonten", "ono", "yang", "sing", "ingkang", "untuk", "buat", "di", "ke", "dari", "nya", "x", "kali",
  "porsi", "piring", "gelas", "biji", "buah", "potong", "botol", "mangkok", "mangkuk", "cup", "kotak", "box", "dus",
  "berapa", "brp", "piro", "pira", "pinten", "total", "totalnya", "semua", "semuanya", "kabeh", "sedoyo", "sedaya",
  "harga", "harganya", "regone", "regine",
  "bayar", "uang", "uangnya", "duit", "duite", "kembalian", "kembaliannya", "susuk", "susuke", "susuknya", "jujul", "jujule", "pas", "tunai", "cash", "kes", "guys", "gais", "qris", "kris", "transfer", "lunas", "bon", "nota", "struk",
  "karyawan", "konsumsi", "staf", "staff", "pegawai", "anak",
  "silakan", "silahkan", "mari", "permisii", "dadah", "bye", "sampai", "jumpa",
  // Casual food commentary & emphasis (not food items)
  "enak", "banget", "bgt", "sumpah", "juga", "padang", "warteg", "warung", "mantap", "mantul", "sedap", "lezat",
  "bagus", "keren", "parah", "beneran", "serius", "emang", "memang", "kayak", "kayaknya", "padahal", "paling",
  "sangat", "sekali", "lumayan", "wah", "duh", "aduh", "woy", "nih", "tuh",
]);

const LAUGHTER_RE = /^(?:ha|he|hi|ho|wk|kw|hu){2,}[a-z]*$/;

export function isChatterToken(token: string): boolean {
  const t = token.toLowerCase();
  if (!t) return true;
  if (NON_FOOD_CHATTER.has(t) || /^\d+$/.test(t) || LAUGHTER_RE.test(t)) return true;
  // Stretched fillers like "eeeh", "maaaaf", "permisiii"
  const squeezed = t.replace(/(.)\1+/g, "$1");
  return squeezed !== t && (NON_FOOD_CHATTER.has(squeezed) || squeezed === "eh" || squeezed === "ah");
}

const CORRECTION_NUANCE_RE = /\b(bukan|dudu|sanes|maksudnya|maksud\s+(?:saya|aku|gue|gw|kula|kulo)|ralat|koreksi|salah|kliru|keliru|ganti|gantos|batal|cancel|(?:gak|ga|nggak|ngga|enggak|tidak|ora|ra|mboten|boten)\s+(?:jadi|sido|sios)|ee+h|haha|wkwk|hehe|canda|bercanda)\b/i;

/** Detects self-corrections, cancellations, or joking banter that benefit from LLM understanding. */
export function hasCorrectionOrNuance(text: string): boolean {
  return CORRECTION_NUANCE_RE.test(text);
}

const NUMBER_OR_PAYMENT_CUE = /\b(\d+|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|setengah|separo|separuh|siji|setunggal|loro|kalih|kaleh|telu|tigo|papat|sekawan|limo|gangsal|enem|pitu|wolu|songo|sanga|sedasa|sedoso|sewelas|rolas|telulas|patbelas|limolas|nembelas|pitulas|wolulas|songolas|selikur|rolikur|telulikur|patlikur|selawe|slawe|nemlikur|pitulikur|wolulikur|songolikur|seket|sewidak|suwidak|qris|kris|tunai|cash|kes|transfer|susuk|susuke|jujul|(?:bayar|pakai|pake)\s+(?:guys|gais))\b/i;

/**
 * Fast 0ms pre-filter for ambient listening: returns true ONLY when the entire
 * transcript is pure conversational chatter with no numbers, payment cues, or
 * unknown/menu words — safe to skip without spending an LLM call.
 */
export function isPureChatter(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (NUMBER_OR_PAYMENT_CUE.test(trimmed)) return false;
  const tokens = normalizeTokens(trimmed);
  if (!tokens.length) return true;
  return tokens.every((t) => isChatterToken(t));
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Removes pure non-food conversational chatter from `unmatched` so greetings,
 * apologies, or fillers ("permisi", "sorry", "makasih", "hahahaha") never force
 * manual review. Real food/drink items not in the menu (e.g. "coklat", "soto babat")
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
    while (start < end && isChatterToken(tokens[start])) start++;
    while (end > start && isChatterToken(tokens[end - 1])) end--;
    if (start >= end) continue;
    const meaningful = tokens.slice(start, end);
    if (meaningful.every((t) => isChatterToken(t))) continue;
    const cleaned = start === 0 && end === tokens.length ? trimmed : meaningful.join(" ");
    const key = meaningful.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(cleaned.slice(0, 1000));
  }
  return kept.slice(0, 100);
}
