/**
 * Офлайн-шифровка/дешифровка через нативный мост Ring Team (Android).
 *
 * Крипто выполняется в Java (OfflineCrypto): те же схемы, что и на сервере —
 * happ://crypt..crypt4 (RSA), happ://crypt5/v2 (RSA+ChaCha20-Poly1305),
 * incy://crypt1 (AES-GCM), v2raytun://crypt (RSA).
 *
 * В Telegram-версии миниапа моста нет — офлайн-режим там недоступен,
 * все операции идут на сервер.
 */

interface CryptoBridge {
  crypto(op: string, args: string): string;
}

function bridge(): CryptoBridge | null {
  try {
    const native = (window as any).RingTeamNative;
    if (native && typeof native.crypto === 'function') {
      return native as CryptoBridge;
    }
  } catch {}
  return null;
}

export function offlineCryptoAvailable(): boolean {
  return bridge() !== null;
}

export interface OfflineEncryptResult {
  version: string;
  link: string;
}

export function offlineEncrypt(
  format: string,
  text: string,
  name?: string,
): OfflineEncryptResult {
  const b = bridge();
  if (!b) throw new Error('Офлайн-режим недоступен в этом клиенте');
  const raw = b.crypto(
    'encrypt',
    JSON.stringify({ format, text, name: name || '' }),
  );
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Ошибка офлайн-шифровки');
  }
  if (parsed && parsed.ok && parsed.link) {
    return { version: parsed.version, link: parsed.link };
  }
  throw new Error(parsed?.error || 'Не удалось зашифровать офлайн');
}

export type OfflineDecryptResult =
  | { kind: 'ok'; version: string; result: string }
  | { kind: 'need_server' };

export function offlineDecrypt(link: string): OfflineDecryptResult {
  const b = bridge();
  if (!b) throw new Error('Офлайн-режим недоступен в этом клиенте');
  const raw = b.crypto('decrypt', JSON.stringify({ link }));
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Ошибка офлайн-расшифровки');
  }
  if (parsed && parsed.ok && typeof parsed.result === 'string') {
    return { kind: 'ok', version: parsed.version, result: parsed.result };
  }
  if (parsed && parsed.need_server) {
    return { kind: 'need_server' };
  }
  throw new Error(parsed?.error || 'Не удалось расшифровать офлайн');
}

/** Похоже ли на сетевой сбой (а не на ошибку сервера). */
export function isNetworkError(e: unknown): boolean {
  if (typeof window !== 'undefined' && window.RingTeamNative) {
    // В приложении наш fetch-шим отклоняет промис с 'ring-offline',
    // когда сервер недоступен.
    const message = (e as any)?.message || '';
    return (
      message === 'ring-offline' ||
      /failed to fetch|networkerror|load failed|net::|err_internet|офлайн/i.test(
        message,
      )
    );
  }
  const message = (e as any)?.message || '';
  return /failed to fetch|networkerror|load failed|net::|err_internet/i.test(
    message,
  );
}
