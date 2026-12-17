import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  NumberInput,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconActivity,
  IconAlertCircle,
  IconArrowLeft,
  IconArrowsRightLeft,
  IconCalendar,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconCloud,
  IconCopy,
  IconDeviceFloppy,
  IconDeviceMobile,
  IconDevices,
  IconDots,
  IconExternalLink,
  IconKey,
  IconMessage,
  IconPencil,
  IconPlus,
  IconQuestionMark,
  IconRefresh,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { api, LinkDetail } from '@/api/client';
import { ResizableTextarea } from '@/components/ui/resizable-textarea';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDate } from '@/utils/date';
import { formatTraffic } from '@/utils/format';

interface Props {
  code: string;
  onBack: () => void;
  onNavigationStateChange: (state: { dirty: boolean; saving: boolean }) => void;
}

interface KeyItem {
  value: string;
  enabled: boolean;
  name?: string;
}

interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel: string;
  color: 'red' | 'cyan' | 'yellow';
  action: () => void;
}

type EditorSection = 'general' | 'content' | 'access' | 'faq' | 'devices';

const OFF_PREFIX = '!OFF!';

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
    autoClose: 2400,
    withCloseButton: false,
  });
}

async function copyToClipboard(text: string) {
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

function keyPreview(value: string) {
  const clean = value.trim();
  if (!clean) return 'Нажмите, чтобы ввести ключ';
  return clean.length > 64 ? `${clean.slice(0, 61)}…` : clean;
}

function normalizeKeys(data: LinkDetail): KeyItem[] {
  if (data.key_items?.length) {
    return data.key_items.map((item) => ({
      value: item.value,
      enabled: item.enabled !== false,
      name: item.name || '',
    }));
  }
  return (data.keys || []).map((value) => ({
    value: value.startsWith(OFF_PREFIX) ? value.slice(OFF_PREFIX.length) : value,
    enabled: !value.startsWith(OFF_PREFIX),
    name: '',
  }));
}

function SectionHeader({
  icon,
  title,
  description,
  right,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  right?: ReactNode;
}) {
  return (
    <div className="edit-section-head">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
        <span className="edit-section-icon">{icon}</span>
        <div style={{ minWidth: 0 }}>
          <div className="edit-section-title">{title}</div>
          {description ? <div className="edit-section-sub">{description}</div> : null}
        </div>
      </div>
      {right}
    </div>
  );
}

function EmptyState({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="edit-empty">
      <span className="edit-empty-icon">{icon}</span>
      <Text size="sm" fw={600}>
        {title}
      </Text>
      <Text size="xs" c="dimmed">
        {description}
      </Text>
    </div>
  );
}

export function EditPage({ code, onBack, onNavigationStateChange }: Props) {
  const [link, setLink] = useState<LinkDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [section, setSection] = useState<EditorSection>('general');
  const [title, setTitle] = useState('');
  const [announce, setAnnounce] = useState('');
  const [announceUrl, setAnnounceUrl] = useState('');
  const [supportUrl, setSupportUrl] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [keyItems, setKeyItems] = useState<KeyItem[]>([]);
  const [newKeys, setNewKeys] = useState('');
  const [editingKey, setEditingKey] = useState<number | null>(null);
  const [sourceItems, setSourceItems] = useState<string[]>([]);
  const [newSource, setNewSource] = useState('');
  const [deviceLimit, setDeviceLimit] = useState<number | string>(0);
  const [updateInterval, setUpdateInterval] = useState<number | string>(0);
  const [expiresAt, setExpiresAt] = useState('');
  const [faqOn, setFaqOn] = useState(false);
  const [faqItems, setFaqItems] = useState<Array<{ q: string; a: string; on: boolean }>>([]);
  const [trafficUsed, setTrafficUsed] = useState('');
  const [trafficTotal, setTrafficTotal] = useState('');
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferId, setTransferId] = useState('');
  const [transferring, setTransferring] = useState(false);

  useEffect(() => {
    onNavigationStateChange({ dirty, saving });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    if (dirty || saving) {
      window.addEventListener('beforeunload', beforeUnload);
      window.Telegram?.WebApp?.enableClosingConfirmation?.();
    }
    return () => {
      onNavigationStateChange({ dirty: false, saving: false });
      window.removeEventListener('beforeunload', beforeUnload);
      window.Telegram?.WebApp?.disableClosingConfirmation?.();
    };
  }, [dirty, saving, onNavigationStateChange]);

  const loadLink = async (showLoader = true) => {
    if (showLoader) setLoading(true);
    try {
      const data = await api.linkDetail(code);
      setLink(data);
      setTitle(data.title || '');
      setAnnounce(data.announce || '');
      setAnnounceUrl(data.announce_url || '');
      setSupportUrl(data.support_url || '');
      setProfileUrl(data.profile_web_page_url || '');
      setKeyItems(normalizeKeys(data));
      setNewKeys('');
      setEditingKey(null);
      setSourceItems(data.sources || []);
      setNewSource('');
      setDeviceLimit(data.device_limit || 0);
      setUpdateInterval(data.update_interval || 0);
      setExpiresAt(data.expires_at ? formatDate(data.expires_at) : '');
      setFaqOn(Boolean(data.faq?.on));
      setFaqItems((data.faq?.items || []).map((item) => ({ ...item })));
      setTrafficUsed(data.traffic_override?.used != null ? String(data.traffic_override.used) : '');
      setTrafficTotal(data.traffic_override?.total != null ? String(data.traffic_override.total) : '');
      setError('');
      setDirty(false);
    } catch (e: any) {
      setError(e?.message || 'Не удалось загрузить ссылку');
    } finally {
      if (showLoader) setLoading(false);
    }
  };

  useEffect(() => {
    loadLink();
  }, [code]);

  const touch = () => setDirty(true);

  const publicUrl = link?.url || `${window.location.origin}/sub/${code}`;
  const urlPath = link ? `/sub/${link.code}` : '';

  const copyText = async (text: string, message: string) => {
    try {
      await copyToClipboard(text);
      haptic();
      notify(message);
    } catch {
      notify('Не удалось скопировать', 'red');
    }
  };

  const handleSave = async () => {
    if (!link || saving) return;
    setSaving(true);
    setError('');
    try {
      const payload: any = { title: title.trim() || 'sub' };
      if (link.kind === 'static') {
        payload.keys = keyItems
          .filter((item) => item.value.trim())
          .map((item) => {
            const entry: { value: string; enabled: boolean; name?: string } = {
              value: item.value.trim(),
              enabled: item.enabled,
            };
            if (item.name?.trim()) entry.name = item.name.trim();
            return entry;
          });
      }
      if (link.kind === 'proxy') {
        const nextSources = sourceItems.map((value) => value.trim()).filter(Boolean);
        const currentSources = link.sources || [];
        const changed =
          nextSources.length !== currentSources.length ||
          nextSources.some((value, index) => value !== currentSources[index]);
        if (changed) payload.sources = nextSources;
      }
      payload.announce = announce.trim() || null;
      payload.announce_url = announceUrl.trim() || null;
      payload.support_url = supportUrl.trim() || null;
      payload.profile_web_page_url = profileUrl.trim() || null;
      payload.device_limit = Math.max(0, Number(deviceLimit) || 0);
      payload.update_interval = Number(updateInterval) > 0 ? Number(updateInterval) : null;
      payload.expires_at = expiresAt.trim() || null;
      payload.page = {
        faq: {
          on: faqOn,
          items: faqItems
            .filter((item) => item.q.trim() && item.a.trim())
            .map((item) => ({ q: item.q.trim(), a: item.a.trim(), on: item.on })),
        },
      };
      const used = trafficUsed.trim();
      const total = trafficTotal.trim();
      payload.traffic_override = used || total ? { used: used || null, total: total || null } : null;

      await api.updateLink(code, payload);
      await loadLink(false);
      notify('Изменения сохранены');
      haptic('medium');
    } catch (e: any) {
      const message = e?.message || 'Не удалось сохранить изменения';
      setError(message);
      notify(message, 'red');
    } finally {
      setSaving(false);
    }
  };

  const performDelete = async () => {
    try {
      await api.deleteLink(code);
      notify('Ссылка удалена');
      onBack();
    } catch (e: any) {
      notify(e?.message || 'Не удалось удалить ссылку', 'red');
    }
  };

  const requestDelete = () => {
    setConfirmRequest({
      title: 'Удалить ссылку?',
      description: 'Ссылка, ключи и все настройки будут удалены без возможности восстановления.',
      confirmLabel: 'Удалить',
      color: 'red',
      action: performDelete,
    });
  };

  const performCopy = async () => {
    try {
      const res = await api.copyLink(code);
      notify(`Создана копия: ${res.new_code}`);
      onBack();
    } catch (e: any) {
      notify(e?.message || 'Не удалось создать копию', 'red');
    }
  };

  const handleCopy = () => {
    if (dirty) {
      setConfirmRequest({
        title: 'Создать копию?',
        description: 'Будет скопирована последняя сохранённая версия. Несохранённые изменения в копию не попадут.',
        confirmLabel: 'Создать копию',
        color: 'cyan',
        action: performCopy,
      });
      return;
    }
    performCopy();
  };

  const performTransfer = async () => {
    const rid = parseInt(transferId.trim(), 10);
    if (!rid || rid <= 0) {
      notify('Введите корректный Telegram ID', 'red');
      return;
    }
    setTransferring(true);
    try {
      await api.transferLink(code, rid);
      setTransferOpen(false);
      notify('Ссылка передана');
      onBack();
    } catch (e: any) {
      notify(e?.message || 'Не удалось передать ссылку', 'red');
    } finally {
      setTransferring(false);
    }
  };

  const openTransfer = () => {
    if (dirty) {
      notify('Сначала сохраните изменения', 'red');
      return;
    }
    setTransferId('');
    setTransferOpen(true);
  };

  const performRefreshKeys = async () => {
    setRefreshing(true);
    try {
      await api.refreshLink(code);
      await loadLink(false);
      notify('Ключи обновлены');
    } catch (e: any) {
      notify(e?.message || 'Не удалось обновить ключи', 'red');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshKeys = () => {
    if (dirty) {
      setConfirmRequest({
        title: 'Обновить ключи?',
        description: 'Ключи будут получены заново. Несохранённые изменения будут потеряны.',
        confirmLabel: 'Обновить',
        color: 'yellow',
        action: performRefreshKeys,
      });
      return;
    }
    performRefreshKeys();
  };

  const handleBack = () => {
    if (saving) return;
    if (!dirty) {
      onBack();
      return;
    }
    setConfirmRequest({
      title: 'Выйти без сохранения?',
      description: 'Внесённые изменения не сохранятся.',
      confirmLabel: 'Выйти',
      color: 'red',
      action: onBack,
    });
  };

  const performBlockDevice = async (hwid: string, blocked: boolean) => {
    setDeviceBusy(hwid);
    try {
      await api.updateLink(code, { devices: [{ hwid, blocked }] });
      await loadLink(false);
    } catch (e: any) {
      notify(e?.message || 'Не удалось изменить устройство', 'red');
    } finally {
      setDeviceBusy(null);
    }
  };

  const handleBlockDevice = (hwid: string, blocked: boolean) => {
    if (dirty) {
      setConfirmRequest({
        title: blocked ? 'Заблокировать устройство?' : 'Разблокировать устройство?',
        description: 'Устройства сохраняются сразу. Несохранённые изменения будут потеряны.',
        confirmLabel: 'Продолжить',
        color: 'yellow',
        action: () => performBlockDevice(hwid, blocked),
      });
      return;
    }
    performBlockDevice(hwid, blocked);
  };

  const performDeleteDevice = async (hwid: string) => {
    setDeviceBusy(hwid);
    try {
      await api.updateLink(code, { devices: [{ hwid, delete: true }] });
      await loadLink(false);
      notify('Устройство удалено');
    } catch (e: any) {
      notify(e?.message || 'Не удалось удалить устройство', 'red');
    } finally {
      setDeviceBusy(null);
    }
  };

  const handleDeleteDevice = (hwid: string) => {
    setConfirmRequest({
      title: 'Удалить устройство?',
      description: dirty
        ? 'Устройства сохраняются сразу. Несохранённые изменения будут потеряны.'
        : 'Устройство будет отключено от подписки.',
      confirmLabel: 'Удалить',
      color: 'red',
      action: () => performDeleteDevice(hwid),
    });
  };

  const addKeys = () => {
    const lines = newKeys
      .split('\n')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const existing = new Set(keyItems.map((item) => item.value.trim()));
    const fresh = lines.filter((value) => !existing.has(value));
    if (!fresh.length) {
      notify('Такие ключи уже есть в списке', 'red');
      return;
    }
    setKeyItems([...keyItems, ...fresh.map((value) => ({ value, enabled: true }))]);
    setNewKeys('');
    setEditingKey(null);
    touch();
    notify(`Добавлено ключей: ${fresh.length}`);
  };

  const updateKey = (index: number, patch: Partial<KeyItem>) => {
    setKeyItems((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    touch();
  };

  const moveKey = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= keyItems.length) return;
    const next = [...keyItems];
    [next[index], next[target]] = [next[target], next[index]];
    setKeyItems(next);
    setEditingKey(null);
    touch();
  };

  const removeKey = (index: number) => {
    setKeyItems((items) => items.filter((_, i) => i !== index));
    setEditingKey(null);
    touch();
  };

  const addSources = () => {
    const lines = newSource
      .split('\n')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!lines.length) return;
    if (lines.some((value) => !/^https?:\/\//i.test(value))) {
      notify('Источник должен начинаться с http:// или https://', 'red');
      return;
    }
    const existing = new Set(sourceItems);
    const fresh = lines.filter((value) => !existing.has(value));
    if (!fresh.length) {
      notify('Такие источники уже добавлены', 'red');
      return;
    }
    setSourceItems([...sourceItems, ...fresh]);
    setNewSource('');
    touch();
    notify(`Добавлено источников: ${fresh.length}`);
  };

  const removeSource = (index: number) => {
    setSourceItems((items) => items.filter((_, i) => i !== index));
    touch();
  };

  const updateFaq = (index: number, patch: Partial<{ q: string; a: string; on: boolean }>) => {
    setFaqItems((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    touch();
  };

  if (loading) {
    return (
      <Stack gap="md" className="edit-page">
        <Group justify="space-between" wrap="nowrap">
          <Skeleton height={40} width="55%" />
          <Skeleton height={36} width={36} radius="md" />
        </Group>
        <Skeleton height={190} radius="lg" />
        <Skeleton height={44} radius="lg" />
        <Skeleton height={140} radius="lg" />
        <Skeleton height={110} radius="lg" />
      </Stack>
    );
  }

  if (!link) {
    return (
      <Stack gap="md">
        <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
          {error || 'Ссылка не найдена'}
        </Alert>
        <Button variant="light" onClick={onBack}>
          Назад
        </Button>
      </Stack>
    );
  }

  const kindLabel = link.kind === 'proxy' ? 'Прокси' : link.kind === 'status' ? 'Статус' : 'Подписка';
  const kindColor = link.kind === 'proxy' ? 'grape' : link.kind === 'status' ? 'orange' : 'cyan';
  const devices = Object.entries(link.devices || {});
  const blockedSet = new Set(link.blocked_hwids || []);
  const activeKeys = keyItems.filter((item) => item.enabled).length;
  const keyCount = activeKeys === keyItems.length ? `${keyItems.length}` : `${activeKeys}/${keyItems.length}`;
  const expiresLabel = expiresAt.trim() || 'Бессрочно';
  const trafficPercent =
    link.user && link.user.trafficLimit > 0
      ? Math.min(100, (link.user.trafficUsed / link.user.trafficLimit) * 100)
      : null;
  const trafficTone =
    trafficPercent === null ? '' : trafficPercent >= 90 ? ' is-danger' : trafficPercent >= 70 ? ' is-warning' : '';
  const contentLabel = link.kind === 'proxy' ? 'Источники' : link.kind === 'static' ? 'Ключи' : 'Режим';
  const contentValue =
    link.kind === 'proxy'
      ? `${sourceItems.length}`
      : link.kind === 'static'
        ? keyCount
        : 'Служебный';
  const contentIcon = link.kind === 'proxy' ? <IconCloud size={22} /> : link.kind === 'status' ? <IconActivity size={22} /> : <IconKey size={22} />;
  const tabs: Array<{ id: EditorSection; label: string; icon: ReactNode; count?: string | number }> = [
    { id: 'general', label: 'Основное', icon: <IconPencil size={13} /> },
    ...(link.kind !== 'status'
      ? [
          {
            id: 'content' as EditorSection,
            label: link.kind === 'proxy' ? 'Источники' : 'Ключи',
            icon: link.kind === 'proxy' ? <IconCloud size={13} /> : <IconKey size={13} />,
            count: link.kind === 'proxy' ? sourceItems.length : keyItems.length,
          },
        ]
      : []),
    { id: 'access', label: 'Доступ', icon: <IconClock size={13} /> },
    { id: 'faq', label: 'FAQ', icon: <IconQuestionMark size={13} />, count: faqItems.length },
    { id: 'devices', label: 'Устройства', icon: <IconDevices size={13} />, count: devices.length },
  ];

  return (
    <Stack gap="md" className="edit-page" inert={saving}>
      <div className="edit-topbar">
        <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          <ActionIcon variant="light" color="gray" size="lg" radius="md" onClick={handleBack} aria-label="Назад">
            <IconArrowLeft size={18} />
          </ActionIcon>
          <div style={{ minWidth: 0 }}>
            <div className="edit-topbar-label">Редактор подписки</div>
            <div className="edit-topbar-title">{title.trim() || link.code}</div>
          </div>
        </Group>
        <Group gap="xs" wrap="nowrap">
          {dirty ? (
            <Badge size="xs" variant="light" color="yellow" radius="sm">
              Черновик
            </Badge>
          ) : null}
          <Menu position="bottom-end" withArrow shadow="md">
            <Menu.Target>
              <ActionIcon variant="light" color="gray" size="lg" radius="md" aria-label="Другие действия">
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconExternalLink size={15} />}
                onClick={() => copyText(publicUrl, 'Ссылка скопирована')}
              >
                Скопировать ссылку
              </Menu.Item>
              <Menu.Item leftSection={<IconCopy size={15} />} onClick={handleCopy}>
                Создать копию
              </Menu.Item>
              <Menu.Item leftSection={<IconArrowsRightLeft size={15} />} onClick={openTransfer}>
                Передать подписку
              </Menu.Item>
              {link.kind === 'proxy' ? (
                <Menu.Item
                  leftSection={<IconRefresh size={15} />}
                  onClick={handleRefreshKeys}
                  disabled={refreshing}
                >
                  {refreshing ? 'Обновление…' : 'Обновить ключи'}
                </Menu.Item>
              ) : null}
              <Menu.Divider />
              <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={requestDelete}>
                Удалить ссылку
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </div>

      {error ? (
        <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
          {error}
        </Alert>
      ) : null}

      <details className="links-summary edit-overview">
        <summary>Ссылка, доступ и трафик</summary>
      <div className="edit-hero">
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <span className="edit-hero-icon">{contentIcon}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6} wrap="wrap">
              <Badge size="xs" variant="light" color={kindColor} radius="sm">
                {kindLabel}
              </Badge>
              {link.user ? (
                <StatusBadge status={link.user.userStatus} daysLeft={link.user.daysLeft} />
              ) : (
                <Badge size="xs" variant="light" color="gray" radius="sm">
                  Без привязки
                </Badge>
              )}
              <Text fz={10} c="dimmed" ff="var(--ring-font-mono)">
                {urlPath}
              </Text>
            </Group>
            <div className="edit-hero-title">{title.trim() || 'Без названия'}</div>
          </div>
        </Group>

        <div className="edit-hero-url">
          <IconExternalLink size={13} color="#67e8f9" style={{ flexShrink: 0 }} />
          <span className="edit-hero-url-text" title={publicUrl}>
            {publicUrl}
          </span>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="cyan"
            onClick={() => copyText(publicUrl, 'Ссылка скопирована')}
            aria-label="Скопировать ссылку"
          >
            <IconCopy size={14} />
          </ActionIcon>
          <ActionIcon
            component="a"
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            size="sm"
            variant="subtle"
            color="cyan"
            aria-label="Открыть ссылку"
            onClick={() => haptic()}
          >
            <IconExternalLink size={14} />
          </ActionIcon>
        </div>

        <div className="edit-hero-stats">
          <div className="edit-hero-stat">
            <div className="edit-hero-stat-label">{contentLabel}</div>
            <div className="edit-hero-stat-value">{contentValue}</div>
          </div>
          <div className="edit-hero-stat">
            <div className="edit-hero-stat-label">Устройства</div>
            <div className="edit-hero-stat-value">
              {devices.length}
              {link.device_limit ? ` / ${link.device_limit}` : ''}
            </div>
          </div>
          <div className="edit-hero-stat">
            <div className="edit-hero-stat-label">Доступ до</div>
            <div className="edit-hero-stat-value">{expiresLabel}</div>
          </div>
        </div>

        {link.user ? (
          <div className="edit-hero-traffic">
            <Group justify="space-between" gap="xs" wrap="nowrap">
              <Text fz={9.5} c="dimmed" fw={600} style={{ letterSpacing: '0.04em' }}>
                ТРАФИК
              </Text>
              <Text fz={10} c="dimmed" ff="var(--ring-font-mono)">
                {formatTraffic(link.user.trafficUsed, link.user.trafficLimit)}
              </Text>
            </Group>
            <div className="links-bar">
              <div className={`links-bar-fill${trafficTone}`} style={{ width: `${trafficPercent ?? 0}%` }} />
            </div>
          </div>
        ) : null}
      </div>

      </details>

      <div className="edit-tabs" role="tablist" aria-label="Разделы редактора">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            className={`edit-tab${section === tab.id ? ' is-active' : ''}`}
            onClick={() => {
              setSection(tab.id);
              haptic();
            }}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.count !== undefined ? <span className="edit-tab-count">{tab.count}</span> : null}
          </button>
        ))}
      </div>

      <Box key={section} className="ring-fade-in">
        {section === 'general' && (
          <Stack gap="md">
            <Box className="edit-section">
              <SectionHeader
                icon={<IconPencil size={17} />}
                title="Название"
                description="Отображается в списке подписок и в шапке страницы."
              />
              <TextInput
                label="Название подписки"
                placeholder="Например, Моя подписка"
                value={title}
                maxLength={60}
                onChange={(event) => {
                  setTitle(event.currentTarget.value);
                  touch();
                }}
                rightSection={
                  <Text fz={10} c="dimmed">
                    {title.length}/60
                  </Text>
                }
                rightSectionWidth={46}
              />
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconMessage size={17} />}
                title="Объявление"
                description="Короткое сообщение над ключами на странице подписки."
              />
              <Stack gap="sm">
                <ResizableTextarea
                  label="Текст объявления"
                  placeholder="Например: выполняются технические работы…"
                  minRows={3}
                  maxRows={8}
                  value={announce}
                  onChange={(event) => {
                    setAnnounce(event.currentTarget.value);
                    touch();
                  }}
                />
                <TextInput
                  label="Ссылка в объявлении"
                  placeholder="https://t.me/..."
                  value={announceUrl}
                  onChange={(event) => {
                    setAnnounceUrl(event.currentTarget.value);
                    touch();
                  }}
                />
              </Stack>
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconExternalLink size={17} />}
                title="Контакты"
                description="Кнопки поддержки и профиля внизу страницы подписки."
              />
              <Stack gap="sm">
                <TextInput
                  label="Поддержка"
                  placeholder="https://t.me/..."
                  value={supportUrl}
                  onChange={(event) => {
                    setSupportUrl(event.currentTarget.value);
                    touch();
                  }}
                />
                <TextInput
                  label="Профиль"
                  placeholder="https://..."
                  value={profileUrl}
                  onChange={(event) => {
                    setProfileUrl(event.currentTarget.value);
                    touch();
                  }}
                />
              </Stack>
            </Box>
          </Stack>
        )}

        {section === 'content' && link.kind === 'static' && (
          <Box className="edit-section">
            <SectionHeader
              icon={<IconKey size={17} />}
              title="Ключи"
              description="Нажмите на ключ, чтобы изменить его целиком. Порядок влияет на выдачу в подписке."
              right={
                <Badge size="xs" variant="light" color={activeKeys < keyItems.length ? 'yellow' : 'cyan'} radius="sm">
                  {keyCount}
                </Badge>
              }
            />
            {keyItems.length === 0 ? (
              <EmptyState
                icon={<IconKey size={20} />}
                title="Пока нет ключей"
                description="Вставьте первый ключ в поле ниже."
              />
            ) : (
              <Stack gap="xs">
                {keyItems.map((item, index) => (
                  <Box
                    key={index}
                    className={`edit-item${item.enabled ? '' : ' is-off'}${editingKey === index ? ' is-editing' : ''}`}
                  >
                    <Group gap="xs" wrap="nowrap" align="flex-start">
                      <Switch
                        size="xs"
                        mt={5}
                        checked={item.enabled}
                        onChange={(event) => updateKey(index, { enabled: event.currentTarget.checked })}
                        aria-label={item.enabled ? 'Выключить ключ' : 'Включить ключ'}
                      />
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <TextInput
                          variant="unstyled"
                          size="xs"
                          className="edit-key-name"
                          placeholder={`Ключ ${index + 1}`}
                          value={item.name || ''}
                          onChange={(event) => updateKey(index, { name: event.currentTarget.value })}
                          styles={{
                            input: {
                              height: 22,
                              minHeight: 22,
                              padding: 0,
                              color: 'var(--ring-text)',
                              fontSize: 12.5,
                              fontWeight: 600,
                            },
                          }}
                        />
                        {editingKey === index ? (
                          <>
                            <Box mt={6}>
                              <ResizableTextarea
                                size="xs"
                                minRows={3}
                                placeholder="Полный ключ"
                                value={item.value}
                                onChange={(event) => updateKey(index, { value: event.currentTarget.value })}
                                inputStyles={{ fontFamily: 'var(--ring-font-mono)', fontSize: 11 }}
                              />
                            </Box>
                            <Group justify="flex-end" mt={4}>
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="gray"
                                onClick={() => setEditingKey(null)}
                              >
                                Свернуть
                              </Button>
                            </Group>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="edit-item-preview"
                            onClick={() => setEditingKey(editingKey === index ? null : index)}
                            title="Нажмите, чтобы изменить ключ"
                          >
                            <span className="edit-item-preview-text">{keyPreview(item.value)}</span>
                            <IconPencil size={11} style={{ flexShrink: 0 }} />
                          </button>
                        )}
                      </Box>
                      <Menu position="bottom-end" withArrow shadow="md">
                        <Menu.Target>
                          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Действия с ключом">
                            <IconDots size={15} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            leftSection={<IconPencil size={14} />}
                            onClick={() => setEditingKey(editingKey === index ? null : index)}
                          >
                            {editingKey === index ? 'Свернуть' : 'Изменить'}
                          </Menu.Item>
                          <Menu.Item
                            leftSection={<IconChevronUp size={14} />}
                            onClick={() => moveKey(index, -1)}
                            disabled={index === 0}
                          >
                            Выше
                          </Menu.Item>
                          <Menu.Item
                            leftSection={<IconChevronDown size={14} />}
                            onClick={() => moveKey(index, 1)}
                            disabled={index === keyItems.length - 1}
                          >
                            Ниже
                          </Menu.Item>
                          <Menu.Item
                            leftSection={<IconCopy size={14} />}
                            onClick={() => copyText(item.value, 'Ключ скопирован')}
                          >
                            Копировать
                          </Menu.Item>
                          <Menu.Divider />
                          <Menu.Item
                            color="red"
                            leftSection={<IconTrash size={14} />}
                            onClick={() => removeKey(index)}
                          >
                            Удалить
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Group>
                  </Box>
                ))}
              </Stack>
            )}

            <Box className="edit-addbox" style={{ marginTop: 12 }}>
              <div className="edit-addbox-head">
                <span className="edit-addbox-icon">
                  <IconPlus size={15} />
                </span>
                <div>
                  <div className="edit-addbox-title">Добавить ключи</div>
                  <div className="edit-addbox-sub">Один ключ на строку — можно вставить сразу несколько</div>
                </div>
              </div>
              <ResizableTextarea
                placeholder="vless://..."
                minRows={3}
                maxRows={9}
                value={newKeys}
                onChange={(event) => setNewKeys(event.currentTarget.value)}
                inputStyles={{ fontFamily: 'var(--ring-font-mono)', fontSize: 11 }}
              />
              <Group justify="space-between" mt="xs" gap="xs">
                <Text fz={10} c="dimmed">
                  {newKeys.split('\n').filter((line) => line.trim()).length} строк
                </Text>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="cyan"
                  leftSection={<IconPlus size={14} />}
                  onClick={addKeys}
                  disabled={!newKeys.trim()}
                >
                  Добавить
                </Button>
              </Group>
            </Box>
          </Box>
        )}

        {section === 'content' && link.kind === 'proxy' && (
          <Box className="edit-section">
            <SectionHeader
              icon={<IconCloud size={17} />}
              title="Источники"
              description="Прокси-подписка собирает ключи из указанных ссылок."
              right={
                <Badge size="xs" variant="light" color="cyan" radius="sm">
                  {sourceItems.length}
                </Badge>
              }
            />
            {sourceItems.length === 0 ? (
              <EmptyState
                icon={<IconCloud size={20} />}
                title="Нет источников"
                description="Добавьте ссылку на подписку или конфигурацию."
              />
            ) : (
              <Stack gap="xs">
                {sourceItems.map((source, index) => (
                  <Box key={`${index}-${source}`} className="edit-item">
                    <Group gap="xs" wrap="nowrap">
                      <span className="edit-device-icon" style={{ width: 30, height: 30 }}>
                        <IconCloud size={14} />
                      </span>
                      <Text
                        size="xs"
                        ff="var(--ring-font-mono)"
                        c="dimmed"
                        className="ring-truncate"
                        title={source}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {source}
                      </Text>
                      <Group gap={0} wrap="nowrap" style={{ flexShrink: 0 }}>
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="cyan"
                          onClick={() => copyText(source, 'Источник скопирован')}
                          aria-label="Скопировать источник"
                        >
                          <IconCopy size={14} />
                        </ActionIcon>
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="gray"
                          component="a"
                          href={source}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Открыть источник"
                        >
                          <IconExternalLink size={14} />
                        </ActionIcon>
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          color="red"
                          onClick={() => removeSource(index)}
                          aria-label="Удалить источник"
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Group>
                    </Group>
                  </Box>
                ))}
              </Stack>
            )}

            <Box className="edit-addbox" style={{ marginTop: 12 }}>
              <div className="edit-addbox-head">
                <span className="edit-addbox-icon">
                  <IconPlus size={15} />
                </span>
                <div>
                  <div className="edit-addbox-title">Добавить источники</div>
                  <div className="edit-addbox-sub">Один URL на строку, http:// или https://</div>
                </div>
              </div>
              <ResizableTextarea
                placeholder="https://example.com/sub"
                minRows={3}
                maxRows={9}
                value={newSource}
                onChange={(event) => setNewSource(event.currentTarget.value)}
                inputStyles={{ fontFamily: 'var(--ring-font-mono)', fontSize: 11 }}
              />
              <Group justify="space-between" mt="xs" gap="xs">
                <Text fz={10} c="dimmed">
                  {newSource.split('\n').filter((line) => line.trim()).length} строк
                </Text>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="cyan"
                  leftSection={<IconPlus size={14} />}
                  onClick={addSources}
                  disabled={!newSource.trim()}
                >
                  Добавить
                </Button>
              </Group>
            </Box>
          </Box>
        )}

        {section === 'access' && (
          <Stack gap="md">
            <Box className="edit-section">
              <SectionHeader
                icon={<IconCalendar size={17} />}
                title="Срок действия"
                description="Пустое значение — подписка без ограничения по времени."
              />
              <TextInput
                label="Действует до"
                description="ДД.ММ.ГГГГ или +30д. Время — МСК."
                placeholder="31.12.2026"
                value={expiresAt}
                onChange={(event) => {
                  setExpiresAt(event.currentTarget.value);
                  touch();
                }}
              />
              <div className="edit-quick-row">
                {[7, 30, 90].map((days) => (
                  <button
                    key={days}
                    type="button"
                    className="edit-quick"
                    onClick={() => {
                      setExpiresAt(`+${days}д`);
                      touch();
                    }}
                  >
                    +{days} дней
                  </button>
                ))}
                <button
                  type="button"
                  className="edit-quick is-muted"
                  onClick={() => {
                    setExpiresAt('');
                    touch();
                  }}
                >
                  Бессрочно
                </button>
              </div>
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconActivity size={17} />}
                title="Трафик"
                description="Переопределяет данные панели на странице подписки. Оставьте пустым, чтобы использовать значения панели."
              />
              <div className="edit-row-grid">
                <TextInput
                  label="Использовано"
                  placeholder="Например, 10 GB"
                  value={trafficUsed}
                  onChange={(event) => {
                    setTrafficUsed(event.currentTarget.value);
                    touch();
                  }}
                />
                <TextInput
                  label="Всего"
                  placeholder="Например, 100 GB"
                  value={trafficTotal}
                  onChange={(event) => {
                    setTrafficTotal(event.currentTarget.value);
                    touch();
                  }}
                />
              </div>
              {trafficUsed || trafficTotal ? (
                <Button
                  mt="sm"
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => {
                    setTrafficUsed('');
                    setTrafficTotal('');
                    touch();
                  }}
                >
                  Сбросить переопределение
                </Button>
              ) : null}
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconRefresh size={17} />}
                title="Обновление"
                description="Как часто обновлять ключи прокси-подписки."
              />
              <NumberInput
                label="Интервал обновления, сек"
                description="0 — использовать значение по умолчанию."
                placeholder="0 = по умолчанию"
                value={updateInterval}
                onChange={(value) => {
                  setUpdateInterval(value);
                  touch();
                }}
                min={0}
              />
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconArrowsRightLeft size={17} />}
                title="Передача подписки"
                description="Передайте ссылку другому пользователю по его Telegram ID."
              />
              <Button
                variant="light"
                color="cyan"
                leftSection={<IconArrowsRightLeft size={16} />}
                onClick={openTransfer}
                disabled={dirty}
              >
                Передать другому пользователю
              </Button>
              {dirty ? (
                <Text fz={10} c="dimmed" mt={6}>
                  Сначала сохраните изменения.
                </Text>
              ) : null}
            </Box>
          </Stack>
        )}

        {section === 'faq' && (
          <Box className="edit-section">
            <SectionHeader
              icon={<IconQuestionMark size={17} />}
              title="FAQ"
              description="Ответы на частые вопросы на странице подписки."
              right={
                <Switch
                  size="sm"
                  checked={faqOn}
                  label="Показывать"
                  onChange={(event) => {
                    setFaqOn(event.currentTarget.checked);
                    touch();
                  }}
                />
              }
            />
            <Stack gap="xs">
              {faqItems.length === 0 ? (
                <EmptyState
                  icon={<IconQuestionMark size={20} />}
                  title="Пока нет вопросов"
                  description="Добавьте первый вопрос и ответ."
                />
              ) : (
                faqItems.map((item, index) => (
                  <Box key={index} className="edit-faq">
                    <div className="edit-faq-head">
                      <Group gap="xs" wrap="nowrap">
                        <Badge size="xs" variant="light" color="cyan" radius="sm">
                          {index + 1}
                        </Badge>
                        <Switch
                          size="xs"
                          checked={item.on}
                          label={<Text fz={10} c="dimmed">Показывать</Text>}
                          onChange={(event) => updateFaq(index, { on: event.currentTarget.checked })}
                        />
                      </Group>
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="red"
                        onClick={() => {
                          setFaqItems((items) => items.filter((_, i) => i !== index));
                          touch();
                        }}
                        aria-label="Удалить вопрос"
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    </div>
                    <Stack gap="xs">
                      <TextInput
                        placeholder="Вопрос"
                        size="xs"
                        value={item.q}
                        onChange={(event) => updateFaq(index, { q: event.currentTarget.value })}
                      />
                      <ResizableTextarea
                        placeholder="Ответ"
                        size="xs"
                        minRows={2}
                        maxRows={8}
                        value={item.a}
                        onChange={(event) => updateFaq(index, { a: event.currentTarget.value })}
                      />
                    </Stack>
                  </Box>
                ))
              )}
              <Button
                size="xs"
                variant="light"
                color="cyan"
                leftSection={<IconPlus size={14} />}
                onClick={() => {
                  setFaqItems([...faqItems, { q: '', a: '', on: true }]);
                  touch();
                }}
              >
                Добавить вопрос
              </Button>
            </Stack>
          </Box>
        )}

        {section === 'devices' && (
          <Stack gap="md">
            <Box className="edit-section">
              <SectionHeader
                icon={<IconDevices size={17} />}
                title="Лимит устройств"
                description="0 — без ограничений. Лимит применяется ко всем ключам подписки."
              />
              <NumberInput
                label="Максимум устройств"
                placeholder="0 = без лимита"
                value={deviceLimit}
                onChange={(value) => {
                  setDeviceLimit(value);
                  touch();
                }}
                min={0}
              />
            </Box>

            <Box className="edit-section">
              <SectionHeader
                icon={<IconDeviceMobile size={17} />}
                title={`Устройства (${devices.length})`}
                description="Заблокированные устройства не получают доступ, но остаются в списке."
              />
              {devices.length === 0 ? (
                <EmptyState
                  icon={<IconDeviceMobile size={20} />}
                  title="Нет подключённых устройств"
                  description="Устройства появятся здесь после первого подключения."
                />
              ) : (
                <Stack gap="xs">
                  {devices.map(([hwid, meta]) => {
                    const blocked = blockedSet.has(hwid);
                    return (
                      <div key={hwid} className={`edit-device${blocked ? ' is-blocked' : ''}`}>
                        <span className="edit-device-icon">
                          {blocked ? <IconX size={16} /> : <IconDeviceMobile size={16} />}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <Group gap="xs" wrap="nowrap">
                            <Text size="sm" fw={600} className="ring-truncate">
                              {meta.name || 'Устройство'}
                            </Text>
                            {blocked ? (
                              <Badge size="xs" variant="light" color="red" radius="sm">
                                Заблокировано
                              </Badge>
                            ) : null}
                          </Group>
                          <Text fz={10} c="dimmed" ff="var(--ring-font-mono)" className="ring-truncate" title={hwid}>
                            {hwid}
                          </Text>
                          {meta.model ? (
                            <Text fz={10} c="dimmed" className="ring-truncate">
                              {meta.model}
                            </Text>
                          ) : null}
                        </div>
                        <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                          <ActionIcon
                            size="sm"
                            variant="light"
                            color={blocked ? 'green' : 'red'}
                            loading={deviceBusy === hwid}
                            onClick={() => handleBlockDevice(hwid, !blocked)}
                            aria-label={blocked ? 'Разблокировать устройство' : 'Заблокировать устройство'}
                          >
                            {blocked ? <IconCheck size={14} /> : <IconX size={14} />}
                          </ActionIcon>
                          <ActionIcon
                            size="sm"
                            variant="light"
                            color="red"
                            disabled={deviceBusy === hwid}
                            onClick={() => handleDeleteDevice(hwid)}
                            aria-label="Удалить устройство"
                          >
                            <IconTrash size={14} />
                          </ActionIcon>
                        </Group>
                      </div>
                    );
                  })}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </Box>

      {(dirty || saving) && createPortal(
        <div className="edit-savebar">
          <div className="edit-save-meta">
            <span className={`edit-dirty-dot${dirty ? ' is-dirty' : ''}`} />
            <div>
              <div className="edit-save-title">{dirty ? 'Есть изменения' : 'Всё сохранено'}</div>
              <div className="edit-save-sub">
                {dirty ? 'Не забудьте сохранить подписку' : 'Можно продолжать редактирование'}
              </div>
            </div>
          </div>
          <Group gap="xs">
          <Button variant="subtle" color="gray" disabled={saving} onClick={() => setConfirmRequest({
            title: 'Сбросить изменения?', description: 'Будет загружена последняя сохранённая версия подписки.',
            confirmLabel: 'Сбросить', color: 'yellow', action: () => { void loadLink(); },
          })}>Сбросить</Button>
          <Button
            size="sm"
            radius="md"
            variant={dirty ? 'filled' : 'light'}
            color={dirty ? undefined : 'gray'}
            className={dirty ? 'ring-gradient-btn' : undefined}
            leftSection={dirty ? <IconDeviceFloppy size={15} /> : <IconCheck size={15} />}
            onClick={handleSave}
            loading={saving}
            disabled={!dirty}
          >
            {dirty ? 'Сохранить' : 'Сохранено'}
          </Button>
          </Group>
        </div>,
        document.body,
      )}

      <Modal
        opened={Boolean(confirmRequest)}
        onClose={() => setConfirmRequest(null)}
        title={
          <Text fw={700} size="lg" style={{ fontFamily: 'var(--ring-font-heading)' }}>
            {confirmRequest?.title}
          </Text>
        }
        centered
        radius="lg"
      >
        <Text size="sm" c="dimmed" lh={1.6}>
          {confirmRequest?.description}
        </Text>
        <Group justify="flex-end" gap="xs" mt="lg">
          <Button variant="light" color="gray" onClick={() => setConfirmRequest(null)}>
            Отмена
          </Button>
          <Button
            color={confirmRequest?.color || 'cyan'}
            onClick={() => {
              const action = confirmRequest?.action;
              setConfirmRequest(null);
              action?.();
            }}
          >
            {confirmRequest?.confirmLabel || 'Продолжить'}
          </Button>
        </Group>
      </Modal>

      <Modal
        opened={transferOpen}
        onClose={() => {
          if (!transferring) setTransferOpen(false);
        }}
        title={
          <Text fw={700} size="lg" style={{ fontFamily: 'var(--ring-font-heading)' }}>
            Передать подписку
          </Text>
        }
        centered
        radius="lg"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed" lh={1.6}>
            Введите Telegram ID получателя. После передачи у вас больше не будет доступа к этой ссылке.
          </Text>
          <TextInput
            label="Telegram ID"
            placeholder="123456789"
            value={transferId}
            inputMode="numeric"
            autoFocus
            onChange={(event) => setTransferId(event.currentTarget.value.replace(/[^\d]/g, ''))}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="light" color="gray" onClick={() => setTransferOpen(false)} disabled={transferring}>
              Отмена
            </Button>
            <Button
              className="ring-gradient-btn"
              onClick={performTransfer}
              loading={transferring}
              disabled={!transferId.trim()}
            >
              Передать
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
