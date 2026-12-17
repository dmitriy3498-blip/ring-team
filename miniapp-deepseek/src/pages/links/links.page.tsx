import { useEffect, useMemo, useState } from 'react';
import type { MouseEvent } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  SimpleGrid,
  Select,
  Skeleton,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconArrowsRightLeft,
  IconCalendar,
  IconCheck,
  IconChecklist,
  IconCloud,
  IconCopy,
  IconDevices,
  IconDownload,
  IconDotsVertical,
  IconExternalLink,
  IconKey,
  IconLink,
  IconPencil,
  IconPin,
  IconPlus,
  IconQrcode,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { QRCodeSVG } from 'qrcode.react';
import { api, LinkRow } from '@/api/client';
import { ResizableTextarea } from '@/components/ui/resizable-textarea';
import { StatusBadge } from '@/components/ui/status-badge';
import { PageHeading } from '@/components/ui/page-heading';
import { formatDate } from '@/utils/date';
import { formatTraffic } from '@/utils/format';

interface Props {
  onEdit: (code: string) => void;
  view: LinksViewState;
  onViewChange: (view: LinksViewState) => void;
}

type Filter = 'all' | 'active' | 'expiring' | 'proxy' | 'static';
export interface LinksViewState {
  query: string;
  filter: Filter;
  sort: string | null;
}

