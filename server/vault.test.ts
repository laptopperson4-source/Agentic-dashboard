import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('vault rejects malformed external keys, invalid key files, and corrupted vault data', async () => {
  const workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-vault-test-'));
  const originalDirectory = process.cwd();
  const originalKey = process.env.AGENTIC_VAULT_KEY;

  try {
    process.chdir(workingDirectory);
    process.env.AGENTIC_VAULT_KEY = 'a'.repeat(64);
    const vault = await import(`./vault.ts?test=${Date.now()}`);

    vault.setSecret('credential-test', 'secret-value');
    assert.equal(vault.getSecret('credential-test'), 'secret-value');
    vault.deleteSecret('credential-test');
    assert.equal(vault.getSecret('credential-test'), null);

    process.env.AGENTIC_VAULT_KEY = 'not-a-valid-key';
    assert.throws(() => vault.getSecret('credential-test'), /exactly 64 hexadecimal characters/i);

    delete process.env.AGENTIC_VAULT_KEY;
    const dataDirectory = path.join(workingDirectory, 'data');
    await fs.writeFile(path.join(dataDirectory, '.vault.key'), 'invalid-key-file');
    assert.throws(() => vault.getSecret('credential-test'), /existing Agentic vault key file is invalid/i);

    await fs.writeFile(path.join(dataDirectory, '.vault.key'), 'b'.repeat(64));
    await fs.writeFile(path.join(dataDirectory, 'vault.enc.json'), '{ invalid json');
    assert.throws(() => vault.getSecret('credential-test'), /vault file is unreadable or corrupted/i);
  } finally {
    if (originalKey === undefined) delete process.env.AGENTIC_VAULT_KEY;
    else process.env.AGENTIC_VAULT_KEY = originalKey;
    process.chdir(originalDirectory);
    await fs.rm(workingDirectory, { recursive: true, force: true });
  }
});
