import { useEffect, useRef, useState } from 'react';
import { PageHeading } from '@/components/ui/page-heading';
import type { ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  Select,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconActivity,
  IconAdjustments,
  IconAlertTriangle,
  IconBan,
  IconBell,
  IconBook,
  IconBraces,
  IconBrandTelegram,
  IconBrandWindows,
  IconCheck,
  IconChecklist,
  IconChevronRight,
  IconCopy,
  IconDeviceMobile,
  IconDevices,
  IconDownload,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconFingerprint,
  IconHash,
  IconKey,
  IconLink,
  IconNetwork,
  IconRefresh,
  IconRouter,
  IconSearch,
  IconServer,
  IconSortAscending,
  IconTrash,
  IconUserCircle,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { api, AppDevice, DeviceSearchResult, MiniAppSettings, ModemState, Stats } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { formatBytes, formatTraffic } from '@/utils/format';
import { formatDateTime } from '@/utils/date';

type SettingsModal = 'hwid' | 'mode' | 'json' | 'crypt5' | 'proxy' | 'device' | 'apps' | null;
type ConfirmKind = 'reset' | 'regen' | 'device' | 'app';
type Tone = 'cyan' | 'violet' | 'indigo' | 'amber' | 'green' | 'blue' | 'red';
type ProxyPingState = { status: 'idle' | 'checking' | 'ok' | 'fail'; message?: string };

interface ConfirmRequest {
  kind: ConfirmKind;
  title: string;
  description: string;
  label: string;
}

const SORT_OPTIONS = [
  { value: 'new', label: 'Новые' },
  { value: 'old', label: 'Старые' },
  { value: 'exp', label: 'По сроку' },
  { value: 'traffic', label: 'По трафику' },
  { value: 'name', label: 'По имени' },
];

const JSON_LABELS: Record<string, string> = {
  auto: 'Конвертировать в ссылки',
  raw: 'Отдавать JSON как есть',
  off: 'Не извлекать ключи',
};

const JSON_OPTIONS = [
  {
    value: 'auto',
    title: 'Конвертировать в ссылки',
    description: 'Разбирать JSON-подписку и отдавать готовые ключи',
  },
  {
    value: 'raw',
    title: 'Отдавать JSON как есть',
    description: 'Не менять структуру и содержимое ответа',
  },
  {
    value: 'off',
    title: 'Не извлекать ключи',
    description: 'Пропускать JSON-подписки при обработке',
  },
] as const;

const DEVICE_FIELDS: Array<{
  key: 'manufacturer' | 'brand' | 'model' | 'product' | 'os' | 'os_version' | 'sdk';
  label: string;
  placeholder: string;
}> = [
  { key: 'manufacturer', label: 'Производитель', placeholder: 'samsung' },
  { key: 'brand', label: 'Бренд', placeholder: 'samsung' },
  { key: 'model', label: 'Модель', placeholder: 'SM-S928B' },
  { key: 'product', label: 'Product (билд)', placeholder: 'e3qxeea' },
  { key: 'os', label: 'ОС', placeholder: 'Android' },
  { key: 'os_version', label: 'Версия ОС', placeholder: '16' },
  { key: 'sdk', label: 'SDK', placeholder: '36' },
];

const PROXY_MODES = [
  { value: 'none', label: 'Отключён', icon: IconBan },
  { value: 'shared', label: 'Общий', icon: IconWorld },
  { value: 'custom', label: 'Свой', icon: IconAdjustments },
] as const;

const MODAL_CLASS_NAMES = {
  content: 'set-modal',
  header: 'set-modal-head',
  title: 'set-modal-heading',
  body: 'set-modal-body',
  close: 'set-modal-close',
};

function haptic(style: 'light' | 'medium' = 'light') {
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(style);
  } catch {}
}

function notify(message: string, type: 'success' | 'error' | 'warn' = 'success') {
  notifications.show({
    message,
    color: type === 'success' ? 'teal' : type === 'warn' ? 'orange' : 'red',
    icon: type === 'error' ? <IconAlertTriangle size={16} /> : <IconCheck size={16} />,
    autoClose: 2500,
    withCloseButton: false,
  });
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  document.body.removeChild(area);
}

/** Страница открыта внутри APK Ring Team (есть нативный мост). */
function isAppClient(): boolean {
  try {
    return Boolean((window as any).RingTeamNative);
  } catch {
    return false;
  }
}

/** Включить/выключить фоновую службу режима модема в приложении. */
/** Бета-сборка? В ней работает переключатель режима модема. */
function isBetaClient(): boolean {
  try {
    const native = (window as any).RingTeamNative;
    return Boolean(native && typeof native.isBeta === 'function' && native.isBeta() === '1');
  } catch {
    return false;
  }
}

/** Последнее значение, отправленное в нативную службу — чтобы не дёргать
 * её (и не показывать тосты) при каждом обновлении состояния. */
let lastNativeModem: boolean | null = null;

function syncNativeModem(enabled: boolean) {
  // В стабильной сборке служба модема не существует: не дёргаем натив
  // (иначе серверное состояние «включено» запустит её и вызовет запросы).
  if (!isBetaClient()) return;
  if (lastNativeModem === enabled) return;
  lastNativeModem = enabled;
  try {
    const native = (window as any).RingTeamNative;
    if (native && typeof native.modem === 'function') {
      native.modem(enabled ? '1' : '0');
    }
  } catch {}
}

/** Адрес сервера: в APK — настоящий сервер, в вебе — origin страницы. */
function serverBaseUrl(): string {
  try {
    const native = (window as any).RingTeamNative;
    if (native && typeof native.server === 'function') {
      const s = String(native.server() || '').trim();
      if (s) return s.replace(/\/+$/, '');
    }
  } catch {}
  return window.location.origin;
}

const MODEM_LOCAL_KEY = 'ring_modem_local';

/** Сколько раз повторяем подключение к серверу и пауза между попытками. */
export const CONNECT_ATTEMPTS = 6;
export const CONNECT_PAUSE_MS = 10_000;

/** Локальное состояние режима модема — работает даже на старом сервере. */
function saveLocalModem(st: ModemState) {
  try { localStorage.setItem(MODEM_LOCAL_KEY, JSON.stringify(st)); } catch {}
}

function loadLocalModem(): ModemState | null {
  try {
    const raw = localStorage.getItem(MODEM_LOCAL_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw);
    if (st && typeof st.enabled === 'boolean') return st as ModemState;
  } catch {}
  return null;
}

function maskKey(key: string) {
  if (key.length <= 8) return '•'.repeat(Math.max(key.length, 8));
  return `${key.slice(0, 4)}${'•'.repeat(10)}${key.slice(-4)}`;
}

