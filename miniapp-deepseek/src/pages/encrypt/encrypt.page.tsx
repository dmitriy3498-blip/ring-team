import { useMemo, useRef, useState, useEffect } from 'react';
import { PageHeading } from '@/components/ui/page-heading';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconCopy,
  IconKey,
  IconLink,
  IconLock,
  IconLockOpen,
  IconClipboard,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { api } from '@/api/client';
import { offlineDecrypt, offlineEncrypt, isNetworkError } from '@/utils/offlineCrypto';

type WorkMode = 'encrypt' | 'decrypt';

const ENCRYPT_FORMATS = [
  { id: 'crypt5', label: 'crypt5' },
  { id: 'crypt4', label: 'crypt4' },
  { id: 'crypt3', label: 'crypt3' },
  { id: 'crypt2', label: 'crypt2' },
  { id: 'crypt1', label: 'crypt1' },
  { id: 'incy', label: 'incy' },
] as const;

function haptic(style: 'light' | 'medium' = 'light') {
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(style);
  } catch {}
}

function notify(message: string, color: 'teal' | 'red' = 'teal') {
  notifications.show({
    message,
    color,
    icon: color === 'teal' ? <IconCheck size={16} /> : <IconAlertCircle size={16} />,
    autoClose: 2600,
    withCloseButton: false,
  });
}

async function copyToClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  document.body.removeChild(area);
}

function looksEncrypted(value: string) {
  const text = value.trim().toLowerCase();
  return (
    text.startsWith('happ://') ||
    text.startsWith('incy://') ||
    text.startsWith('v2raytun://') ||
    text.startsWith('v2ray://')
  );
}

