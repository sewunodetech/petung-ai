import assert from "node:assert/strict";
import { test } from "node:test";
import { SEED_MENU } from "../src/lib/menu";
import { parseOrderText } from "../src/lib/parse";
import { cleanTranscript } from "../src/lib/server/transcribe";
import { hasCorrectionOrNuance, isPureChatter } from "../src/lib/unmatched";

test("parseOrderText handles mixed prefix/postfix, clitics, fractions, compound numbers and typos", () => {
  const mixed = parseOrderText("Mbak nasi 2 sama satu es teh dan dua perkedel", SEED_MENU);
  assert.equal(mixed.kind, "sale");
  assert.deepEqual(mixed.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["es-teh", 1],
    ["perkedel", 2],
  ]);
  assert.deepEqual(mixed.unmatched, []);

  const clitics = parseOrderText("nasi setengah rendangnya dua es tehnya dua belas", SEED_MENU);
  assert.deepEqual(clitics.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 0.5],
    ["rendang", 2],
    ["es-teh", 12],
  ]);
  assert.deepEqual(clitics.unmatched, []);

  const typos = parseOrderText("seporsi nasi satu rendag dua perkedl", SEED_MENU);
  assert.deepEqual(typos.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 1],
    ["rendang", 1],
    ["perkedel", 2],
  ]);
  assert.deepEqual(typos.unmatched, []);

  const staff = parseOrderText("makan karyawan nasi satu setengah ayam bakar satu", SEED_MENU);
  assert.equal(staff.kind, "staff_meal");
  assert.deepEqual(staff.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 1.5],
    ["ayam-bakar", 1],
  ]);
});

test("cleanTranscript preserves short double-orders while still dropping Whisper loops", () => {
  assert.equal(cleanTranscript("Es teh satu. Es teh satu."), "Es teh satu. Es teh satu.");
  assert.equal(cleanTranscript("Es teh satu. Es teh satu. Es teh satu."), "Es teh satu. Es teh satu.");
  assert.equal(cleanTranscript("es teh satu es teh satu es teh satu"), "es teh satu");
  assert.equal(cleanTranscript("Nasi 2, rendang 1. Nasi 2, rendang 1."), "Nasi 2, rendang 1.");
  assert.equal(cleanTranscript("nasi dua rendang satu nasi dua rendang satu"), "nasi dua rendang satu");
});

test("non-food chatter like permisi/sorry is ignored while unknown foods like coklat stay unmatched", () => {
  const politeOnly = parseOrderText("Permisi bu, sorry ya, nasi 2 rendang 1, makasih", SEED_MENU);
  assert.deepEqual(politeOnly.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["rendang", 1],
  ]);
  assert.deepEqual(politeOnly.unmatched, []);

  const withUnknownFood = parseOrderText("Permisi sorry, nasi 2 sama coklat 1, maaf ya", SEED_MENU);
  assert.deepEqual(withUnknownFood.items.map((i) => [i.menuId, i.qty]), [["nasi", 2]]);
  assert.deepEqual(withUnknownFood.unmatched, ["coklat"]);
});

test("self-correction, jokes, and cancellations replace instead of doubling quantities", () => {
  const exact = parseOrderText(
    "permisi mau bayar, tadi makan es teh 2, eeh makan es teh hahahaha. bukan gitu bu, maksudnya minum es teh 2, nasi putih 2, sama rendang 2",
    SEED_MENU,
  );
  assert.deepEqual(exact.items.map((i) => [i.menuId, i.qty]), [
    ["es-teh", 2],
    ["nasi", 2],
    ["rendang", 2],
  ]);
  assert.deepEqual(exact.unmatched, []);
  assert.equal(hasCorrectionOrNuance("bukan gitu bu, maksudnya minum es teh 2"), true);

  const partial = parseOrderText("nasi putih 2, rendang 1, eh maksudnya rendang 2", SEED_MENU);
  assert.deepEqual(partial.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["rendang", 2],
  ]);

  const swap = parseOrderText("nasi 2, rendang 1, rendang gak jadi, ganti ayam bakar 1", SEED_MENU);
  assert.deepEqual(swap.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["ayam-bakar", 1],
  ]);

  // Without a correction marker, genuinely separate mentions still sum normally.
  const twoOrders = parseOrderText("es teh 2, terus es teh 2", SEED_MENU);
  assert.deepEqual(twoOrders.items.map((i) => [i.menuId, i.qty]), [["es-teh", 4]]);
  assert.equal(hasCorrectionOrNuance("nasi 2, rendang 1"), false);
});

