import assert from "node:assert/strict";
import { test } from "node:test";
import { redactPii } from "../src/lib/redact";
import { handleTranscribe } from "../src/lib/server/transcribe";

test("redactPii masks Indonesian phone numbers, emails, NPWP, NIK, cards, accounts, and OTP/PIN", () => {
  assert.equal(
    redactPii("kirim struk ke 0812-3456-7890 atau +62 813 9876 5432"),
    "kirim struk ke [TELEPON] atau [TELEPON]",
  );
  assert.equal(
    redactPii("hubungi kantor (021) 555-1234 atau 0274-512345"),
    "hubungi kantor [TELEPON] atau [TELEPON]",
  );
  assert.equal(
    redactPii("email saya budi.santoso@example.co.id ya"),
    "email saya [EMAIL] ya",
  );
  assert.equal(
    redactPii("NPWP 01.336.238.9-054.000"),
    "NPWP [NPWP]",
  );
  assert.equal(
    redactPii("transfer ke rekening BCA 1234 5678 90 atau 9876543210"),
    "transfer ke rekening BCA [NOMOR] atau [NOMOR]",
  );
  assert.equal(
    redactPii("rekeningnya 123-456-7890 dan kartu 4532-1234-5678-9012"),
    "rekeningnya [NOMOR] dan kartu [NOMOR]",
  );
  assert.equal(
    redactPii("NIK 3201123456780001 dan kode OTP 482910 atau pin 123456"),
    "NIK [NOMOR] dan kode OTP [KODE] atau pin [KODE]",
  );
});

test("redactPii preserves warung orders, quantities, rupiah prices, dates, and product specs", () => {
  const samples = [
    "nasi putih 2, rendang 1, es teh 3, total 45.000 bayar 50000 tunai",
    "transfer BCA 50000 buat nasi ayam 2",
    "bayar OVO 25000 sama QRIS 15000",
    "beli 15000 20000 di pasar tanggal 2026-12-06",
    "Beras Rojolele 5kg, Minyak 2L, Air 600ml, Token PLN 100.000",
    "meja 1 nasi 2, meja 2 ayam bakar 10, total 1.500.000",
  ];
  for (const text of samples) {
    assert.equal(redactPii(text), text);
  }
});

test("handleTranscribe redacts PII from Groq Whisper transcripts before returning to browser", async () => {
  const form = new FormData();
  form.append("audio", new Blob(["fake-audio"], { type: "audio/webm" }), "clip.webm");
  const req = new Request("http://localhost/api/v1/transcribe", { method: "POST", body: form });
  const fakeFetcher: typeof fetch = async () =>
    Response.json({
      text: "Nasi putih 2 rendang 1, nomor WA saya 0812-3456-7890 email budi@warung.id",
      segments: [
        {
          text: "Nasi putih 2 rendang 1, nomor WA saya 0812-3456-7890 email budi@warung.id",
          no_speech_prob: 0.05,
          avg_logprob: -0.2,
          compression_ratio: 1.1,
        },
      ],
    });

  const res = await handleTranscribe(req, { TRANSCRIBE_PROVIDER: "groq", GROQ_API_KEY: "gsk_test" }, fakeFetcher);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.provider, "groq");
  assert.equal(body.text, "Nasi putih 2 rendang 1, nomor WA saya [TELEPON] email [EMAIL]");
});