function haptic(style: 'light' | 'medium' | 'heavy' = 'light') {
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

function splitLines(value: string) {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function linkUrl(link: LinkRow) {
  return link.url || `${window.location.origin}/sub/${link.code}`;
}

function kindMeta(kind: LinkRow['kind']) {
  if (kind === 'proxy') return { label: 'Прокси', color: 'grape', icon: IconCloud };
  if (kind === 'status') return { label: 'Статус', color: 'orange', icon: IconLink };
  return { label: 'Подписка', color: 'cyan', icon: IconKey };
}

function trafficTone(percent: number | null) {
  if (percent === null) return '';
  if (percent >= 90) return ' is-danger';
  if (percent >= 70) return ' is-warning';
  return '';
}

export function LinksPage({ onEdit, view, onViewChange }: Props) {
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingCode, setRefreshingCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const { query, filter } = view;
  const sort = view.sort || 'new';
  const setQuery = (query: string) => onViewChange({ ...view, query });
  const setFilter = (filter: Filter) => onViewChange({ ...view, filter });
  const setSort = (sort: string) => onViewChange({ ...view, sort });
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LinkRow | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [transferTarget, setTransferTarget] = useState<LinkRow | null>(null);
  const [qrLink, setQrLink] = useState<LinkRow | null>(null);
  const qrUrl = qrLink ? linkUrl(qrLink) : '';

  const loadLinks = async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const data = await api.links();
      setLinks(data.items || []);
    } catch (e: any) {
      setError(e?.message || 'Не удалось загрузить подписки');
    } finally {
      if (initial) setLoading(false);
      else setRefreshing(false);
    }
  };

  useEffect(() => {
    loadLinks(true);
  }, []);

  const activeCount = links.filter((link) => link.user?.userStatus === 'ACTIVE').length;
  const expiringCount = links.filter(
    (link) =>
      link.user?.userStatus === 'ACTIVE' &&
      typeof link.user.daysLeft === 'number' &&
      link.user.daysLeft <= 7,
  ).length;
  const proxyCount = links.filter((link) => link.kind === 'proxy').length;
  const staticCount = links.filter((link) => link.kind === 'static').length;
  const totalDevices = links.reduce((sum, link) => sum + (link.devices_count || 0), 0);
  const totalTrafficUsed = links.reduce((sum, link) => sum + Number(link.user?.trafficUsed || 0), 0);
  const totalTrafficLimit = links.reduce((sum, link) => sum + Number(link.user?.trafficLimit || 0), 0);
  const totalTrafficPercent =
    totalTrafficLimit > 0 ? Math.min(100, Math.round((totalTrafficUsed / totalTrafficLimit) * 100)) : null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const result = links.filter((link) => {
      if (needle) {
        const haystack = `${link.title || ''} ${link.code} ${link.user?.username || ''}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (filter === 'active') return link.user?.userStatus === 'ACTIVE';
      if (filter === 'expiring') {
        return (
          link.user?.userStatus === 'ACTIVE' &&
          typeof link.user.daysLeft === 'number' &&
          link.user.daysLeft <= 7
        );
      }
      if (filter === 'proxy') return link.kind === 'proxy';
      if (filter === 'static') return link.kind === 'static';
      return true;
    });
    const trafficPercent = (link: LinkRow) => {
      const limit = Number(link.user?.trafficLimit || 0);
      return limit > 0 ? Number(link.user?.trafficUsed || 0) / limit : 0;
    };
    return result.sort((a, b) => {
      const pinned = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinned) return pinned;
      if (sort === 'old') return Number(a.created_at || 0) - Number(b.created_at || 0);
      if (sort === 'exp') {
        return Number(a.expires_at || a.user?.expiresAt || Number.POSITIVE_INFINITY) -
          Number(b.expires_at || b.user?.expiresAt || Number.POSITIVE_INFINITY);
      }
      if (sort === 'traffic') return trafficPercent(b) - trafficPercent(a);
      if (sort === 'name') {
        return String(a.title || '').localeCompare(String(b.title || ''), 'ru');
      }
      return Number(b.created_at || 0) - Number(a.created_at || 0);
    });
  }, [links, query, filter, sort]);

  const filters: Array<{ id: Filter; label: string; count: number }> = [
    { id: 'all', label: 'Все', count: links.length },
    { id: 'active', label: 'Активные', count: activeCount },
    { id: 'expiring', label: 'Истекают', count: expiringCount },
    { id: 'proxy', label: 'Прокси', count: proxyCount },
    { id: 'static', label: 'Статические', count: staticCount },
  ];

  const allVisibleSelected = filtered.length > 0 && filtered.every((link) => selectedCodes.has(link.code));

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedCodes(new Set());
  };

  const toggleSelection = (code: string) => {
    setSelectedCodes((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
    haptic();
  };

  /** Сохранить JSON: в APK — нативно в «Загрузки», в Telegram — буфер, иначе файл. */
  const saveJson = async (name: string, text: string): Promise<string> => {
    const native = (window as any).RingTeamNative;
    if (native && typeof native.saveFile === 'function') {
      const raw = native.saveFile(name, text);
      const res = JSON.parse(typeof raw === 'string' ? raw : '{}');
      if (res && res.ok) return 'saved:' + (res.name || name);
      throw new Error(res?.error || 'Не удалось сохранить файл');
    }
    if (window.Telegram?.WebApp?.initData) {
      await copyToClipboard(text);
      return 'copied';
    }
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return 'downloaded';
  };

  const bulkExport = async () => {
    const codes = Array.from(selectedCodes);
    if (!codes.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      const data = await api.export();
      const all = Array.isArray(data?.links) ? data.links : [];
      const chosen = all.filter((item: any) => codes.includes(String(item?.code || '')));
      const payload = { links: chosen, exported_at: Date.now() };
      const how = await saveJson(`ring-encrypt-selected-${Date.now()}.json`, JSON.stringify(payload, null, 2));
      haptic('medium');
      notify(how === 'copied' ? 'JSON выбранных в буфере обмена' : `Сохранено подписок: ${chosen.length}`);
    } catch (e: any) {
      notify(e?.message || 'Не удалось скачать выбранные ссылки', 'red');
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkCopy = async () => {
    const codes = Array.from(selectedCodes);
    if (!codes.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      const urls = links
        .filter((link) => codes.includes(link.code))
        .map((link) => linkUrl(link));
      await copyToClipboard(urls.join('\n'));
      haptic();
      notify(`Скопировано ссылок: ${urls.length}`);
    } catch {
      notify('Не удалось скопировать', 'red');
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelectAll = () => {
    setSelectedCodes((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        filtered.forEach((link) => next.delete(link.code));
      } else {
        filtered.forEach((link) => next.add(link.code));
      }
      return next;
    });
    haptic();
  };

  const resetFilters = () => {
    onViewChange({ ...view, query: '', filter: 'all' });
  };

  const handleCopy = async (link: LinkRow) => {
    try {
      await copyToClipboard(linkUrl(link));
      haptic();
      notify('Ссылка скопирована');
    } catch {
      notify('Не удалось скопировать ссылку', 'red');
    }
  };

  const handleTogglePin = async (link: LinkRow) => {
    try {
      const res = await api.togglePin(link.code);
      setLinks((current) =>
        current.map((item) => (item.code === link.code ? { ...item, pinned: Boolean(res.pinned) } : item)),
      );
      haptic();
      notify(res.pinned ? 'Подписка закреплена' : 'Подписка откреплена');
    } catch (e: any) {
      notify(e?.message || 'Не удалось изменить закрепление', 'red');
    }
  };

  const handleRefreshLink = async (link: LinkRow) => {
    setRefreshingCode(link.code);
    try {
      await api.refreshLink(link.code);
      await loadLinks();
      haptic('medium');
      notify('Ключи обновлены');
    } catch (e: any) {
      notify(e?.message || 'Не удалось обновить ключи', 'red');
    } finally {
      setRefreshingCode(null);
    }
  };

  const handleDuplicate = async (link: LinkRow) => {
    try {
      const res = await api.copyLink(link.code);
      await loadLinks();
      haptic();
      notify(`Создана копия: ${res.new_code}`);
    } catch (e: any) {
      notify(e?.message || 'Не удалось создать копию', 'red');
    }
  };

  const handleConfirmDelete = async () => {
    const codes = batchDeleteOpen ? Array.from(selectedCodes) : deleteTarget ? [deleteTarget.code] : [];
    if (!codes.length) return;
    setDeleting(true);
    setDeleteError('');
    try {
      if (batchDeleteOpen) {
        const res = await api.batchDelete(codes);
        if (res.failed?.length) {
          notify(`Удалено: ${res.deleted.length}, с ошибкой: ${res.failed.length}`, 'red');
        } else {
          notify(`Удалено подписок: ${codes.length}`);
        }
      } else {
        await api.deleteLink(codes[0]);
        notify('Подписка удалена');
      }
      haptic('medium');
      setDeleteTarget(null);
      setBatchDeleteOpen(false);
      exitSelection();
      await loadLinks();
    } catch (e: any) {
      setDeleteError(e?.message || 'Не удалось удалить подписку');
    } finally {
      setDeleting(false);
    }
  };

  const deleteTitle = batchDeleteOpen ? 'Удалить выбранные подписки?' : 'Удалить подписку?';
  const deleteDescription = batchDeleteOpen
    ? `Будет удалено подписок: ${selectedCodes.size}. Это действие нельзя отменить.`
    : `«${deleteTarget?.title || deleteTarget?.code || ''}» будет удалена без возможности восстановления.`;

  return (
    <Stack gap="md" className="links-page" style={{ paddingBottom: selectionMode ? 76 : 72 }}>
      <PageHeading eyebrow="Личное пространство" title="Мои подписки" description="Ваши подключения всегда под рукой." actions={
        <ActionIcon variant="light" color="gray" size={44} radius="xl" aria-label="Обновить список" loading={refreshing} onClick={() => loadLinks()}>
          <IconRefresh size={19} stroke={1.7} />
        </ActionIcon>
      } />
      <Group className="links-primary-actions" grow>
        <Button className="ring-gradient-btn" leftSection={<IconPlus size={18} />} aria-label="Создать подписку" onClick={() => setCreateOpen(true)}>
          Добавить подписку
        </Button>
        <Button variant="light" color="gray" leftSection={<IconChecklist size={17} />} disabled={!links.length || loading}
          onClick={() => selectionMode ? exitSelection() : setSelectionMode(true)}>
          {selectionMode ? 'Отменить выбор' : 'Выбрать несколько'}
        </Button>
      </Group>
      <details className="links-summary">
        <summary>Обзор · {loading ? 'Загрузка…' : `${links.length} подписок · ${activeCount} активных`}</summary>
      <Box className="ring-hero links-hero studio-dashboard ring-fade-in">
        <Stack gap="md">

          <SimpleGrid cols={3} spacing={8}>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(links.length)}>
                {links.length}
              </Text>
              <Text className="ring-stat-label links-stat-label">Всего</Text>
            </Box>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(activeCount)}>
                {activeCount}
              </Text>
              <Text className="ring-stat-label links-stat-label">Активных</Text>
            </Box>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(totalDevices)}>
                {totalDevices}
              </Text>
              <Text className="ring-stat-label links-stat-label">Устройств</Text>
            </Box>
          </SimpleGrid>

          <Box>
            <Group justify="space-between" mb={6} wrap="nowrap">
              <Text size="xs" c="dimmed">
                Общий трафик
              </Text>
              <Text size="xs" fw={600} className="links-traffic-value">
                {formatTraffic(totalTrafficUsed, totalTrafficLimit)}
              </Text>
            </Group>
            {totalTrafficPercent !== null ? (
              <Box className="links-bar">
                <Box
                  className={`links-bar-fill${trafficTone(totalTrafficPercent)}`}
                  style={{ width: `${totalTrafficPercent}%` }}
                />
              </Box>
            ) : (
              <Text size="xs" c="dimmed">
                Без ограничений
              </Text>
            )}
          </Box>
        </Stack>
      </Box>
      </details>

      <Stack gap="sm" className="links-toolbar">
        <TextInput
          placeholder="Найти подписку…"
          aria-label="Поиск по названию, коду или пользователю"
          leftSection={<IconSearch size={17} stroke={1.6} />}
          rightSection={
            query ? (
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Очистить поиск"
                onClick={() => setQuery('')}
              >
                <IconX size={14} />
              </ActionIcon>
            ) : null
          }
          rightSectionPointerEvents="all"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          radius="md"
          size="md"
        />

        <Box className="links-filters links-filter-wrap" role="group" aria-label="Фильтр подписок">
          {filters.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`links-filter${filter === item.id ? ' is-active' : ''}`}
              aria-pressed={filter === item.id}
              onClick={() => {
                setFilter(item.id);
                haptic();
              }}
            >
              <span>{item.label}</span>
              <span className="links-filter-count">{item.count}</span>
            </button>
          ))}
        </Box>

        <Select label="Порядок подписок" aria-label="Порядок подписок" value={sort} allowDeselect={false}
          data={[{ value: 'new', label: 'Сначала новые' }, { value: 'old', label: 'Сначала старые' },
            { value: 'name', label: 'По названию' }, { value: 'exp', label: 'По сроку действия' },
            { value: 'traffic', label: 'По расходу трафика' }]}
          onChange={(value) => value && setSort(value)} />

        <Group justify="space-between" align="center" gap="xs">
          <Text size="xs" c="dimmed">
            {filtered.length === links.length
              ? `Всего подписок: ${links.length}`
              : `Найдено: ${filtered.length} из ${links.length}`}
          </Text>
          {query || filter !== 'all' ? <Button size="compact-xs" variant="subtle" onClick={resetFilters}>Сбросить фильтры</Button> : null}
        </Group>
      </Stack>

      {error ? (
        <Alert
          icon={<IconAlertCircle size={16} />}
          color="red"
          variant="light"
          radius="md"
          title="Ошибка загрузки"
        >
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Button size="xs" variant="light" color="red" onClick={() => loadLinks(true)}>
              Повторить
            </Button>
          </Stack>
        </Alert>
      ) : null}

      {loading ? (
        <Stack gap="sm">
          {[1, 2, 3].map((item) => (
            <Skeleton key={item} height={174} radius="lg" />
          ))}
        </Stack>
      ) : filtered.length === 0 ? (
        <Box className="links-empty ring-fade-in">
          <Box className="links-empty-icon">
            {links.length === 0 ? <IconLink size={30} stroke={1.4} /> : <IconSearch size={30} stroke={1.4} />}
          </Box>
          <Text fw={600} size="md">
            {links.length === 0 ? 'Пока нет подписок' : 'Ничего не найдено'}
          </Text>
          <Text size="sm" c="dimmed" ta="center" maw={280}>
            {links.length === 0
              ? 'Создайте первую подписку — ключи, устройства и срок будут под контролем.'
              : 'Измените поисковый запрос или сбросьте выбранный фильтр.'}
          </Text>
          {links.length === 0 ? (
            <Text size="xs" c="dimmed" mt="xs">
              Нажмите «Добавить подписку» в начале страницы.
            </Text>
          ) : (
            <Button mt="xs" variant="light" color="cyan" onClick={resetFilters}>
              Сбросить фильтры
            </Button>
          )}
        </Box>
      ) : (
        <Stack gap="sm" className="ring-list">
          {filtered.map((link) => (
            <LinkCard
              key={link.code}
              link={link}
              selected={selectedCodes.has(link.code)}
              selectionMode={selectionMode}
              refreshing={refreshingCode === link.code}
              onToggleSelect={() => toggleSelection(link.code)}
              onEdit={() => onEdit(link.code)}
              onCopy={() => handleCopy(link)}
              onDuplicate={() => handleDuplicate(link)}
              onTransfer={() => setTransferTarget(link)}
              onDelete={() => setDeleteTarget(link)}
              onTogglePin={() => handleTogglePin(link)}
              onRefresh={() => handleRefreshLink(link)}
              onQr={() => setQrLink(link)}
            />
          ))}
        </Stack>
      )}

      {selectionMode && (
        <Box className="links-bulkbar">
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Box style={{ minWidth: 0 }}>
              <Text size="sm" fw={700} lh={1.2}>
                Выбрано: {selectedCodes.size}
              </Text>
              <Text size="xs" c="dimmed" lh={1.2} mt={2}>
                {`На экране: ${filtered.filter((link) => selectedCodes.has(link.code)).length} из ${filtered.length}`}
              </Text>
            </Box>
            <Group gap={6} wrap="nowrap">
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                onClick={toggleSelectAll}
                disabled={!filtered.length}
              >
                {allVisibleSelected ? 'Снять' : 'Все'}
              </Button>
              <Button
                size="compact-xs"
                variant="light"
                color="cyan"
                leftSection={<IconDownload size={14} />}
                onClick={bulkExport}
                disabled={!selectedCodes.size || bulkBusy}
              >
                Скачать
              </Button>
              <Button
                size="compact-xs"
                variant="light"
                color="gray"
                leftSection={<IconCopy size={14} />}
                onClick={bulkCopy}
                disabled={!selectedCodes.size || bulkBusy}
              >
                Ссылки
              </Button>
              <Button
                size="compact-xs"
                variant="light"
                color="red"
                leftSection={<IconTrash size={14} />}
                onClick={() => {
                  setDeleteError('');
                  setBatchDeleteOpen(true);
                }}
                disabled={!selectedCodes.size || bulkBusy}
              >
                Удалить
              </Button>
              <ActionIcon variant="subtle" color="gray" aria-label="Выйти из выбора" onClick={exitSelection}>
                <IconX size={17} />
              </ActionIcon>
            </Group>
          </Group>
        </Box>
      )}

      <CreateLinkModal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        onSuccess={(code) => {
          setCreateOpen(false);
          notify('Подписка создана');
          haptic();
          onEdit(code);
        }}
      />

      <Modal
        opened={Boolean(deleteTarget) || batchDeleteOpen}
        onClose={() => {
          if (deleting) return;
          setDeleteTarget(null);
          setBatchDeleteOpen(false);
          setDeleteError('');
        }}
        title={<Text fw={700} size="lg">Удаление</Text>}
        centered
        radius="lg"
        closeOnClickOutside={!deleting}
        closeOnEscape={!deleting}
        overlayProps={{ backgroundOpacity: 0.65, blur: 3 }}
      >
        <Stack gap="md">
          <Text fw={600}>{deleteTitle}</Text>
          <Text size="sm" c="dimmed" lh={1.6}>
            {deleteDescription}
          </Text>
          {deleteError ? (
            <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
              {deleteError}
            </Alert>
          ) : null}
          <Group justify="flex-end" gap="xs">
            <Button
              variant="light"
              onClick={() => {
                setDeleteTarget(null);
                setBatchDeleteOpen(false);
                setDeleteError('');
              }}
              disabled={deleting}
            >
              Отмена
            </Button>
            <Button color="red" onClick={handleConfirmDelete} loading={deleting}>
              Удалить
            </Button>
          </Group>
        </Stack>
      </Modal>

      <TransferModal
        link={transferTarget}
        onClose={() => setTransferTarget(null)}
        onTransferred={() => {
          setTransferTarget(null);
          notify('Подписка передана');
          haptic('medium');
          loadLinks();
        }}
      />

      <Modal
        opened={qrLink !== null}
        onClose={() => setQrLink(null)}
        title={<Text fw={700} size="lg">QR-код подписки</Text>}
        centered
        radius="lg"
        overlayProps={{ backgroundOpacity: 0.65, blur: 3 }}
      >
        {qrLink ? (
          <Stack align="center" gap="md">
            <Box className="links-qr-box">
              <QRCodeSVG
                value={qrUrl}
                size={228}
                level="M"
                bgColor="#ffffff"
                fgColor="#111823"
                marginSize={2}
              />
            </Box>
            <Text size="xs" c="dimmed" ta="center" className="links-qr-url">
              {qrUrl}
            </Text>
            <Button
              variant="light"
              color="cyan"
              radius="md"
              leftSection={<IconCopy size={15} />}
              onClick={async () => {
                await copyToClipboard(qrUrl);
                haptic();
                notify('Скопировано');
              }}
            >
              Скопировать ссылку
            </Button>
            <Text size="xs" c="dimmed" ta="center" lh={1.5}>
              Наведите камеру телефона — ссылка откроется в Happ, Incy или другом клиенте.
            </Text>
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  );
}

function LinkCard({
  link,
  selected,
  selectionMode,
  refreshing,
  onToggleSelect,
  onEdit,
  onCopy,
  onDuplicate,
  onTransfer,
  onDelete,
  onTogglePin,
  onRefresh,
  onQr,
}: {
  link: LinkRow;
  selected: boolean;
  selectionMode: boolean;
  refreshing: boolean;
  onToggleSelect: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onDuplicate: () => void;
  onTransfer: () => void;
  onDelete: () => void;
  onTogglePin: () => void;
  onRefresh: () => void;
  onQr: () => void;
}) {
  const meta = kindMeta(link.kind);
  const KindIcon = meta.icon;
  const user = link.user;
  const active = user?.userStatus === 'ACTIVE';
  const daysLeft = typeof user?.daysLeft === 'number' ? user.daysLeft : null;
  const expiring = Boolean(active && daysLeft !== null && daysLeft <= 7);
  const limit = Number(user?.trafficLimit || 0);
  const used = Number(user?.trafficUsed || 0);
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null;
  const url = linkUrl(link);
  const expiry = user?.expiresAt ? formatDate(user.expiresAt) : 'Бессрочно';
  const devices = link.device_limit > 0 ? `${link.devices_count} / ${link.device_limit}` : `${link.devices_count} устр.`;

  const stop = (callback: () => void) => (event: MouseEvent) => {
    event.stopPropagation();
    callback();
  };

  const handleCardClick = () => {
    if (selectionMode) onToggleSelect();
    else onEdit();
  };

  return (
    <Box
      className={[
        'ring-card',
        'links-card',
        link.pinned ? 'ring-card-pinned' : '',
        selected ? 'ring-card-active' : '',
        expiring ? 'is-expiring' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={handleCardClick}
    >
      <Group justify="space-between" wrap="nowrap" align="flex-start" gap="sm">
        {selectionMode ? (
          <button type="button" role="checkbox" aria-checked={selected} aria-label={`Выбрать ${link.title || link.code}`}
            onClick={stop(onToggleSelect)} className={`links-select${selected ? ' is-on' : ''}`}>
            {selected ? <IconCheck size={18} stroke={2.4} /> : null}
          </button>
        ) : (
          <Box className={`links-kind links-kind-${link.kind}`}>
            <KindIcon size={20} stroke={1.6} />
          </Box>
        )}

        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap="nowrap">
            <Text fw={600} size="sm" className="ring-truncate" style={{ minWidth: 0 }}>
              {link.title || link.code}
            </Text>
            {link.pinned ? <IconPin size={12} color="#22d3ee" style={{ flexShrink: 0 }} /> : null}
          </Group>
          <Group gap={6} wrap="wrap">
            <Badge size="xs" variant="light" color={meta.color} radius="sm">
              {meta.label}
            </Badge>
            <Text className="links-code" title={`/sub/${link.code}`}>
              /sub/{link.code}
            </Text>
          </Group>
        </Stack>

        {!selectionMode && (
          <Menu position="bottom-end" shadow="md" radius="md">
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="md"
                radius="md"
                aria-label="Действия с подпиской"
                onClick={(event) => event.stopPropagation()}
              >
                <IconDotsVertical size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>Подписка</Menu.Label>
              <Menu.Item leftSection={<IconPencil size={15} />} onClick={stop(onEdit)}>
                Настроить
              </Menu.Item>
              <Menu.Item leftSection={<IconLink size={15} />} onClick={stop(onCopy)}>
                Скопировать ссылку
              </Menu.Item>
              <Menu.Item leftSection={<IconQrcode size={15} />} onClick={stop(onQr)}>Показать QR-код</Menu.Item>
              <Menu.Item leftSection={<IconCopy size={15} />} onClick={stop(onDuplicate)}>
                Создать копию
              </Menu.Item>
              <Menu.Item leftSection={<IconArrowsRightLeft size={15} />} onClick={stop(onTransfer)}>
                Передать
              </Menu.Item>
              {link.kind === 'proxy' && (
                <Menu.Item
                  leftSection={<IconRefresh size={15} />}
                  onClick={stop(onRefresh)}
                  disabled={refreshing}
                >
                  {refreshing ? 'Обновление…' : 'Обновить ключи'}
                </Menu.Item>
              )}
              <Menu.Item leftSection={<IconPin size={15} />} onClick={stop(onTogglePin)}>
                {link.pinned ? 'Открепить' : 'Закрепить'}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item leftSection={<IconTrash size={15} />} color="red" onClick={stop(onDelete)}>
                Удалить
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      </Group>

      <Group gap="sm" wrap="wrap" className="links-meta">
        {user ? <StatusBadge status={user.userStatus} daysLeft={user.daysLeft} /> : null}
        <Box className="links-meta-item">
          <IconCalendar size={13} stroke={1.7} />
          <Text size="xs" c="dimmed">
            {expiry}
          </Text>
        </Box>
        <Box className="links-meta-item">
          <IconDevices size={13} stroke={1.7} />
          <Text size="xs" c="dimmed">
            {devices}
          </Text>
        </Box>
      </Group>

      {user ? (
        <Box className="links-traffic">
          <Group justify="space-between" mb={5} wrap="nowrap">
            <Text size="xs" c="dimmed">
              Трафик
            </Text>
            <Text size="xs" className="links-traffic-value">
              {formatTraffic(user.trafficUsed, user.trafficLimit)}
            </Text>
          </Group>
          {percent !== null ? (
            <Box className="links-bar">
              <Box className={`links-bar-fill${trafficTone(percent)}`} style={{ width: `${percent}%` }} />
            </Box>
          ) : (
            <Text size="xs" c="dimmed" style={{ fontSize: 11 }}>
              Без ограничений
            </Text>
          )}
        </Box>
      ) : null}

      {!selectionMode && (
        <Group gap={6} grow mt={12} className="links-quick">
          <UnstyledButton
            component="a"
            href={url}
            target="_blank"
            rel="noreferrer"
            className="links-quick-btn"
            onClick={(event) => {
              event.stopPropagation();
              haptic();
            }}
          >
            <IconExternalLink size={16} stroke={1.7} />
            <Text size="xs">Открыть</Text>
          </UnstyledButton>
          <UnstyledButton
            className="links-quick-btn"
            onClick={(event) => {
              event.stopPropagation();
              onCopy();
            }}
          >
            <IconCopy size={16} stroke={1.7} />
            <Text size="xs">Копировать</Text>
          </UnstyledButton>
          <UnstyledButton
            className="links-quick-btn is-primary"
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
          >
            <IconPencil size={16} stroke={1.7} />
            <Text size="xs">Настроить</Text>
          </UnstyledButton>
        </Group>
      )}
    </Box>
  );
}

function CreateLinkModal({
  opened,
  onClose,
  onSuccess,
}: {
  opened: boolean;
  onClose: () => void;
  onSuccess: (code: string) => void;
}) {
  const [kind, setKind] = useState<'static' | 'proxy'>('static');
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [keys, setKeys] = useState('');
  const [sources, setSources] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const keyLines = splitLines(keys);
  const sourceLines = splitLines(sources);

  const close = () => {
    if (creating) return;
    setError('');
    onClose();
  };

  const handleCreate = async () => {
    setError('');
    if (!title.trim()) {
      setError('Укажите название подписки');
      return;
    }
    const content = kind === 'static' ? keyLines : sourceLines;
    if (!content.length) {
      setError(kind === 'static' ? 'Добавьте хотя бы один ключ' : 'Добавьте хотя бы один источник');
      return;
    }
    if (kind === 'proxy' && content.some((value) => !/^https?:\/\//i.test(value))) {
      setError('Источники должны начинаться с http:// или https://');
      return;
    }
    const customCode = code.trim().toLowerCase();
    if (customCode && !/^[a-z0-9][a-z0-9_-]{0,23}$/.test(customCode)) {
      setError('Код: 1–24 символа, латиница, цифры, дефис или подчёркивание');
      return;
    }

    setCreating(true);
    try {
      const link = await api.createLink({
        kind,
        title: title.trim(),
        ...(customCode ? { code: customCode } : {}),
        ...(kind === 'static' ? { keys: content } : { sources: content }),
      });
      setTitle('');
      setCode('');
      setKeys('');
      setSources('');
      onSuccess(link.code);
    } catch (e: any) {
      setError(e?.message || 'Не удалось создать подписку');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={
        <Text fw={700} size="lg" className="ring-gradient-text" style={{ fontFamily: 'var(--ring-font-heading)' }}>
          Новая подписка
        </Text>
      }
      centered
      radius="lg"
      size="lg"
      closeOnClickOutside={!creating}
      closeOnEscape={!creating}
      overlayProps={{ backgroundOpacity: 0.65, blur: 3 }}
    >
      <Stack gap="md">
        <Box>
          <Text className="links-field-label">Тип подписки</Text>
          <Box className="links-kind-picker">
            <UnstyledButton
              type="button"
              className={`links-kind-option${kind === 'static' ? ' is-active' : ''}`}
              onClick={() => {
                setKind('static');
                setError('');
              }}
            >
              <Box className="links-kind-option-icon">
                <IconKey size={18} />
              </Box>
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={600}>
                  Статическая
                </Text>
                <Text size="xs" c="dimmed">
                  Свои ключи
                </Text>
              </Box>
            </UnstyledButton>
            <UnstyledButton
              type="button"
              className={`links-kind-option${kind === 'proxy' ? ' is-active' : ''}`}
              onClick={() => {
                setKind('proxy');
                setError('');
              }}
            >
              <Box className="links-kind-option-icon">
                <IconCloud size={18} />
              </Box>
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={600}>
                  Прокси
                </Text>
                <Text size="xs" c="dimmed">
                  Источники
                </Text>
              </Box>
            </UnstyledButton>
          </Box>
        </Box>

        <TextInput
          label="Название"
          placeholder="Например, Моя подписка"
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          maxLength={60}
          required
        />

        <TextInput
          label="Код ссылки"
          description="Необязательно. Если оставить пустым, код создастся автоматически."
          placeholder="my-sub"
          value={code}
          onChange={(event) => setCode(event.currentTarget.value)}
          maxLength={24}
          leftSection={<Text size="xs" c="dimmed">/sub/</Text>}
          leftSectionWidth={42}
          styles={{ description: { fontSize: 11 } }}
        />

        <ResizableTextarea
          label={kind === 'static' ? 'Ключи' : 'Источники'}
          description={
            kind === 'static'
              ? `Добавлено: ${keyLines.length} · каждый ключ с новой строки`
              : `Добавлено: ${sourceLines.length} · один URL на строку`
          }
          placeholder={kind === 'static' ? 'vless://...' : 'https://example.com/sub'}
          minRows={4}
          maxRows={10}
          value={kind === 'static' ? keys : sources}
          onChange={(event) => {
            if (kind === 'static') setKeys(event.currentTarget.value);
            else setSources(event.currentTarget.value);
          }}
        />

        {error ? (
          <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
            {error}
          </Alert>
        ) : null}

        <Group justify="flex-end" gap="xs" mt={4}>
          <Button variant="light" onClick={close} disabled={creating}>
            Отмена
          </Button>
          <Button className="ring-gradient-btn" onClick={handleCreate} loading={creating}>
            Создать
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function TransferModal({
  link,
  onClose,
  onTransferred,
}: {
  link: LinkRow | null;
  onClose: () => void;
  onTransferred: () => void;
}) {
  const [recipient, setRecipient] = useState('');
  const [error, setError] = useState('');
  const [transferring, setTransferring] = useState(false);

  useEffect(() => {
    if (link) {
      setRecipient('');
      setError('');
    }
  }, [link]);

  const handleTransfer = async () => {
    if (!link) return;
    const recipientId = Number(recipient);
    if (!Number.isInteger(recipientId) || recipientId <= 0) {
      setError('Введите корректный Telegram ID');
      return;
    }
    setTransferring(true);
    setError('');
    try {
      await api.transferLink(link.code, recipientId);
      onTransferred();
    } catch (e: any) {
      setError(e?.message || 'Не удалось передать подписку');
    } finally {
      setTransferring(false);
    }
  };

  return (
    <Modal
      opened={Boolean(link)}
      onClose={() => {
        if (!transferring) onClose();
      }}
      title={<Text fw={700} size="lg">Передать подписку</Text>}
      centered
      radius="lg"
      closeOnClickOutside={!transferring}
      closeOnEscape={!transferring}
      overlayProps={{ backgroundOpacity: 0.65, blur: 3 }}
    >
      {link ? (
        <Stack gap="md">
          <Box className="links-transfer-target">
            <Box className={`links-kind links-kind-${link.kind}`}>
              <IconArrowsRightLeft size={18} />
            </Box>
            <Box style={{ minWidth: 0 }}>
              <Text fw={600} size="sm" className="ring-truncate">
                {link.title || link.code}
              </Text>
              <Text size="xs" c="dimmed" className="ring-truncate">
                /sub/{link.code}
              </Text>
            </Box>
          </Box>

          <Text size="sm" c="dimmed" lh={1.6}>
            Получатель должен быть зарегистрирован в боте и не заблокирован. После передачи вы потеряете доступ к управлению подпиской.
          </Text>

          <TextInput
            label="Telegram ID получателя"
            placeholder="123456789"
            value={recipient}
            onChange={(event) => setRecipient(event.currentTarget.value.replace(/\D/g, ''))}
            inputMode="numeric"
            autoFocus
          />

          {error ? (
            <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
              {error}
            </Alert>
          ) : null}

          <Group justify="flex-end" gap="xs">
            <Button variant="light" onClick={onClose} disabled={transferring}>
              Отмена
            </Button>
            <Button
              className="ring-gradient-btn"
              onClick={handleTransfer}
              loading={transferring}
              disabled={!recipient}
            >
              Передать
            </Button>
          </Group>
        </Stack>
      ) : null}
    </Modal>
  );
}
