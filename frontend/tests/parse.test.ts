import assert from "node:assert/strict";
import { test } from "node:test";
import { SEED_MENU } from "../src/lib/menu";
import { parseOrderText } from "../src/lib/parse";
import { cleanTranscript } from "../src/lib/server/transcribe";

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
