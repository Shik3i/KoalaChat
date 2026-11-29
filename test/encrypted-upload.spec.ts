import { expect, test } from "@playwright/test";
import { encryptAndUpload } from "../src/encrypted-upload";

test("media encryption faults never reach the uploader", async () => {
  const plaintext = new Uint8Array([1, 2, 3]);
  let uploads = 0;
  let released = 0;
  const upload = async () => { uploads++; return "mxc://lab/123"; };
  await expect(encryptAndUpload(plaintext, () => {
    throw new Error("forced encryption failure");
  }, upload)).rejects.toThrow("forced encryption failure");
  await expect(encryptAndUpload(plaintext, () => ({
    mediaEncryptionInfo: undefined,
    encryptedData: new Uint8Array([4, 5, 6]),
    free: () => { released++; },
  }), upload)).rejects.toThrow("Anhang konnte nicht verschlüsselt werden.");
  expect(uploads).toBe(0);
  expect(released).toBe(1);
});

test("media transfer sends only sealed bytes and releases them after a failed upload", async () => {
  const plaintext = new Uint8Array([1, 2, 3]);
  const ciphertext = new Uint8Array([8, 6, 4]);
  let released = false;
  await expect(encryptAndUpload(plaintext, () => ({
    mediaEncryptionInfo: "{}",
    encryptedData: ciphertext,
    free: () => { released = true; },
  }), async (blob) => {
    expect(blob.type).toBe("application/octet-stream");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(ciphertext);
    throw new Error("forced upload failure");
  })).rejects.toThrow("forced upload failure");
  expect(released).toBe(true);
});