function Section({
  title,
  danger,
  children,
}: {
  title: string;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <span className={`settings-section-mark${danger ? ' is-danger' : ''}`} />
        <h2 className={`settings-section-title${danger ? ' is-danger' : ''}`}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

function SettingRow({
  icon,
  tone = 'cyan',
  title,
  subtitle,
  onClick,
  href,
  external,
  dot,
  loading,
  disabled,
}: {
  icon: ReactNode;
  tone?: Tone;
  title: string;
  subtitle: ReactNode;
  onClick?: () => void;
  href?: string;
  external?: boolean;
  dot?: boolean;
  loading?: boolean;
  disabled?: boolean;
}) {
  const content = (
    <>
      <span className={`set-icon is-${tone}`}>{icon}</span>
      <span className="set-copy">
        <span className="set-title">{title}</span>
        <span className="set-sub">{subtitle}</span>
      </span>
      {loading ? (
        <Loader size={15} color="cyan" />
      ) : (
        <>
          {dot !== undefined && <span className={`set-dot${dot ? '' : ' is-off'}`} />}
          {external ? (
            <IconExternalLink size={15} className="set-chevron" />
          ) : (
            <IconChevronRight size={16} className="set-chevron" />
          )}
        </>
      )}
    </>
  );

  if (href) {
    return (
      <a className="set-row" href={href} target="_blank" rel="noreferrer">
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      className="set-row"
      onClick={onClick}
      disabled={disabled || loading}
    >
      {content}
    </button>
  );
}

function ToggleRow({
  icon,
  tone,
  title,
  subtitle,
  checked,
  onChange,
  busy,
  disabled,
}: {
  icon: ReactNode;
  tone: Tone;
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="settings-toggle" style={disabled ? { opacity: 0.55 } : undefined}>
      <span className={`set-icon is-${tone}`}>{icon}</span>
      <span className="set-copy">
        <span className="set-title">{title}</span>
        <span className="set-sub">{subtitle}</span>
      </span>
      {busy ? (
        <Loader size={16} color="cyan" />
      ) : (
        <Switch
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
          color="cyan"
          size="md"
          aria-label={title}
        />
      )}
    </div>
  );
}

function ModalHeading({
  icon,
  tone,
  title,
  subtitle,
}: {
  icon: ReactNode;
  tone: Tone;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="set-modal-title">
      <span className={`set-icon is-${tone} set-icon--lg`}>{icon}</span>
      <span className="set-modal-title-copy">
        <span className="set-modal-title-text">{title}</span>
        {subtitle && <span className="set-modal-subtitle">{subtitle}</span>}
      </span>
    </div>
  );
}

function CurrentValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="settings-current">
      <span className="settings-current-label">{label}</span>
      <span className="settings-current-value">{value}</span>
    </div>
  );
}

function ChoiceOption({
  active,
  title,
  description,
  onClick,
  disabled,
}: {
  active: boolean;
  title: string;
  description?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`choice-option${active ? ' is-active' : ''}`}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="choice-copy">
        <span className="choice-title">{title}</span>
        {description && <span className="choice-desc">{description}</span>}
      </span>
      <span className="choice-check">{active && <IconCheck size={12} stroke={3} />}</span>
    </button>
  );
}

