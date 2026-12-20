import keyring
SERVICE="Agentic Systems"
class VaultError(RuntimeError): pass
def store(ref,secret):
 if not secret or not secret.strip(): raise VaultError("API key cannot be empty.")
 try:
  keyring.set_password(SERVICE,ref,secret.strip())
  if keyring.get_password(SERVICE,ref)!=secret.strip(): raise VaultError("Credential vault verification failed.")
 except Exception as e: raise VaultError("Secure OS credential storage is unavailable. Configure Windows Credential Manager. Agentic will not store keys in plaintext.") from e
def retrieve(ref):
 try: value=keyring.get_password(SERVICE,ref)
 except Exception as e: raise VaultError("Could not access the OS credential vault.") from e
 if not value: raise VaultError("Credential is missing from the OS vault.")
 return value
def delete(ref):
 try: keyring.delete_password(SERVICE,ref)
 except keyring.errors.PasswordDeleteError: pass
 except Exception as e: raise VaultError("Could not remove credential from the OS vault.") from e