test("isPureChatter skips greetings/laughter at 0ms but never skips food, numbers, or payment cues", () => {
  assert.equal(isPureChatter("Permisi bu, makasih ya hahahaha"), true);
  assert.equal(isPureChatter("Halo mas, bentar ya, oke siap"), true);
  assert.equal(isPureChatter("Permisi nasi"), false);
  assert.equal(isPureChatter("bayar pakai QRIS"), false);
  assert.equal(isPureChatter("coklat"), false);
  assert.equal(isPureChatter("dua"), false);
  assert.equal(isPureChatter("matur nuwun bu, monggo"), true);
  assert.equal(isPureChatter("selawe"), false);
  assert.equal(isPureChatter("susuke nggeh"), false);
  assert.equal(isPureChatter("bayar guys"), false);
  assert.equal(isPureChatter("halo guys"), true);
});

test("Javanese Ngoko and Krama numbers, fractions, cancellations, and kalih disambiguation work cleanly", () => {
  // Ngoko + likuran + seket + separo
  const ngoko = parseOrderText("Bu tumbas sego separo, rendang loro, perkedel rolas, es teh selawe, kerupuk seket", SEED_MENU);
  assert.deepEqual(ngoko.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 0.5],
    ["rendang", 2],
    ["perkedel", 12],
    ["es-teh", 25],
    ["kerupuk", 50],
  ]);
  assert.deepEqual(ngoko.unmatched, []);

  // Krama (setunggal, kalih, tigo, sekawan, gangsal, sedoso) + politeness
  const krama = parseOrderText("Ngapunten bu, nyuwun sego setunggal kalih rendang setunggal, ayam bakar sekawan, es teh gangsal, matur nuwun", SEED_MENU);
  assert.deepEqual(krama.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 1],
    ["rendang", 1],
    ["ayam-bakar", 4],
    ["es-teh", 5],
  ]);
  assert.deepEqual(krama.unmatched, []);

  // Krama "kalih" as number 2 + compound tens (rong puluh siji, sewidak loro, telung puluh lima)
  const compound = parseOrderText("nasi kalih, es teh rong puluh siji, perkedel sewidak loro, kerupuk telung puluh lima", SEED_MENU);
  assert.deepEqual(compound.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["es-teh", 21],
    ["perkedel", 62],
    ["kerupuk", 35],
  ]);
  assert.deepEqual(compound.unmatched, []);

  // Javanese cancellation & swap (ora sido / mboten sios / gantos)
  const cancel = parseOrderText("nasi telu, rendang loro ora sido, gantos ayam pop tigo", SEED_MENU);
  assert.deepEqual(cancel.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 3],
    ["ayam-pop", 3],
  ]);
  assert.deepEqual(cancel.unmatched, []);
});

test("STT phonetic typos for nasi (masi, masinya, masih putih) resolve without breaking 'masih ada'", () => {
  const masi = parseOrderText("masi rendang 1, masinya 2", SEED_MENU);
  assert.deepEqual(masi.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 3],
    ["rendang", 1],
  ]);
  assert.deepEqual(masi.unmatched, []);

  const masihPutih = parseOrderText("masih putih 2 sama rendang 1", SEED_MENU);
  assert.deepEqual(masihPutih.items.map((i) => [i.menuId, i.qty]), [
    ["nasi", 2],
    ["rendang", 1],
  ]);

  const masihAda = parseOrderText("rendang masih ada?", SEED_MENU);
  assert.deepEqual(masihAda.items.map((i) => [i.menuId, i.qty]), [["rendang", 1]]);
});