export function SettingsPage() {
  const { userId, username, firstName, photoUrl } = useAuthStore();
  const [modem, setModem] = useState<ModemState | null>(null);
  const [modemBusy, setModemBusy] = useState(false);
  const [modemNet, setModemNet] = useState('');
  const [netStatus, setNetStatus] = useState('');
  const [settings, setSettings] = useState<MiniAppSettings | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [modal, setModal] = useState<SettingsModal>(null);
  const [saving, setSaving] = useState('');
  const [formError, setFormError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const [hwidDraft, setHwidDraft] = useState('');
  const [sortDraft, setSortDraft] = useState('new');
  const [proxyMode, setProxyMode] = useState<'none' | 'shared' | 'custom'>('none');
  const [proxyType, setProxyType] = useState('socks5');
  const [proxyHost, setProxyHost] = useState('');
  const [proxyPort, setProxyPort] = useState('');
  const [proxyUsername, setProxyUsername] = useState('');
  const [proxyPassword, setProxyPassword] = useState('');
  const [sharedProxyId, setSharedProxyId] = useState<string | null>(null);
  const [proxyPing, setProxyPing] = useState<ProxyPingState>({ status: 'idle' });
  const proxyPingSeq = useRef(0);
  const [deviceDraft, setDeviceDraft] = useState<Record<string, string>>({});
  const [deviceQuery, setDeviceQuery] = useState('');
  const [deviceResults, setDeviceResults] = useState<DeviceSearchResult[]>([]);
  const [deviceSearching, setDeviceSearching] = useState(false);
  const [deviceSearchError, setDeviceSearchError] = useState('');

  const [apps, setApps] = useState<AppDevice[]>([]);
  const [appsLoading, setAppsLoading] = useState(true);
  const [appsBusy, setAppsBusy] = useState('');
  const [linkCode, setLinkCode] = useState('');
  const [linkLeft, setLinkLeft] = useState(0);
  const [codeError, setCodeError] = useState('');

  const applySettings = (next: MiniAppSettings) => {
    setSettings(next);
    setSortDraft(next.sort || 'new');
  };

  /** Никогда не сбрасываем данные в ноль: пока связи нет — показываем старые. */
  const reconnectLoop = async () => {
    for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt++) {
      setNetStatus(`Нет связи с сервером — попытка ${attempt}/${CONNECT_ATTEMPTS}…`);
      await new Promise((r) => setTimeout(r, CONNECT_PAUSE_MS));
      const [s, st] = await Promise.all([
        api.settings().catch(() => null),
        api.stats().catch(() => null),
      ]);
      if (s) applySettings(s);
      if (st) setStats(st);
      if (s || st) {
        setNetStatus('');
        return;
      }
    }
    setNetStatus('Нет связи с сервером — показаны последние данные. Проверки ключей уйдут на сервер.');
  };

  /** Применить состояние режима модема от сервера (тумблер = enabled). */
  const applyModem = (st: ModemState) => {
    setModem(st);
    saveLocalModem(st);
    syncNativeModem(st.enabled);
    return st;
  };

  /** Ошибка — это проблема связи? (иначе: авторизация/старый сервер.) */
  const isNetError = (e: unknown): boolean => {
    const msg = String((e as any)?.message || '').toLowerCase();
    return !(msg.includes('auth') || msg.includes('unauthorized')
      || msg.includes('not found') || msg.includes('404')
      || msg.includes('forbidden') || msg.includes('403'));
  };

  const modemErrorText = (e: unknown): string => {
    const msg = String((e as any)?.message || '').toLowerCase();
    if (msg.includes('auth') || msg.includes('unauthorized')) {
      return 'Требуется вход: привяжите устройство (код из бота).';
    }
    if (msg.includes('not found') || msg.includes('404')) {
      return 'Сервер не поддерживает режим модема — обновите enc.py на сервере.';
    }
    if (msg.includes('forbidden') || msg.includes('403')) {
      return 'Сервер запретил режим модема (рубильник data/modem_off).';
    }
    if (msg.startsWith('ring-offline')) {
      // Причина от нативного моста: DNS/таймаут/SSL.
      const detail = String((e as any)?.message || '')
        .replace(/^ring-offline:\s*/i, '').trim();
      if (detail && detail !== 'offline' && detail !== 'нет ответа') {
        return `Нет связи с сервером: ${detail}`;
      }
      return 'Нет связи с сервером — проверьте интернет и адрес сервера.';
    }
    return 'Нет связи с сервером — показаны последние данные.';
  };

  /** Состояние режима модема: 6 попыток при проблемах сети, потом последние данные. */
  const loadModem = async () => {
    try {
      const st = await api.modem();
      applyModem(st);
      setModemNet('');
      return;
    } catch (e) {
      if (!isNetError(e)) {
        // Авторизация/старый сервер: ретраи бессмысленны.
        // Службу не трогаем — она сама остановится, если сервер скажет enabled=false.
        setModemNet(modemErrorText(e));
        return;
      }
    }
    const local = loadLocalModem();
    if (local && isAppClient()) {
      applyModem(local);
    }
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt++) {
      setModemNet(`Нет связи — попытка ${attempt}/${CONNECT_ATTEMPTS}…`);
      await new Promise((r) => setTimeout(r, CONNECT_PAUSE_MS));
      try {
        const st = await api.modem();
        applyModem(st);
        setModemNet('');
        return;
      } catch (e) {
        lastErr = e;
        if (!isNetError(e)) break;
      }
    }
    // Службу при сетевом сбое не трогаем: она сама опрашивает сервер.
    setModemNet(lastErr ? modemErrorText(lastErr)
      : 'Нет связи с сервером — показаны последние данные. Проверки уйдут на сервер.');
  };

  const load = async () => {
    setLoading(true);
    const [s, st] = await Promise.all([
      api.settings().catch(() => null),
      api.stats().catch(() => null),
    ]);
    if (s) applySettings(s);
    if (st) setStats(st);
    setLoading(false);
    if (!s || !st) await reconnectLoop();
  };

  useEffect(() => {
    let alive = true;
    load();
    loadModem();
    // В приложении управление подключёнными приложениями скрыто —
    // отвязать можно только из Telegram-миниапа.
    if (!isAppClient()) {
      api
        .appDevices()
        .then((data) => {
          if (alive) setApps(data.apps || []);
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setAppsLoading(false);
        });
    }
    return () => {
      alive = false;
    };
  }, []);

  // Код привязки живёт 15 минут — показываем обратный отсчёт.
  useEffect(() => {
    if (!linkLeft) return;
    const timer = window.setTimeout(() => setLinkLeft((left) => Math.max(0, left - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [linkLeft]);

  // Поиск по базе Google Play по мере ввода — с небольшой задержкой,
  // чтобы не дёргать сервер на каждую букву.
  useEffect(() => {
    if (modal !== 'device') return;
    const query = deviceQuery.trim();
    if (query.length < 2) {
      setDeviceResults([]);
      setDeviceSearching(false);
      setDeviceSearchError('');
      return;
    }
    let alive = true;
    setDeviceSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchDevices(query)
        .then((data) => {
          if (!alive) return;
          setDeviceResults(data.devices || []);
          setDeviceSearchError('');
        })
        .catch((e: any) => {
          if (!alive) return;
          setDeviceResults([]);
          setDeviceSearchError(e?.message || 'Не удалось загрузить базу устройств');
        })
        .finally(() => {
          if (alive) setDeviceSearching(false);
        });
    }, 260);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [deviceQuery, modal]);

  // Любое изменение формы сбрасывает результат предыдущей проверки
  // и делает ответ устаревшего запроса неактуальным.
  useEffect(() => {
    proxyPingSeq.current += 1;
    setProxyPing({ status: 'idle' });
  }, [
    modal,
    proxyMode,
    proxyType,
    proxyHost,
    proxyPort,
    proxyUsername,
    proxyPassword,
    sharedProxyId,
  ]);

  const syncProxyDraft = (source: MiniAppSettings) => {
    const proxy = source.proxy;
    setProxyMode(proxy.mode === 'shared' || proxy.mode === 'custom' ? proxy.mode : 'none');
    setProxyType(proxy.type === 'http' ? 'http' : 'socks5');
    // Адрес общего прокси скрыт, свой — показываем и даём менять.
    setProxyHost(proxy.mode === 'custom' ? proxy.host || '' : '');
    setProxyPort(proxy.mode === 'custom' && proxy.port ? String(proxy.port) : '');
    setProxyUsername(proxy.username || '');
    setProxyPassword('');
    const match = proxy.name
      ? source.shared_proxies.find((item) => item.name === proxy.name)
      : undefined;
    setSharedProxyId(match ? String(match.id) : null);
  };

  const syncDeviceDraft = (source: MiniAppSettings) => {
    const device = source.device;
    setDeviceDraft({
      manufacturer: device.manufacturer || '',
      brand: device.brand || '',
      model: device.model || '',
      product: device.product || '',
      os: device.os || '',
      os_version: device.os_version || '',
      sdk: device.sdk || '',
    });
  };

  const openModal = (next: Exclude<SettingsModal, null>) => {
    if (!settings) return;
    setFormError('');
    if (next === 'hwid') setHwidDraft(settings.hwid || '');
    if (next === 'proxy') syncProxyDraft(settings);
    if (next === 'device') {
      syncDeviceDraft(settings);
      setDeviceQuery('');
      setDeviceResults([]);
      setDeviceSearching(false);
      setDeviceSearchError('');
    }
    setModal(next);
  };

  const update = async (
    fields: Record<string, unknown>,
    busyKey: string,
    success = 'Сохранено',
  ) => {
    setSaving(busyKey);
    setFormError('');
    try {
      const next = await api.updateSettings(fields);
      applySettings(next);
      haptic('medium');
      notify(success);
      return true;
    } catch (e: any) {
      const message = e?.message || 'Не удалось сохранить настройки';
      setFormError(message);
      notify(message, 'error');
      return false;
    } finally {
      setSaving('');
    }
  };

  const copy = async (text: string, message: string) => {
    try {
      await copyText(text);
      haptic();
      notify(message);
    } catch {
      notify('Не удалось скопировать', 'error');
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    let fetchedText = '';
    try {
      const data = await api.export();
      const text = JSON.stringify(data, null, 2);
      fetchedText = text;
      const name = `ring-encrypt-${Date.now()}.json`;
      const native = window.RingTeamNative;
      if (native && typeof (native as any).saveFile === 'function') {
        // Приложение: файл сохраняется нативно в «Загрузки» — WebView
        // не умеет скачивать blob-ссылки.
        const raw = (native as any).saveFile(name, text);
        const res = JSON.parse(typeof raw === 'string' ? raw : '{}');
        if (res && res.ok) {
          haptic('medium');
          notify('Сохранено в загрузки: ' + (res.name || name));
          return;
        }
        throw new Error(res?.error || 'Не удалось сохранить файл');
      }
      const isTelegram = Boolean(window.Telegram?.WebApp?.initData);
      if (isTelegram) {
        // Внутри Telegram скачивание файлов часто заблокировано — кладём JSON в буфер.
        await copyText(text);
        haptic('medium');
        notify('JSON в буфере обмена — вставьте его в файл или заметку');
        return;
      }
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      haptic('medium');
      notify('Файл с ссылками скачан');
    } catch (e: any) {
      // Запасной путь: JSON в буфер обмена.
      try {
        if (fetchedText) {
          await copyText(fetchedText);
          notify('JSON в буфере обмена — вставьте его в файл или заметку');
        } else {
          throw new Error('x');
        }
      } catch {
        notify(e?.message || 'Не удалось экспортировать ссылки', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  const saveHwid = async () => {
    if (await update({ hwid: hwidDraft }, 'hwid', 'HWID сохранён')) setModal(null);
  };

  const toggleModem = async (value: boolean) => {
    if (modemBusy) return;
    // В стабильной сборке режим модема выключен и заблокирован на сервере;
    // в бете (RingFlavor.BETA) переключатель работает штатно.
    if (value && !isBetaClient()) {
      notify('Режим модема доступен в Ring Team Beta', 'warn');
      return;
    }
    setModemBusy(true);
    try {
      const st = await api.modemToggle(value);
      applyModem(st);
      saveLocalModem(st);
      haptic('medium');
      notify(st.enabled
        ? 'Режим модема включён — проверки идут с этого устройства'
        : 'Режим модема выключен: проверки идут на сервере');
      syncNativeModem(st.enabled);
    } catch (e: any) {
      const msg = String(e?.message || '');
      const local: ModemState = {
        enabled: false,
        checks_done: modem?.checks_done ?? 0,
        checks_ok: modem?.checks_ok ?? 0,
        last_seen: modem?.last_seen ?? null,
        devices_online: modem?.devices_online ?? 0,
        available: false,
        blocked: modem?.blocked,
      };
      if (!isNetError(e)) {
        // Авторизация или старый сервер: честная причина, без фальшивого включения.
        applyModem({ ...local, enabled: false, available: false });
        notify(modemErrorText(e), 'warn');
      } else if (value && isBetaClient()) {
        // Старый сервер без /modem — локальное включение (только бета).
        const on: ModemState = { ...local, enabled: true, available: true, blocked: false };
        applyModem(on);
        saveLocalModem(on);
        syncNativeModem(true);
        notify('Режим модема включён (локально) — сервер старой версии', 'warn');
      } else {
        applyModem(local);
        notify(value ? 'Не удалось изменить режим модема' : 'Режим модема выключен', 'warn');
      }
      haptic('medium');
    } finally {
      setModemBusy(false);
    }
  };

  const chooseMode = async (mode: string) => {
    if (await update({ emulation_mode: mode }, 'mode', 'Режим эмуляции сохранён')) setModal(null);
  };

  const chooseJsonMode = async (mode: string) => {
    if (await update({ json_mode: mode }, 'json', 'Режим JSON сохранён')) setModal(null);
  };

  const chooseCrypt5 = async (server: string) => {
    if (await update({ crypt5_server: server }, 'crypt5', 'Сервер crypt5 сохранён')) setModal(null);
  };

  const changeSort = async (value: string) => {
    if (!settings || value === sortDraft || saving === 'sort') return;
    const previous = sortDraft;
    setSortDraft(value);
    haptic();
    const ok = await update({ sort: value }, 'sort', 'Сортировка сохранена');
    if (!ok) setSortDraft(previous);
  };

  const buildProxyPayload = (): { payload?: Record<string, unknown>; error?: string } => {
    if (proxyMode === 'none') {
      return { payload: { mode: 'none' } };
    }
    if (proxyMode === 'shared') {
      if (!sharedProxyId) {
        return { error: 'Выберите общий прокси из списка' };
      }
      return { payload: { mode: 'shared', id: Number(sharedProxyId) } };
    }
    const existingCustom = settings?.proxy.mode === 'custom';
    const host = proxyHost.trim();
    const portText = proxyPort.trim();
    // Адрес своего прокси виден в форме: пустые поля означают «не менять».
    if (!existingCustom || host || portText) {
      if (!host) {
        return { error: 'Укажите host прокси' };
      }
      if (!portText) {
        return { error: 'Укажите порт прокси' };
      }
    }
    const port = portText ? Number(portText) : null;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      return { error: 'Порт должен быть от 1 до 65535' };
    }
    const payload: Record<string, unknown> = {
      mode: 'custom',
      type: proxyType,
      username: proxyUsername.trim(),
    };
    if (host) payload.host = host;
    if (port !== null) payload.port = port;
    if (proxyPassword) payload.password = proxyPassword;
    return { payload };
  };

  const saveProxy = async () => {
    const built = buildProxyPayload();
    if (!built.payload) {
      setFormError(built.error || 'Проверьте настройки прокси');
      return;
    }
    if (await update({ proxy: built.payload }, 'proxy', 'Прокси сохранён')) setModal(null);
  };

  const pingProxy = async () => {
    if (proxyPing.status === 'checking') return;
    const built = buildProxyPayload();
    if (!built.payload) {
      setFormError(built.error || 'Проверьте настройки прокси');
      return;
    }
    setFormError('');
    const seq = ++proxyPingSeq.current;
    setProxyPing({ status: 'checking' });
    try {
      const result = await api.pingProxy(built.payload);
      if (seq !== proxyPingSeq.current) return;
      if (result.ok) {
        haptic('light');
        setProxyPing({
          status: 'ok',
          message:
            result.latency_ms != null
              ? `Работает · ${result.latency_ms} мс`
              : 'Работает',
        });
      } else {
        const message = result.error || 'Прокси не работает';
        setProxyPing({ status: 'fail', message });
        notify(message, 'error');
      }
    } catch (e: any) {
      if (seq !== proxyPingSeq.current) return;
      const message = e?.message || 'Не удалось проверить прокси';
      setProxyPing({ status: 'fail', message });
      notify(message, 'error');
    }
  };

  const saveDevice = async () => {
    if (!deviceDraft.manufacturer?.trim() && !deviceDraft.model?.trim()) {
      setFormError('Укажите производителя или модель устройства');
      return;
    }
    const payload: Record<string, unknown> = {};
    for (const field of DEVICE_FIELDS) {
      const value = (deviceDraft[field.key] || '').trim();
      payload[field.key] = value || null;
    }
    if (await update({ device: payload }, 'device', 'Устройство сохранено')) setModal(null);
  };

  const applyDevicePreset = async (presetId: string) => {
    if (await update({ device: { preset: presetId } }, 'device', 'Устройство обновлено')) {
      setModal(null);
    }
  };

  const applyDeviceSearchResult = (result: DeviceSearchResult) => {
    setDeviceDraft((current) => ({
      ...current,
      manufacturer: result.brand || result.marketing || '',
      brand: result.brand || '',
      model: result.model || '',
      product: result.device || '',
      os: 'Android',
      os_version: '16',
      sdk: '36',
    }));
    haptic('light');
  };

  const deviceResultLabel = (result: DeviceSearchResult) => {
    const base = result.marketing || result.model;
    if (result.brand && !base.toLowerCase().includes(result.brand.toLowerCase())) {
      return `${result.brand} ${base}`;
    }
    return base;
  };

  const askReset = () => {
    setModal(null);
    setConfirm({
      kind: 'reset',
      title: 'Сбросить настройки?',
      description:
        'Будут сброшены HWID, режим эмуляции, прокси, сервер crypt5, фейковое устройство и режим JSON. API-ключ и уведомления останутся.',
      label: 'Сбросить',
    });
  };

  const openAppCode = () => {
    setModal('apps');
    setLinkCode('');
    setCodeError('');
    setLinkLeft(0);
    setAppsBusy('code');
    api
      .appCode()
      .then((data) => {
        setLinkCode(data.code);
        setLinkLeft(data.expires_in || 900);
      })
      .catch((e: any) => setCodeError(e?.message || 'Не удалось получить код'))
      .finally(() => setAppsBusy(''));
  };

  const askRevokeApp = (app: AppDevice) => {
    setConfirm({
      kind: 'app',
      title: 'Отвязать приложение?',
      description: `«${app.name}» потеряет доступ к аккаунту. Чтобы вернуть доступ, привяжите его заново по новому коду.`,
      label: 'Отвязать',
    });
    setAppsBusy(`revoke:${app.id}`);
  };

  const revokeApp = async () => {
    const deviceId = appsBusy.split(':')[1] || '';
    if (!deviceId) return;
    setAppsBusy(`revoke:${deviceId}`);
    try {
      const data = await api.appRevoke(deviceId);
      setApps(data.apps || []);
      notifications.show({ message: 'Приложение отвязано', color: 'cyan' });
    } catch (e: any) {
      notifications.show({ message: e?.message || 'Не удалось отвязать приложение', color: 'red' });
    } finally {
      setAppsBusy('');
    }
  };

  const askRegenKey = () => {
    setConfirm({
      kind: 'regen',
      title: 'Обновить API-ключ?',
      description:
        'Старый ключ перестанет работать. Все внешние интеграции нужно будет настроить с новым ключом.',
      label: 'Обновить ключ',
    });
  };

  const askClearDevice = () => {
    setModal(null);
    setConfirm({
      kind: 'device',
      title: 'Сбросить устройство?',
      description: 'Запросы за ключами снова будут использовать базовый User-Agent.',
      label: 'Сбросить устройство',
    });
  };

  const runConfirm = async () => {
    if (!confirm) return;
    const current = confirm;
    setConfirm(null);
    if (current.kind === 'reset') {
      await update({ action: 'reset' }, 'reset', 'Настройки сброшены');
    } else if (current.kind === 'regen') {
      const ok = await update({ action: 'regenerate_api_key' }, 'regen', 'API-ключ обновлён');
      if (ok) setShowKey(true);
    } else if (current.kind === 'device') {
      await update({ device: { clear: true } }, 'device', 'Устройство сброшено');
    } else {
      await revokeApp();
    }
  };

  const toggleNotification = async (kind: 'news' | 'devices', value: boolean) => {
    if (!settings) return;
    setSettings({
      ...settings,
      [kind === 'news' ? 'newsnotify' : 'devnotify']: value,
      notifications: { ...settings.notifications, [kind]: value },
    });
    const ok = await update(
      { notifications: { [kind]: value } },
      'notify-' + kind,
      kind === 'news' ? 'Новости обновлены' : 'Уведомления об устройствах обновлены',
    );
    if (!ok) await load();
  };

  if (loading) {
    return (
      <Stack gap="lg">
        <Stack gap={8}>
          <Skeleton height={10} width={70} radius="xl" />
          <Skeleton height={26} width={160} radius="md" />
        </Stack>
        <Skeleton height={250} radius="xl" />
        <Skeleton height={280} radius="lg" />
        <Skeleton height={220} radius="lg" />
        {netStatus ? <Text size="sm" c="dimmed" ta="center" mt="sm">{netStatus}</Text> : null}
      </Stack>
    );
  }

  const apiDocsUrl = serverBaseUrl() + '/docs';
  const initial = (firstName || 'R').trim().charAt(0).toUpperCase() || 'R';
  const trafficPercent =
    stats && stats.total_traffic_limit > 0
      ? Math.min(100, Math.round((stats.total_traffic_used / stats.total_traffic_limit) * 100))
      : 0;
  const trafficTone = trafficPercent >= 90 ? ' is-danger' : trafficPercent >= 70 ? ' is-warning' : '';
  const hasTrafficData = !!stats && (stats.total_traffic_limit > 0 || stats.total_traffic_used > 0);

  const crypt5Label =
    (settings?.crypt5_servers ?? []).find((item) => item.id === settings?.crypt5_server)?.label ||
    settings?.crypt5_server ||
    '—';
  const emulationLabel =
    (settings?.emulation_modes ?? []).find((item) => item.id === settings?.emulation_mode)?.label ||
    'Средний';
  const jsonLabel = JSON_LABELS[settings?.json_mode || 'auto'] || settings?.json_mode || '—';
  const proxyLabel = settings?.proxy?.label || 'отключен';
  const proxyEnabled = settings?.proxy.mode !== 'none';
  const deviceLabel = settings?.device?.label || 'не настроено';
  const deviceConfigured = Boolean(settings?.device.configured);

  const isPresetActive = (preset: MiniAppSettings['device']['presets'][number]) =>
    !!settings &&
    settings.device.model === preset.model &&
    settings.device.os === preset.os &&
    settings.device.os_version === preset.os_version;

  return (
    <Stack gap="lg" className="settings-page ring-fade-in">
      {netStatus ? <div className="app-empty">{netStatus}</div> : null}
      <PageHeading eyebrow="Ваш аккаунт" title="Профиль" description="Всё настроено под вас." actions={<span className="studio-heading-icon"><IconUserCircle size={23} stroke={1.5} /></span>} />

      <section className="profile-hero">
        <div className="profile-hero-head">
          <div className="profile-avatar-shell">
            <div className="profile-avatar">
              <span>{initial}</span>
              {photoUrl && !avatarFailed && (
                <img
                  src={photoUrl}
                  alt=""
                  className="profile-avatar-img"
                  onError={() => setAvatarFailed(true)}
                />
              )}
            </div>
            <span className="profile-avatar-badge">
              <IconBrandTelegram size={11} />
            </span>
          </div>

          <div className="profile-identity">
            <h2 className="profile-name">{firstName || 'Пользователь'}</h2>
            <p className="profile-handle">
              {username ? `@${username}` : 'Telegram-аккаунт'}
            </p>
            <button
              type="button"
              className="profile-id-chip"
              onClick={() => copy(String(userId), 'ID скопирован')}
            >
              <IconHash size={11} />
              <span>ID {userId}</span>
              <IconCopy size={11} />
            </button>
          </div>
        </div>

        <div className="profile-stats">
          <div className="profile-stat-tile">
            <span className="profile-stat-top">
              <IconLink size={13} />
              <span className="profile-stat-value">{stats?.links_count ?? '—'}</span>
            </span>
            <span className="profile-stat-label">Ссылки</span>
          </div>
          <div className="profile-stat-tile">
            <span className="profile-stat-top">
              <IconChecklist size={13} />
              <span className="profile-stat-value">{stats?.active_subscriptions ?? '—'}</span>
            </span>
            <span className="profile-stat-label">Активные</span>
          </div>
          <div className="profile-stat-tile">
            <span className="profile-stat-top">
              <IconDevices size={13} />
              <span className="profile-stat-value">{stats?.total_devices ?? '—'}</span>
            </span>
            <span className="profile-stat-label">Устройства</span>
          </div>
        </div>

        {hasTrafficData && (
          <div className="profile-traffic">
            <div className="profile-traffic-head">
              <span className="profile-traffic-label">Трафик</span>
              <span className="profile-traffic-value">
                {formatTraffic(stats.total_traffic_used, stats.total_traffic_limit)}
              </span>
            </div>
            {stats.total_traffic_limit > 0 ? (
              <>
                <div className="profile-traffic-bar">
                  <span
                    className={`profile-traffic-fill${trafficTone}`}
                    style={{ width: `${trafficPercent}%` }}
                  />
                </div>
                <div className="profile-traffic-foot">
                  <span>{trafficPercent}% использовано</span>
                  <span>
                    {formatBytes(
                      Math.max(0, stats.total_traffic_limit - stats.total_traffic_used),
                    )}{' '}
                    свободно
                  </span>
                </div>
              </>
            ) : (
              <div className="profile-traffic-foot">
                <span>Без ограничений</span>
              </div>
            )}
          </div>
        )}
      </section>

      <Section title="Подключение">
        <div className="settings-card">
          <SettingRow
            icon={<IconNetwork size={17} />}
            tone="cyan"
            title="Прокси"
            subtitle={proxyLabel}
            dot={proxyEnabled}
            onClick={() => openModal('proxy')}
          />
          <SettingRow
            icon={<IconDeviceMobile size={17} />}
            tone="violet"
            title="Фейковое устройство"
            subtitle={deviceLabel}
            dot={deviceConfigured}
            onClick={() => openModal('device')}
          />
          <SettingRow
            icon={<IconFingerprint size={17} />}
            tone="indigo"
            title="HWID"
            subtitle={settings?.hwid || 'Автоматически'}
            onClick={() => openModal('hwid')}
          />
          <SettingRow
            icon={<IconServer size={17} />}
            tone="blue"
            title="Режим эмуляции"
            subtitle={emulationLabel}
            onClick={() => openModal('mode')}
          />
        </div>
      </Section>

      <Section title="Обработка ключей">
        <div className="settings-card">
          <SettingRow
            icon={<IconBraces size={17} />}
            tone="amber"
            title="JSON-ключи"
            subtitle={jsonLabel}
            onClick={() => openModal('json')}
          />
          <SettingRow
            icon={<IconServer size={17} />}
            tone="green"
            title="Сервер crypt5"
            subtitle={crypt5Label}
            onClick={() => openModal('crypt5')}
          />
        </div>
      </Section>

      <Section title="Ссылки">
        <div className="settings-card">
          <div className="settings-sort-block">
            <div className="settings-sort-head">
              <span className="set-icon is-amber">
                <IconSortAscending size={17} />
              </span>
              <span className="set-copy">
                <span className="set-title">Сортировка подписок</span>
                <span className="set-sub">Порядок карточек на главной</span>
              </span>
              {saving === 'sort' && <Loader size={15} color="cyan" />}
            </div>
            <div className="sort-chips" role="group" aria-label="Сортировка подписок">
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`sort-chip${sortDraft === option.value ? ' is-active' : ''}`}
                  aria-pressed={sortDraft === option.value}
                  onClick={() => changeSort(option.value)}
                  disabled={saving === 'sort'}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <SettingRow
            icon={<IconDownload size={17} />}
            tone="green"
            title="Экспорт ссылок"
            subtitle={exporting ? 'Готовим файл…' : 'Все подписки одним JSON'}
            loading={exporting}
            onClick={handleExport}
          />
        </div>
      </Section>

      {/* Управление режимом модема — только в приложении; в веб-миниапе скрыто. */}
      {isAppClient() ? (
      <Section title="Режим модема">
        <div className="settings-card">
          <ToggleRow
            icon={<IconRouter size={17} />}
            tone="indigo"
            title={isBetaClient() ? 'Режим модема (бета)' : 'Режим модема'}
            subtitle={isBetaClient()
              ? 'Проверки идут с этого устройства — с любой сети'
              : 'Отключён в этой сборке · включается в Ring Team Beta'}
            checked={isBetaClient() ? (modem?.enabled ?? false) : false}
            onChange={toggleModem}
            busy={modemBusy}
            disabled={!isBetaClient()}
          />
          <div className="modem-meta">
            <span>Проверок: <b>{modem?.checks_done ?? 0}</b></span>
            <span>Рабочих: <b>{modem?.checks_ok ?? 0}</b></span>
            <span>На связи: <b>{modem?.devices_online ?? 0}</b></span>
          </div>
          {modemNet ? <div className="app-empty">{modemNet}</div> : null}

        </div>
      </Section>
      ) : null}

      <Section title="Уведомления">
        <div className="settings-card">
          <ToggleRow
            icon={<IconBell size={17} />}
            tone="amber"
            title="Новости сервиса"
            subtitle="Обновления и рассылки"
            checked={settings?.notifications?.news ?? settings?.newsnotify ?? true}
            onChange={(value) => toggleNotification('news', value)}
            busy={saving === 'notify-news'}
          />
          <ToggleRow
            icon={<IconDeviceMobile size={17} />}
            tone="violet"
            title="Новые устройства"
            subtitle="Подключения к вашим ссылкам"
            checked={settings?.notifications?.devices ?? settings?.devnotify ?? true}
            onChange={(value) => toggleNotification('devices', value)}
            busy={saving === 'notify-devices'}
          />
        </div>
      </Section>

      <Section title="API-доступ">
        <div className="settings-card">
          <div className="api-head">
            <span className="set-icon is-indigo">
              <IconKey size={17} />
            </span>
            <span className="set-copy">
              <span className="set-title">API-ключ</span>
              <span className="set-sub">Для внешних интеграций</span>
            </span>
            <span className="api-status">
              <span className="api-status-dot" />
              активен
            </span>
          </div>
          <div className="api-key-box">
            <code className={`api-key-value${showKey ? '' : ' is-hidden'}`}>
              {settings?.api_key
                ? showKey
                  ? settings.api_key
                  : maskKey(settings.api_key)
                : 'Загрузка…'}
            </code>
            <Tooltip label={showKey ? 'Скрыть' : 'Показать'} withArrow>
              <ActionIcon
                size={30}
                radius="md"
                variant="subtle"
                color="gray"
                onClick={() => setShowKey((value) => !value)}
                disabled={!settings?.api_key}
                aria-label={showKey ? 'Скрыть API-ключ' : 'Показать API-ключ'}
              >
                {showKey ? <IconEyeOff size={15} /> : <IconEye size={15} />}
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Скопировать" withArrow>
              <ActionIcon
                size={30}
                radius="md"
                variant="subtle"
                color="cyan"
                onClick={() => settings?.api_key && copy(settings.api_key, 'API-ключ скопирован')}
                disabled={!settings?.api_key}
                aria-label="Скопировать API-ключ"
              >
                <IconCopy size={15} />
              </ActionIcon>
            </Tooltip>
          </div>
          <div className="api-foot">
            <span className="api-hint">Не передавайте ключ третьим лицам</span>
            <button type="button" className="api-regen" onClick={askRegenKey}>
              <IconRefresh size={13} />
              Перевыпустить
            </button>
          </div>
        </div>
      </Section>

      {!isAppClient() ? (
      <Section title="Приложения">
        <div className="settings-card">
          <SettingRow
            icon={<IconDevices size={17} />}
            tone="indigo"
            title="Подключить приложение"
            subtitle="APK для Android или EXE для Windows"
            onClick={openAppCode}
            loading={appsBusy === 'code'}
          />
          {appsLoading ? (
            <div className="app-list">
              <Skeleton height={52} radius={12} />
            </div>
          ) : apps.length ? (
            <div className="app-list">
              {apps.map((app) => (
                <div key={app.id} className="app-row">
                  <span className="app-icon">
                    {app.platform === 'windows' ? (
                      <IconBrandWindows size={16} />
                    ) : (
                      <IconDeviceMobile size={16} />
                    )}
                  </span>
                  <span className="app-copy">
                    <span className="app-name">{app.name || 'Приложение'}</span>
                    <span className="app-meta">
                      {app.platform === 'windows' ? 'Windows' : 'Android'}
                      {app.seen ? ` · был(а) в сети ${formatDateTime(app.seen)}` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="app-revoke"
                    onClick={() => askRevokeApp(app)}
                    disabled={appsBusy === `revoke:${app.id}`}
                  >
                    Отвязать
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="app-empty">
              Ни одно приложение не привязано. Нажмите «Подключить приложение», чтобы получить код.
            </div>
          )}
        </div>
      </Section>
      ) : null}

      <Section title="Сервис">
        <div className="settings-card">
          <SettingRow
            icon={<IconBook size={17} />}
            tone="blue"
            title="API-документация"
            subtitle="Эндпоинты и примеры запросов"
            href={apiDocsUrl}
            external
          />
        </div>
      </Section>

      <Section title="Опасная зона" danger>
        <div className="settings-card settings-card--danger">
          <SettingRow
            icon={<IconTrash size={17} />}
            tone="red"
            title="Сбросить настройки"
            subtitle="HWID, прокси, устройство и JSON-ключи"
            onClick={askReset}
          />
        </div>
      </Section>

      {/* HWID */}
      <Modal
        opened={modal === 'hwid'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconFingerprint size={20} />}
            tone="indigo"
            title="HWID"
            subtitle="Идентификатор устройства в запросах"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <CurrentValue label="Сейчас" value={settings?.hwid || 'Автоматически'} />
          <TextInput
            label="Значение HWID"
            description="Пустое значение вернёт автоматический HWID."
            placeholder="Например: 4f3a…"
            value={hwidDraft}
            onChange={(event) => setHwidDraft(event.currentTarget.value)}
            autoFocus
            size="md"
            radius="md"
          />
          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
          <div className="set-modal-actions">
            <Button variant="light" color="gray" onClick={() => setModal(null)}>
              Отмена
            </Button>
            <Button onClick={saveHwid} loading={saving === 'hwid'} className="ring-gradient-btn">
              Сохранить
            </Button>
          </div>
        </Stack>
      </Modal>

      {/* Режим эмуляции */}
      <Modal
        opened={modal === 'mode'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconServer size={20} />}
            tone="blue"
            title="Режим эмуляции"
            subtitle="Как запрашивать ключи"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="sm">
          {(settings?.emulation_modes ?? []).map((mode) => (
            <ChoiceOption
              key={mode.id}
              active={settings?.emulation_mode === mode.id}
              title={mode.label}
              onClick={() => chooseMode(mode.id)}
              disabled={saving === 'mode'}
            />
          ))}
          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
        </Stack>
      </Modal>

      {/* JSON */}
      <Modal
        opened={modal === 'json'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconBraces size={20} />}
            tone="amber"
            title="JSON-ключи"
            subtitle="Как обрабатывать JSON-подписки"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="sm">
          <Text className="set-modal-desc">
            Выберите, что делать с подписками, которые приходят в формате JSON.
          </Text>
          {JSON_OPTIONS.map((option) => (
            <ChoiceOption
              key={option.value}
              active={settings?.json_mode === option.value}
              title={option.title}
              description={option.description}
              onClick={() => chooseJsonMode(option.value)}
              disabled={saving === 'json'}
            />
          ))}
          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
        </Stack>
      </Modal>

      {/* crypt5 */}
      <Modal
        opened={modal === 'crypt5'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconServer size={20} />}
            tone="green"
            title="Сервер crypt5"
            subtitle="Эмуляция Happ для расшифровки ссылок"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="sm">
          <Text className="set-modal-desc">
            С выбранного сервера выполняется эмуляция приложения Happ.
          </Text>
          <div className="choice-list">
            {(settings?.crypt5_servers ?? []).map((server) => (
              <ChoiceOption
                key={server.id}
                active={settings?.crypt5_server === server.id}
                title={server.label}
                onClick={() => chooseCrypt5(server.id)}
                disabled={saving === 'crypt5'}
              />
            ))}
          </div>
          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
        </Stack>
      </Modal>

      {/* Proxy */}
      <Modal
        opened={modal === 'proxy'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconNetwork size={20} />}
            tone="cyan"
            title="Прокси"
            subtitle="Маршрут запросов за ключами"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <div className="proxy-modes" role="group" aria-label="Режим прокси">
            {PROXY_MODES.map((mode) => {
              const ModeIcon = mode.icon;
              return (
                <button
                  key={mode.value}
                  type="button"
                  className={`proxy-mode${proxyMode === mode.value ? ' is-active' : ''}`}
                  aria-pressed={proxyMode === mode.value}
                  onClick={() => {
                    haptic();
                    setProxyMode(mode.value);
                  }}
                >
                  <ModeIcon size={18} stroke={1.7} />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>

          {proxyMode === 'shared' && (
            (settings?.shared_proxies ?? []).length ? (
              <Select
                label="Сервер"
                placeholder="Выберите прокси"
                value={sharedProxyId}
                onChange={setSharedProxyId}
                data={(settings?.shared_proxies ?? []).map((item) => ({
                  value: String(item.id),
                  label: `${item.name} · ${item.type.toUpperCase()}`,
                }))}
                allowDeselect={false}
                size="md"
                radius="md"
              />
            ) : (
              <div className="settings-empty">
                Общие прокси пока не добавлены администратором.
              </div>
            )
          )}

          {proxyMode === 'custom' && (
            <>
              <div>
                <span className="set-field-label">Тип</span>
                <div className="segmented" role="group" aria-label="Тип прокси">
                  <button
                    type="button"
                    className={proxyType === 'socks5' ? 'is-active' : ''}
                    aria-pressed={proxyType === 'socks5'}
                    onClick={() => setProxyType('socks5')}
                  >
                    SOCKS5
                  </button>
                  <button
                    type="button"
                    className={proxyType === 'http' ? 'is-active' : ''}
                    aria-pressed={proxyType === 'http'}
                    onClick={() => setProxyType('http')}
                  >
                    HTTP
                  </button>
                </div>
              </div>
              <Group className="proxy-address-grid" align="flex-start">
                <TextInput
                  label="Host"
                  placeholder="127.0.0.1"
                  value={proxyHost}
                  onChange={(event) => setProxyHost(event.currentTarget.value)}
                  size="md"
                  radius="md"
                />
                <TextInput
                  label="Порт"
                  placeholder="1080"
                  value={proxyPort}
                  onChange={(event) =>
                    setProxyPort(event.currentTarget.value.replace(/[^0-9]/g, ''))
                  }
                  inputMode="numeric"
                  size="md"
                  radius="md"
                />
              </Group>
              <TextInput
                label="Логин"
                placeholder="Необязательно"
                value={proxyUsername}
                onChange={(event) => setProxyUsername(event.currentTarget.value)}
                size="md"
                radius="md"
              />
              <TextInput
                label="Пароль"
                type="password"
                placeholder={
                  settings?.proxy.has_password ? 'Не менять' : 'Необязательно'
                }
                value={proxyPassword}
                onChange={(event) => setProxyPassword(event.currentTarget.value)}
                size="md"
                radius="md"
              />
            </>
          )}

          {proxyMode !== 'none' && (
            <Button
              variant="light"
              color={
                proxyPing.status === 'ok'
                  ? 'teal'
                  : proxyPing.status === 'fail'
                    ? 'red'
                    : 'cyan'
              }
              leftSection={
                proxyPing.status === 'ok' ? (
                  <IconCheck size={17} />
                ) : proxyPing.status === 'fail' ? (
                  <IconAlertTriangle size={17} />
                ) : (
                  <IconActivity size={17} />
                )
              }
              onClick={pingProxy}
              loading={proxyPing.status === 'checking'}
              disabled={proxyMode === 'shared' && !sharedProxyId}
              fullWidth
            >
              {proxyPing.status === 'ok'
                ? proxyPing.message
                : proxyPing.status === 'fail'
                  ? 'Прокси не работает'
                  : 'Проверить прокси'}
            </Button>
          )}

          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
          <div className="set-modal-actions">
            <Button variant="light" color="gray" onClick={() => setModal(null)}>
              Отмена
            </Button>
            <Button
              onClick={saveProxy}
              loading={saving === 'proxy'}
              className="ring-gradient-btn"
            >
              Сохранить
            </Button>
          </div>
        </Stack>
      </Modal>

      {/* Device */}
      <Modal
        opened={modal === 'device'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconDeviceMobile size={20} />}
            tone="violet"
            title="Фейковое устройство"
            subtitle="Подмена параметров Android"
          />
        }
        centered
        radius="lg"
        size="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <CurrentValue label="Сейчас" value={deviceLabel} />

          <div>
            <div className="set-field-label">Готовые пресеты</div>
            <div className="preset-grid">
              {(settings?.device?.presets ?? []).map((preset) => {
                const active = isPresetActive(preset);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-card${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => applyDevicePreset(preset.id)}
                    disabled={saving === 'device'}
                  >
                    <span className={`preset-icon${active ? ' is-active' : ''}`}>
                      <IconDeviceMobile size={16} />
                    </span>
                    <span className="preset-copy">
                      <span className="preset-name">{preset.label}</span>
                      <span className="preset-meta">
                        {preset.model} · Android {preset.os_version}
                      </span>
                    </span>
                    {active && (
                      <span className="preset-check">
                        <IconCheck size={11} stroke={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="set-field-label">Поиск по базе Google Play</div>
            <TextInput
              placeholder="Например, Pixel 7 или Galaxy A54"
              leftSection={<IconSearch size={16} stroke={1.7} />}
              value={deviceQuery}
              onChange={(event) => setDeviceQuery(event.currentTarget.value)}
              size="sm"
              radius="md"
              rightSection={
                deviceSearching ? (
                  <Loader size={14} color="violet" />
                ) : deviceQuery ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    color="gray"
                    aria-label="Очистить поиск"
                    onClick={() => setDeviceQuery('')}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                ) : null
              }
            />
            {deviceResults.length > 0 && (
              <div className="device-results">
                {deviceResults.map((result, index) => (
                  <button
                    key={`${result.brand}-${result.model}-${index}`}
                    type="button"
                    className="device-result"
                    onClick={() => applyDeviceSearchResult(result)}
                  >
                    <span className="device-result-icon">
                      <IconDeviceMobile size={15} />
                    </span>
                    <span className="device-result-copy">
                      <span className="device-result-name">{deviceResultLabel(result)}</span>
                      <span className="device-result-meta">
                        {result.model}
                        {result.device ? ` · ${result.device}` : ''}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {!deviceSearching &&
              deviceQuery.trim().length >= 2 &&
              deviceResults.length === 0 &&
              !deviceSearchError && (
                <div className="settings-empty">Ничего не найдено — уточните модель</div>
              )}
            {deviceSearchError && (
              <Alert color="red" variant="light" radius="md" mt={8}>
                {deviceSearchError}
              </Alert>
            )}
          </div>

          <div className="set-modal-label">Свои параметры</div>
          <div className="device-form">
            {DEVICE_FIELDS.map((field) => (
              <TextInput
                key={field.key}
                label={field.label}
                placeholder={field.placeholder}
                value={deviceDraft[field.key] || ''}
                onChange={(event) =>
                  setDeviceDraft((current) => ({
                    ...current,
                    [field.key]: event.currentTarget.value,
                  }))
                }
                size="sm"
                radius="md"
              />
            ))}
          </div>

          {formError && <Alert color="red" variant="light" radius="md">{formError}</Alert>}
          <div className="set-modal-actions set-modal-actions--between">
            <Button
              variant="subtle"
              color="red"
              onClick={askClearDevice}
              loading={saving === 'device'}
            >
              Сбросить
            </Button>
            <Group gap="xs" wrap="nowrap">
              <Button variant="light" color="gray" onClick={() => setModal(null)}>
                Отмена
              </Button>
              <Button
                onClick={saveDevice}
                loading={saving === 'device'}
                className="ring-gradient-btn"
              >
                Сохранить
              </Button>
            </Group>
          </div>
        </Stack>
      </Modal>

      {/* Подключение приложения */}
      <Modal
        opened={modal === 'apps'}
        onClose={() => setModal(null)}
        title={
          <ModalHeading
            icon={<IconDevices size={20} />}
            tone="indigo"
            title="Подключение приложения"
            subtitle="Введите код в приложении Ring Team"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          {codeError ? (
            <Alert color="red" variant="light" radius="md">{codeError}</Alert>
          ) : (
            <>
              <div className="app-code">
                <span className="app-code-value">
                  {linkCode || (appsBusy === 'code' ? '••••-••••' : '—')}
                </span>
                <span className="app-code-hint">
                  {linkLeft > 0
                    ? `Код действует ещё ${Math.floor(linkLeft / 60)}:${String(linkLeft % 60).padStart(2, '0')}`
                    : 'Код одноразовый'}
                </span>
              </div>
              <div className="app-steps">
                <span className="app-step">1. Откройте Ring Team на телефоне или ПК</span>
                <span className="app-step">2. Нажмите «Привязать по коду»</span>
                <span className="app-step">3. Введите код — доступ откроется сразу</span>
              </div>
            </>
          )}
          <div className="set-modal-actions">
            <Button variant="light" color="gray" onClick={() => setModal(null)}>
              Закрыть
            </Button>
            <Button
              color="cyan"
              leftSection={<IconCopy size={15} />}
              disabled={!linkCode}
              onClick={() => linkCode && copy(linkCode, 'Код скопирован')}
            >
              Скопировать код
            </Button>
            <Button variant="subtle" color="cyan" onClick={openAppCode} loading={appsBusy === 'code'}>
              Новый код
            </Button>
          </div>
        </Stack>
      </Modal>

      {/* Confirmation */}
      <Modal
        opened={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={
          <ModalHeading
            icon={<IconAlertTriangle size={20} />}
            tone="red"
            title={confirm?.title || 'Подтвердите действие'}
            subtitle="Это действие нельзя отменить"
          />
        }
        centered
        radius="lg"
        classNames={MODAL_CLASS_NAMES}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <Text className="set-modal-desc">{confirm?.description}</Text>
          <div className="set-modal-actions">
            <Button variant="light" color="gray" onClick={() => setConfirm(null)}>
              Отмена
            </Button>
            <Button color="red" onClick={runConfirm} loading={Boolean(saving)}>
              {confirm?.label}
            </Button>
          </div>
        </Stack>
      </Modal>
    </Stack>
  );
}
