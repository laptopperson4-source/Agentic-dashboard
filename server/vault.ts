import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface EncryptedEntry {
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

type VaultFile = Record<string, EncryptedEntry>;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const KEY_PATH = path.resolve(DATA_DIR, '.vault.key');
const VAULT_PATH = path.resolve(DATA_DIR, 'vault.enc.json');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function assertInsideDataDir(target: string): void {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Vault path escaped designated data directory.');
  }
}

function loadOrCreateMasterKey(): Buffer {
  ensureDataDir();
  assertInsideDataDir(KEY_PATH);
  const envKey = process.env.AGENTIC_VAULT_KEY;
  if (envKey !== undefined) {
    const normalizedEnvKey = envKey.trim();
    if (!/^[0-9a-fA-F]{64}$/.test(normalizedEnvKey)) {
      throw new Error('AGENTIC_VAULT_KEY must contain exactly 64 hexadecimal characters (32 bytes).');
    }
    return Buffer.from(normalizedEnvKey, 'hex');
  }
  if (fs.existsSync(KEY_PATH)) {
    const raw = fs.readFileSync(KEY_PATH, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    throw new Error('The existing Agentic vault key file is invalid. Refusing to replace it because doing so could make stored credentials unrecoverable.');
  }
  const generated = crypto.randomBytes(32);
  const tmpPath = `${KEY_PATH}.tmp`;
  fs.writeFileSync(tmpPath, generated.toString('hex'), { mode: 0o600 });
  fs.renameSync(tmpPath, KEY_PATH);
  return generated;
}

function readVaultFile(): VaultFile {
  ensureDataDir();
  assertInsideDataDir(VAULT_PATH);
  if (!fs.existsSync(VAULT_PATH)) {
    return {};
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as VaultFile;
    }
    return {};
  } catch (error) {
    throw new Error(`The Agentic vault file is unreadable or corrupted: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function writeVaultFile(data: VaultFile): void {
  ensureDataDir();
  assertInsideDataDir(VAULT_PATH);
  const tmpPath = `${VAULT_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, VAULT_PATH);
}

export function setSecret(credentialId: string, secretValue: string): void {
  if (!credentialId || !secretValue) {
    throw new Error('Credential ID and secret value are required.');
  }
  const key = loadOrCreateMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secretValue, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const vault = readVaultFile();
  vault[credentialId] = {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    updatedAt: new Date().toISOString(),
  };
  writeVaultFile(vault);
}

export function getSecret(credentialId: string): string | null {
  const vault = readVaultFile();
  const entry = vault[credentialId];
  if (!entry) return null;
  try {
    const key = loadOrCreateMasterKey();
    const iv = Buffer.from(entry.iv, 'base64');
    const tag = Buffer.from(entry.tag, 'base64');
    const ciphertext = Buffer.from(entry.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function deleteSecret(credentialId: string): void {
  const vault = readVaultFile();
  if (credentialId in vault) {
    delete vault[credentialId];
    writeVaultFile(vault);
  }
}

export function hasSecret(credentialId: string): boolean {
  const vault = readVaultFile();
  return credentialId in vault;
}

export function getVaultDescriptor(): {
  backend: 'local-encrypted-vault';
  label: string;
} {
  return {
    backend: 'local-encrypted-vault',
    label: 'AES-256-GCM local vault (OS keychain bridge unavailable on headless Linux)',
  };
}
