import { t } from "./i18n";

type SealedAttachment = {
  readonly mediaEncryptionInfo: string | undefined;
  readonly encryptedData: Uint8Array;
  free(): void;
};

export async function encryptAndUpload(
  bytes: Uint8Array,
  encrypt: (bytes: Uint8Array) => SealedAttachment,
  upload: (ciphertext: Blob) => Promise<string>,
): Promise<{ url: string; encryption: string }> {
  const sealed = encrypt(bytes);
  try {
    const encryption = sealed.mediaEncryptionInfo;
    if (!encryption) throw new Error(t("errors.attachmentEncryptFailed"));
    const ciphertext = new Blob([new Uint8Array(sealed.encryptedData)], { type: "application/octet-stream" });
    return { url: await upload(ciphertext), encryption };
  } finally {
    sealed.free();
  }
}
