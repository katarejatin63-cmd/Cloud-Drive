import { safeStorage } from 'electron';

export class CryptoService {
  public isAvailable(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  public encrypt(plaintext: string): string {
    if (!this.isAvailable()) {
      throw new Error(
        'Windows DPAPI encryption (safeStorage) is unavailable in the current session.'
      );
    }
    const encrypted = safeStorage.encryptString(plaintext);
    return encrypted.toString('base64');
  }

  public decrypt(ciphertextBase64: string): string {
    if (!this.isAvailable()) {
      throw new Error(
        'Windows DPAPI decryption (safeStorage) is unavailable in the current session.'
      );
    }
    const buffer = Buffer.from(ciphertextBase64, 'base64');
    return safeStorage.decryptString(buffer);
  }
}
