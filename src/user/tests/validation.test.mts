/**
 * The field rules behind the client's QA list (names, number plate, bank
 * details). Run from the app folder:
 *
 *     node --import ./tests/register-stubs.mjs --test tests/validation.test.mts
 *
 * The vendor and customer apps carry identical copies of validation.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountNumberError,
  bankNameError,
  cleanAccountNumber,
  cleanBankName,
  cleanIfsc,
  cleanName,
  cleanPhone,
  cleanVehicleNumber,
  emailError,
  formatVehicleNumber,
  ifscError,
  nameError,
  phoneError,
  pincodeError,
  vehicleNumberError,
} from "../src/lib/validation.ts";

test("names drop digits and symbols as they are typed", () => {
  assert.equal(cleanName("R@vi K1umar!!"), "Rvi Kumar");
  assert.equal(cleanName("  Anil   Kumar"), "Anil Kumar");
  assert.equal(cleanName("x".repeat(80)).length, 50);
  assert.equal(nameError("Ravi Kumar"), null);
  assert.match(nameError("Ravi123") ?? "", /letters and spaces only/);
  assert.match(nameError("R@vi") ?? "", /letters and spaces only/);
  assert.ok(nameError(""));
  assert.ok(nameError("A"));
});

test("number plates follow the RTO format", () => {
  assert.equal(cleanVehicleNumber("ap 03 bx-4417"), "AP03BX4417");
  assert.equal(cleanVehicleNumber("AP03BX4417EXTRA"), "AP03BX4417");
  for (const good of ["AP03BX4417", "DL3CAB1234", "KA019999", "MH12A1234", "22BH1234AA"]) {
    assert.equal(vehicleNumberError(good), null, good);
  }
  for (const badPlate of ["12345", "ABCDEFG", "AP03BX441", "A03BX4417", "APBX4417", ""]) {
    assert.ok(vehicleNumberError(badPlate), badPlate);
  }
  assert.equal(formatVehicleNumber("AP03BX4417"), "AP 03 BX 4417");
});

test("bank name takes letters, spaces, & and . only", () => {
  assert.equal(cleanBankName("HDFC Bank 123 #"), "HDFC Bank ");
  assert.equal(bankNameError("Jammu & Kashmir Bank"), null);
  assert.equal(bankNameError("State Bank of India"), null);
  assert.ok(bankNameError("12345"));
  assert.ok(bankNameError("&&&"));
  assert.ok(bankNameError("AB"));
});

test("account number is 9 to 18 digits", () => {
  assert.equal(cleanAccountNumber("1234-5678 9012 3456 7890 1234"), "123456789012345678");
  assert.equal(accountNumberError("123456789"), null);
  assert.equal(accountNumberError("123456789012345678"), null);
  assert.ok(accountNumberError("12345678"));
  assert.ok(accountNumberError("000000000"));
});

test("IFSC is four letters, a zero and six letters or digits", () => {
  assert.equal(cleanIfsc("sbin-0001 234!"), "SBIN0001234");
  assert.equal(ifscError("SBIN0001234"), null);
  assert.equal(ifscError("HDFC0ABC123"), null);
  assert.ok(ifscError("SBIN1001234"));
  assert.ok(ifscError("SB1N0001234"));
  assert.ok(ifscError("SBIN000123"));
});

test("phone, pincode and email", () => {
  assert.equal(cleanPhone("+91 98765 43210"), "9876543210");
  assert.equal(phoneError("9876543210"), null);
  assert.ok(phoneError("1234567890"));
  assert.equal(pincodeError("517501"), null);
  assert.ok(pincodeError("017501"));
  assert.ok(pincodeError("5175"));
  assert.equal(emailError("a.b@example.co.in"), null);
  assert.ok(emailError("a@b"));
  assert.ok(emailError("not an email"));
});
