import { test } from "node:test";
import assert from "node:assert/strict";
import { decrypt, encrypt, type KeystoreV3 } from "../src/wallet/keystore.ts";

// Scrypt test vector from the Web3 Secret Storage Definition (ethereum wiki).
const VECTOR: KeystoreV3 = {
  version: 3,
  id: "3198bc9c-6672-5ab3-d995-4942343ae5b6",
  crypto: {
    cipher: "aes-128-ctr",
    cipherparams: { iv: "83dbcc02d8ccb40e466191a123791e0e" },
    ciphertext: "d172bf743a674da9cdad04534d56926ef8358534d458fffccd4e6ad2fbde479c",
    kdf: "scrypt",
    kdfparams: { dklen: 32, n: 262144, r: 1, p: 8, salt: "ab0c7876052600dd703518d6fc3fe8984592145b591fc8fb5c6d43190334ba19" },
    mac: "2103ac29920d71da29f15d75b4a16dbe95cfd7ff8faea1056c33131d846e3097",
  },
};

test("decrypts the Web3 Secret Storage scrypt vector", () => {
  assert.equal(decrypt(VECTOR, "testpassword"), "0x7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d");
});

test("wrong passphrase fails on the MAC", () => {
  assert.throws(() => decrypt(VECTOR, "nope"), /MAC mismatch/);
});

test("round-trips hex (EVM) and utf8 (Solana) secrets", () => {
  const hex = "0x" + "ab".repeat(32);
  assert.equal(decrypt(encrypt(hex, "pw"), "pw"), hex);
  const b58 = "3yZe7d2Ck1vRbYtKcLZ8Qe4oSwUmVnWjX8a9fB1cD2eF";
  assert.equal(decrypt(encrypt(b58, "pw"), "pw"), b58);
});