export function EncryptPage() {
  const [mode, setMode] = useState<WorkMode>('encrypt');
  const [text, setText] = useState('');
  const [format, setFormat] = useState<string>('crypt5');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState('');
  const [offline, setOffline] = useState(false);
  const [result, setResult] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [base64, setBase64] = useState('');

  const isEncrypt = mode === 'encrypt';
  const decryptSource = text.trim();
  const encryptedInput = isEncrypt ? false : looksEncrypted(decryptSource);

  const resultHint = useMemo(() => {
    if (!result) return '';
    if (!isEncrypt && keys.length > 0) return `Ключей: ${keys.length}`;
    return version ? `Формат: ${version}` : '';
  }, [isEncrypt, keys.length, result, version]);

  const resetResult = () => {
    setResult('');
    setKeys([]);
    setBase64('');
    setVersion('');
    setOffline(false);
  };

  const switchMode = (next: WorkMode) => {
    if (runningRef.current) return;
    if (next === mode) return;
    setMode(next);
    setError('');
    resetResult();
    haptic();
  };

  const run = async (override?: { mode?: WorkMode; text?: string; format?: string }) => {
    const runMode = override?.mode ?? mode;
    const value = (override?.text ?? text).trim();
    const runFormat = override?.format ?? format;
    const runIsEncrypt = runMode === 'encrypt';
    if (!value) {
      setError(runIsEncrypt ? 'Вставьте ссылку или текст' : 'Вставьте ссылку подписки');
      return;
    }
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    setBusy(true);
    setError('');
    resetResult();
    try {
      if (runIsEncrypt) {
        const res = await api.encrypt({
          text: value,
          cmd: runFormat,
          ...(runFormat === 'incy' && name.trim() ? { name: name.trim() } : {}),
        });
        setResult(res.link);
        setVersion(res.version);
        haptic('medium');
        notify('Готово');
      } else {
        const res: any = await api.decrypt({ url: value });
        setVersion(res.version || '');
        if (Array.isArray(res.keys) && res.keys.length > 0) {
          setKeys(res.keys);
          setBase64(res.base64 || '');
          setResult(res.base64 || res.keys.join('\n'));
        } else {
          setResult(res.result || '');
        }
        haptic('medium');
        notify('Готово');
      }
    } catch (e: any) {
      if (isNetworkError(e)) {
        // Сервер недоступен — шифровка/дешифровка работает офлайн.
        try {
          if (runIsEncrypt) {
            const res = offlineEncrypt(
              runFormat,
              value,
              runFormat === 'incy' && name.trim() ? name.trim() : undefined,
            );
            setResult(res.link);
            setVersion(res.version);
            setOffline(true);
            haptic('medium');
            notify('Готово (офлайн)');
          } else {
            const res = offlineDecrypt(value);
            if (res.kind === 'need_server') {
              setError(
                'Такую ссылку можно расшифровать только на сервере — включите интернет и повторите.',
              );
            } else {
              setResult(res.result);
              setVersion(res.version);
              setOffline(true);
              haptic('medium');
              notify('Готово (офлайн)');
            }
          }
        } catch (e2: any) {
          setError(e2?.message || 'Офлайн-операция не удалась');
          haptic('light');
        }
      } else {
        const message = e?.message || 'Не удалось выполнить запрос';
        setError(
          message === 'encrypt failed'
            ? 'Не удалось зашифровать ссылку'
            : message === 'decrypt failed'
              ? 'Не удалось расшифровать ссылку'
              : message === 'source unavailable'
                ? 'Источник подписки недоступен'
                : message === 'empty subscription'
                  ? 'В подписке нет ключей'
                  : message,
        );
        haptic('light');
      }
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  };

  // Ссылка, открытая через happ://, incy://, v2ray:// в приложении Ring Team:
  // зашифрованная — сразу расшифровывается, обычная — сразу шифруется.
  const runRef = useRef(run);
  runRef.current = run;
  const runningRef = useRef(false);

  const consumeIncoming = (raw: string) => {
    if (runningRef.current) {
      notify('Дождитесь завершения текущей операции и откройте ссылку повторно', 'red');
      return;
    }
    const value = (raw || '').trim();
    if (!value) return;
    setText(value);
    resetResult();
    if (looksEncrypted(value)) {
      setMode('decrypt');
      void runRef.current({ mode: 'decrypt', text: value });
    } else {
      setMode('encrypt');
      void runRef.current({ mode: 'encrypt', text: value });
    }
  };

  useEffect(() => {
    const incoming = (window as any).__RING_INCOMING_LINK__;
    if (incoming) {
      delete (window as any).__RING_INCOMING_LINK__;
      consumeIncoming(String(incoming));
    }
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail) consumeIncoming(String(detail));
    };
    window.addEventListener('ring-incoming-link', handler);
    return () => window.removeEventListener('ring-incoming-link', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copy = async (value: string, message: string) => {
    try {
      await copyToClipboard(value);
      haptic();
      notify(message);
    } catch {
      notify('Не удалось скопировать', 'red');
    }
  };

  const paste = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (runningRef.current) return;
      if (!value.trim()) { notify('Буфер обмена пуст', 'red'); return; }
      setText(value);
      setError('');
      resetResult();
      if (looksEncrypted(value)) setMode('decrypt');
    } catch {
      notify('Вставьте ссылку вручную: удерживайте поле и выберите «Вставить»', 'red');
    }
  };

  return (
    <Stack gap="md" className="encrypt-page" style={{ paddingBottom: 72 }}>
      <PageHeading eyebrow="Инструменты" title="Шифровка" description="Одна ссылка. Любой нужный формат." />
      <Box className="crypto-mode-panel">
        <Stack gap="md">
          <Box className="crypt-modes" role="group" aria-label="Действие">
            <button
              type="button"
              className={`crypt-mode${isEncrypt ? ' is-active' : ''}`}
              aria-pressed={isEncrypt}
              disabled={busy}
              onClick={() => switchMode('encrypt')}
            >
              <IconLock size={15} stroke={1.8} />
              <span>Шифровка</span>
            </button>
            <button
              type="button"
              className={`crypt-mode${!isEncrypt ? ' is-active' : ''}`}
              aria-pressed={!isEncrypt}
              disabled={busy}
              onClick={() => switchMode('decrypt')}
            >
              <IconLockOpen size={15} stroke={1.8} />
              <span>Дешифровка</span>
            </button>
          </Box>
        </Stack>
      </Box>

      <Box className="ring-card crypt-card">
        <Stack gap="sm">
          <Group gap="xs" wrap="wrap" justify="space-between">
            <Group gap="xs">
            <span className="crypt-step">1</span>
            <Text size="sm" fw={600}>
              {isEncrypt ? 'Ссылка или текст' : 'Ссылка подписки'}
            </Text>
            </Group>
            <Group gap={6}>
              <Button size="compact-xs" variant="subtle" leftSection={<IconClipboard size={14} />} onClick={paste} disabled={busy}>Вставить</Button>
              <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} disabled={busy || (!text && !result)} onClick={() => {
                setText(''); setName(''); setError(''); resetResult();
              }}>Очистить</Button>
            </Group>
          </Group>

          <Textarea
            aria-label={isEncrypt ? 'Ссылка или текст' : 'Ссылка подписки'}
            disabled={busy}
            placeholder={
              isEncrypt
                ? 'https://example.com/sub/abc'
                : 'https://example.com/sub/abc, happ://crypt…, incy://crypt1/…'
            }
            value={text}
            onChange={(event) => {
              setText(event.currentTarget.value);
              resetResult();
              if (error) setError('');
            }}
            autosize
            minRows={3}
            maxRows={8}
            radius="md"
            size="md"
          />

          {isEncrypt ? (
            <>
              <Group justify="space-between" align="center" gap="xs">
                <Text size="xs" c="dimmed">
                  Формат
                </Text>
                {format === 'incy' ? <Badge size="xs" variant="light" color="cyan">С названием</Badge> : null}
              </Group>
              <Box className="links-filters links-filter-wrap" role="group" aria-label="Формат шифровки">
                {ENCRYPT_FORMATS.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`links-filter${format === item.id ? ' is-active' : ''}`}
                    aria-pressed={format === item.id}
                    disabled={busy}
                    onClick={() => {
                      setFormat(item.id);
                      resetResult();
                      haptic();
                    }}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </Box>
              {format === 'incy' ? (
                <TextInput
                  label="Название"
                  placeholder="Например, Family"
                  description="Необязательно — подпись внутри incy-ссылки"
                  value={name}
                  disabled={busy}
                  onChange={(event) => { setName(event.currentTarget.value); resetResult(); }}
                  radius="md"
                  size="sm"
                />
              ) : null}
            </>
          ) : (
            <Group gap={6} wrap="nowrap">
              <IconLink size={14} stroke={1.7} color="var(--ring-muted)" />
              <Text size="xs" c="dimmed">
                {encryptedInput
                  ? 'Формат распознан — будет расшифровка'
                  : 'Обычная ссылка — будут извлечены ключи'}
              </Text>
            </Group>
          )}

          {error ? (
            <Alert color="red" variant="light" radius="md" icon={<IconAlertCircle size={16} />}>
              {error}
            </Alert>
          ) : null}

          <Button
            className="ring-gradient-btn"
            size="md"
            radius="md"
            leftSection={isEncrypt ? <IconLock size={16} /> : <IconKey size={16} />}
            loading={busy}
            onClick={() => void run()}
            disabled={!text.trim()}
            fullWidth
          >
            {isEncrypt ? 'Зашифровать' : 'Расшифровать'}
          </Button>
        </Stack>
      </Box>

      {result ? (
        <Box className="ring-card crypt-card crypt-result ring-fade-in">
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">
                <span className="crypt-step is-done">
                  <IconCheck size={12} stroke={3} />
                </span>
                <Text size="sm" fw={600}>
                  Результат
                </Text>
              </Group>
              {resultHint ? (
                <Badge size="xs" variant="light" color={offline ? 'orange' : 'cyan'} radius="sm">
                  {offline ? `${resultHint} · офлайн` : resultHint}
                </Badge>
              ) : null}
            </Group>

            <Box className="crypt-value" role="textbox" aria-readonly="true">
              <code>{keys.length > 0 ? keys.join('\n') : result}</code>
            </Box>

            <Group gap="xs" grow>
              <Button
                variant="light"
                color="cyan"
                radius="md"
                size="sm"
                leftSection={<IconCopy size={15} />}
                onClick={() => copy(keys.length > 0 ? keys.join('\n') : result, 'Скопировано')}
              >
                Скопировать
              </Button>
              {keys.length > 0 && base64 ? (
                <Button
                  variant="light"
                  color="gray"
                  radius="md"
                  size="sm"
                  leftSection={<IconCopy size={15} />}
                  onClick={() => copy(base64, 'Base64 скопирован')}
                >
                  Base64
                </Button>
              ) : null}
            </Group>

            {keys.length > 0 ? (
              <Text size="xs" c="dimmed">
                Ключей в подписке: {keys.length}. Можно копировать по одному из списка выше.
              </Text>
            ) : null}
          </Stack>
        </Box>
      ) : null}

      <Box className="crypt-note">
        <Text size="xs" c="dimmed" lh={1.6}>
          {isEncrypt
            ? 'Шифровка выполняется теми же форматами, что и в боте. Ссылка открывается в Happ, Incy или v2RayTun. Без интернета шифровка работает офлайн (crypt5 — внутренней схемой v2).'
            : 'Поддерживаются ссылки happ://crypt…, incy://crypt1/…, v2raytun://crypt/…, а из обычных подписок извлекаются ключи. Без интернета расшифровка работает офлайн, кроме официальных crypt5-ссылок.'}
        </Text>
      </Box>
    </Stack>
  );
}
