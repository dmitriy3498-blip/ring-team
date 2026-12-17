import { useEffect, useMemo, useState } from 'react';
import { OrbitArt, PageHeading } from '@/components/ui/page-heading';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconActivity,
  IconAlertCircle,
  IconBrandGithub,
  IconCheck,
  IconCloud,
  IconCopy,
  IconExternalLink,
  IconLink,
  IconPlayerPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconTrash,
  IconWand,
  IconX,
} from '@tabler/icons-react';
import { api, ParserState } from '@/api/client';
import { ResizableTextarea } from '@/components/ui/resizable-textarea';
import { formatDateTime } from '@/utils/date';

const CHECK_LABELS: Record<string, string> = {
  xray: 'Xray — полная проверка',
  singbox: 'Sing-box — TLS/TCP',
  urltest: 'URL-test — TCP до 3 с',
  ws: 'WebSocket — HTTP Upgrade',
  reality: 'REALITY — TLS',
};

type ParserTab = 'overview' | 'sources' | 'subscription' | 'status' | 'github' | 'report';

interface ConfirmRequest {
  title: string;
  description: string;
  label: string;
  danger?: boolean;
  run: () => void;
}

function haptic(style: 'light' | 'medium' = 'light') {
  try {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred(style);
  } catch {}
}

function copyText(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {});
  haptic();
}

export function ParserPage() {
  const [data, setData] = useState<ParserState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [prefix, setPrefix] = useState('');
  const [statusName, setStatusName] = useState('');
  const [ghUrl, setGhUrl] = useState('');
  const [ghToken, setGhToken] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [newSources, setNewSources] = useState('');
  const [tab, setTab] = useState<ParserTab>('overview');
  const [query, setQuery] = useState('');
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);

  const applyState = (next: ParserState) => {
    setData(next);
  };

  const syncFields = (next: ParserState) => {
    setPrefix(next.prefix || '');
    setStatusName(next.status_name || '');
    setGhUrl(next.gh_url || '');
  };

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const next = await api.parser();
      applyState(next);
      syncFields(next);
    } catch (e: any) {
      setError(e?.message || 'Не удалось загрузить настройки парсера');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(''), 3500);
  };

  const runAction = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e: any) {
      setError(e?.message || 'Не удалось выполнить действие');
    } finally {
      setBusy('');
    }
  };

  const saveSettings = (fields: Parameters<typeof api.parserSettings>[0], message = 'Сохранено') =>
    runAction('settings', async () => {
      const next = await api.parserSettings(fields);
      applyState(next);
      if ('prefix' in fields) setPrefix(next.prefix || '');
      if ('status_name' in fields) setStatusName(next.status_name || '');
      if ('gh_url' in fields) setGhUrl(next.gh_url || '');
      flash(message);
    });

  const addSources = () =>
    runAction('add', async () => {
      const urls = newSources.split('\n').map((line) => line.trim()).filter(Boolean);
      if (!urls.length) throw new Error('Добавьте хотя бы одну ссылку');
      const result = await api.parserSources({ action: 'add', urls });
      applyState(result.state);
      setNewSources('');
      setAddOpen(false);
      flash(`Добавлено источников: ${result.added || 0}`);
      haptic('medium');
    });

  const removeSource = (id: string) =>
    runAction(`remove:${id}`, async () => {
      const result = await api.parserSources({ action: 'remove', id });
      applyState(result.state);
      flash('Источник удалён');
      haptic();
    });

  const askClearSources = () => {
    setConfirmRequest({
      title: 'Очистить источники?',
      description: 'Все добавленные ссылки парсера будут удалены. Это действие нельзя отменить.',
      label: 'Очистить',
      danger: true,
      run: () =>
        runAction('clear', async () => {
          const result = await api.parserSources({ action: 'clear' });
          applyState(result.state);
          flash('Источники очищены');
        }),
    });
  };

  const createSubscription = (action: 'create' | 'recreate') =>
    runAction('subscription', async () => {
      const result = await api.parserSubscription(action);
      applyState(result.state);
      flash('Ссылка подписки готова');
      if (result.url) copyText(result.url);
    });

  const statusAction = (action: 'create' | 'recreate' | 'toggle' | 'delete' | 'check', enabled?: boolean) =>
    runAction(`status:${action}`, async () => {
      const result = await api.parserStatus({ action, enabled });
      if (result.state) applyState(result.state);
      if (action === 'check') {
        flash('Проверка статуса запущена');
        window.setTimeout(() => load(true), 5000);
      } else if (action === 'delete') {
        flash('Страница статуса удалена');
      } else {
        flash('Готово');
      }
    });

  const askDeleteStatus = () => {
    setConfirmRequest({
      title: 'Удалить страницу статуса?',
      description: 'Страница статуса и вся история проверок будут удалены без возможности восстановления.',
      label: 'Удалить',
      danger: true,
      run: () => statusAction('delete'),
    });
  };

  const saveGithub = () =>
    runAction('github', async () => {
      const fields: Parameters<typeof api.parserSettings>[0] = { gh_url: ghUrl.trim() };
      if (ghToken.trim()) fields.gh_token = ghToken.trim();
      const next = await api.parserSettings(fields);
      applyState(next);
      setGhUrl(next.gh_url || '');
      setGhToken('');
      flash('Настройки GitHub сохранены');
    });

  const askResetGithub = () => {
    setConfirmRequest({
      title: 'Сбросить настройки GitHub?',
      description: 'Сохранённые адрес файла и токен будут удалены. Публикация ключей в GitHub остановится.',
      label: 'Сбросить',
      danger: true,
      run: () =>
        runAction('github-reset', async () => {
          const next = await api.parserSettings({ gh_url: '', gh_token: '' });
          applyState(next);
          setGhUrl('');
          setGhToken('');
          flash('Настройки GitHub сброшены');
        }),
    });
  };

  const runNow = () =>
    runAction('run', async () => {
      await api.parserRun(false);
      flash('Проверка запущена. Результат появится в отчёте.');
      window.setTimeout(() => load(true), 5000);
    });

  const sources = useMemo(() => {
    const list = data?.sources ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((source) => source.url.toLowerCase().includes(needle));
  }, [data?.sources, query]);

  if (loading) {
    return (
      <Stack gap="md">
        <Skeleton height={190} radius="xl" />
        <Skeleton height={44} radius="xl" />
        <Skeleton height={180} radius="lg" />
        <Skeleton height={140} radius="lg" />
      </Stack>
    );
  }

  if (!data) {
    return (
      <Stack gap="md">
        <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
          {error || 'Парсер недоступен'}
        </Alert>
        <Button variant="light" onClick={() => load()}>Повторить</Button>
      </Stack>
    );
  }

  const sourceLimit = data.source_limit > 0 ? `до ${data.source_limit}` : 'без ограничения';
  const statusReady = Boolean(data.status?.exists);
  const subscriptionReady = Boolean(data.subscription?.exists);

  const tabs: Array<{ id: ParserTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Обзор' },
    { id: 'sources', label: 'Источники', count: data.sources.length },
    { id: 'subscription', label: 'Подписка' },
    { id: 'status', label: 'Статус', count: data.status?.working_count ?? undefined },
    { id: 'github', label: 'GitHub' },
    ...(data.last_report ? [{ id: 'report' as ParserTab, label: 'Отчёт' }] : []),
  ];

  return (
    <Stack gap="md" className="parser-page" style={{ paddingBottom: 72 }}>
      <PageHeading eyebrow="Автоматизация" title="Парсер" description="Собирает ключи. Освобождает ваше время." actions={
        <ActionIcon variant="light" color="gray" size={44} radius="xl" aria-label="Обновить состояние парсера" loading={busy === 'reload'} onClick={() => runAction('reload', () => load(true))}>
          <IconRefresh size={19} stroke={1.7} />
        </ActionIcon>
      } />
      <Group grow className="parser-primary-actions">
        <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setAddOpen(true)} disabled={Boolean(busy)}>
          Добавить источник
        </Button>
        <Button className="ring-gradient-btn" leftSection={<IconPlayerPlay size={16} />} onClick={runNow}
          loading={busy === 'run'} disabled={Boolean(busy) || data.sources.length === 0}>Проверить сейчас</Button>
      </Group>
      {data.sources.length === 0 && <Text size="xs" c="dimmed">Добавьте источник, затем запустите проверку.</Text>}
      <details className="links-summary">
        <summary>{data.enabled ? 'Автосбор включён' : 'Автосбор на паузе'} · {data.sources.length} источников</summary>
      <Box className="ring-hero links-hero studio-parser-hero ring-fade-in">
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap" className="studio-tool-intro">
            <Box style={{ minWidth: 0 }}>
              <Text
                fw={700}
                size="lg"
                className="studio-tool-title"
                style={{ fontFamily: 'var(--ring-font-heading)' }}
              >
                Меньше рутины.<br />Больше возможностей.
              </Text>
              <Text size="xs" c="dimmed" mt={3}>
                Сбор, проверка и автообновление
              </Text>
            </Box>
            <OrbitArt variant="parser" />
          </Group>
          <Group gap={6} wrap="nowrap">
            <Badge variant="light" color={data.enabled ? 'green' : 'gray'} radius="sm">
              {data.enabled ? 'Авто' : 'Пауза'}
            </Badge>
            <Text size="xs" c="dimmed">{data.enabled ? 'Автосбор включён' : 'Готов к запуску'}</Text>
          </Group>

          <SimpleGrid cols={3} spacing={8}>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(data.sources.length)}>
                {data.sources.length}
              </Text>
              <Text className="ring-stat-label links-stat-label">Источников</Text>
            </Box>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(data.status?.working_count ?? 0)}>
                {data.status?.working_count ?? 0}
              </Text>
              <Text className="ring-stat-label links-stat-label">Рабочих</Text>
            </Box>
            <Box className="ring-stat links-stat">
              <Text className="ring-stat-value links-stat-value" title={String(data.status?.keys_count ?? 0)}>
                {data.status?.keys_count ?? 0}
              </Text>
              <Text className="ring-stat-label links-stat-label">Ключей</Text>
            </Box>
          </SimpleGrid>

          <Box>
            <Group justify="space-between" mb={6} wrap="nowrap">
              <Text size="xs" c="dimmed">Следующий запуск</Text>
              <Text size="xs" fw={600} className="links-traffic-value">
                {data.next_run ? formatDateTime(data.next_run) : 'выключен'}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              Интервал: {data.interval_h} ч
              {data.last_run ? ` · последний запуск: ${formatDateTime(data.last_run)}` : ''}
            </Text>
          </Box>
        </Stack>
      </Box>
      </details>

      {error ? (
        <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light" radius="md">
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Button size="xs" variant="light" color="red" onClick={() => load(true)}>
              Повторить
            </Button>
          </Stack>
        </Alert>
      ) : null}
      {notice ? (
        <Alert icon={<IconCheck size={16} />} color="green" variant="light" radius="md">
          {notice}
        </Alert>
      ) : null}

      <Box className="links-filters links-filter-wrap" role="group" aria-label="Разделы парсера">
        {tabs.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`links-filter${tab === item.id ? ' is-active' : ''}`}
            aria-pressed={tab === item.id}
            onClick={() => {
              setTab(item.id);
              haptic();
            }}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && item.count > 0 ? (
              <span className="links-filter-count">{item.count}</span>
            ) : null}
          </button>
        ))}
      </Box>

      {tab === 'overview' && (
        <Box className="ring-card parser-card ring-fade-in">
          <Group gap="xs" mb="md">
            <IconSettings size={17} color="#22d3ee" />
            <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
              Автозапуск
            </Text>
            <Box style={{ flex: 1 }} />
            <Switch
              checked={data.enabled}
              disabled={busy === 'settings'}
              onChange={(event) => saveSettings({ enabled: event.currentTarget.checked })}
            />
          </Group>
          <Stack gap="sm">
            <Select
              label="Интервал"
              data={data.intervals.map((hours) => ({ value: String(hours), label: `${hours} ч` }))}
              value={String(data.interval_h)}
              allowDeselect={false}
              disabled={busy === 'settings'}
              onChange={(value) => value && saveSettings({ interval_h: Number(value) })}
              radius="md"
            />
            <Select
              label="Режим проверки"
              data={data.check_types.map((type) => ({ value: type, label: CHECK_LABELS[type] || type }))}
              value={data.check_type}
              allowDeselect={false}
              disabled={busy === 'settings'}
              onChange={(value) => value && saveSettings({ check_type: value })}
              radius="md"
            />
          </Stack>
        </Box>
      )}

      {tab === 'sources' && (
        <Stack gap="sm" className="ring-fade-in">
          <Group justify="space-between" align="center" gap="xs">
            <Text size="xs" c="dimmed">
              {query.trim()
                ? `Найдено: ${sources.length} из ${data.sources.length}`
                : `Всего источников: ${data.sources.length}`}
            </Text>
            <Badge variant="light" color="cyan" radius="sm" size="sm">
              {data.sources.length} / {sourceLimit}
            </Badge>
          </Group>

          <TextInput
            placeholder="Поиск по ссылке"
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

          {data.sources.length === 0 ? (
            <Box className="links-empty ring-fade-in">
              <Box className="links-empty-icon">
                <IconCloud size={30} stroke={1.4} />
              </Box>
              <Text fw={600} size="md">Пока нет источников</Text>
              <Text size="sm" c="dimmed" ta="center" maw={280}>
                Добавьте ссылки на подписки или конфиги — парсер соберёт из них ключи.
              </Text>
              <Button mt="xs" variant="light" color="cyan" onClick={() => setAddOpen(true)}>
                Добавить источник
              </Button>
            </Box>
          ) : sources.length === 0 ? (
            <Box className="links-empty ring-fade-in">
              <Box className="links-empty-icon">
                <IconSearch size={30} stroke={1.4} />
              </Box>
              <Text fw={600} size="md">Ничего не найдено</Text>
              <Text size="sm" c="dimmed" ta="center" maw={280}>
                Измените поисковый запрос.
              </Text>
              <Button mt="xs" variant="light" color="cyan" onClick={() => setQuery('')}>
                Сбросить поиск
              </Button>
            </Box>
          ) : (
            <Stack gap="sm" className="ring-list">
              {sources.map((source) => (
                <Box key={source.id} className="ring-card parser-source">
                  <Group wrap="nowrap" gap="xs">
                    <Box className="parser-source-icon">
                      <IconCloud size={17} stroke={1.7} />
                    </Box>
                    <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                      <Text size="xs" c="dimmed">
                        Источник {data.sources.findIndex((item) => item.id === source.id) + 1}
                      </Text>
                      <Text className="links-code ring-truncate" title={source.url}>
                        {source.url}
                      </Text>
                    </Stack>
                    <ActionIcon
                      size="md"
                      radius="md"
                      variant="light"
                      color="red"
                      aria-label="Удалить источник"
                      loading={busy === `remove:${source.id}`}
                      onClick={() => removeSource(source.id)}
                    >
                      <IconTrash size={15} />
                    </ActionIcon>
                  </Group>
                </Box>
              ))}
            </Stack>
          )}

          {data.sources.length > 0 ? (
            <Group gap="xs" grow>
              <Button
                size="sm"
                variant="light"
                color="cyan"
                leftSection={<IconPlus size={15} />}
                onClick={() => setAddOpen(true)}
                radius="md"
              >
                Добавить
              </Button>
              <Button
                size="sm"
                variant="light"
                color="red"
                onClick={askClearSources}
                loading={busy === 'clear'}
                radius="md"
              >
                Очистить
              </Button>
            </Group>
          ) : null}
        </Stack>
      )}

      {tab === 'subscription' && (
        <Box className="ring-card parser-card ring-fade-in">
          <Group gap="xs" mb="md">
            <IconLink size={17} color="#22d3ee" />
            <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
              Подписка парсера
            </Text>
            {subscriptionReady ? (
              <Badge size="xs" variant="light" color="green" radius="sm" ml="auto">
                Готова
              </Badge>
            ) : null}
          </Group>
          {subscriptionReady && data.subscription?.url ? (
            <Stack gap="sm">
              <Text size="xs" c="dimmed">
                Ссылка обновляется результатом проверки.
              </Text>
              <Box className="parser-code" role="textbox" aria-readonly="true">
                <code>{data.subscription.url}</code>
              </Box>
              <Group gap="xs" grow>
                <Button
                  size="sm"
                  variant="light"
                  color="cyan"
                  leftSection={<IconCopy size={15} />}
                  onClick={() => copyText(data.subscription!.url!)}
                  radius="md"
                >
                  Копировать
                </Button>
                <Button
                  size="sm"
                  variant="light"
                  color="gray"
                  component="a"
                  href={data.subscription.url}
                  target="_blank"
                  leftSection={<IconExternalLink size={15} />}
                  radius="md"
                >
                  Открыть
                </Button>
              </Group>
            </Stack>
          ) : (
            <Stack gap="sm">
              <Text size="sm" c="dimmed" lh={1.6}>
                {data.subscription?.code
                  ? 'Ссылка была удалена. Создайте новую — настройки страницы сохранятся.'
                  : 'Ссылка появится после создания или первого запуска.'}
              </Text>
              <Button
                size="sm"
                leftSection={<IconPlus size={16} />}
                onClick={() => createSubscription('create')}
                loading={busy === 'subscription'}
                className="ring-gradient-btn"
                radius="md"
              >
                Создать ссылку
              </Button>
            </Stack>
          )}
        </Box>
      )}

      {tab === 'status' && (
        <Box className="ring-card parser-card ring-fade-in">
          <Group justify="space-between" mb="md" wrap="nowrap">
            <Group gap="xs">
              <IconActivity size={17} color="#22d3ee" />
              <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
                Статус VPN
              </Text>
            </Group>
            {statusReady ? (
              <Switch
                checked={data.status_on}
                onChange={(event) => statusAction('toggle', event.currentTarget.checked)}
              />
            ) : null}
          </Group>
          {statusReady && data.status ? (
            <Stack gap="sm">
              <Group gap={6} wrap="wrap">
                <Badge size="xs" variant="light" color="cyan" radius="sm">
                  Серверов: {data.status.keys_count}
                </Badge>
                <Badge size="xs" variant="light" color="green" radius="sm">
                  Рабочих: {data.status.working_count}
                </Badge>
                {data.status.last_check ? (
                  <Text size="xs" c="dimmed">
                    проверено: {formatDateTime(data.status.last_check)}
                  </Text>
                ) : null}
              </Group>
              <Box className="parser-code" role="textbox" aria-readonly="true">
                <code>{data.status.url}</code>
              </Box>
              <Group gap="xs" grow>
                <Button
                  size="sm"
                  variant="light"
                  color="cyan"
                  leftSection={<IconCopy size={15} />}
                  onClick={() => copyText(data.status!.url)}
                  radius="md"
                >
                  Копировать
                </Button>
                <Button
                  size="sm"
                  variant="light"
                  color="gray"
                  leftSection={<IconRefresh size={15} />}
                  onClick={() => statusAction('check')}
                  loading={busy === 'status:check'}
                  radius="md"
                >
                  Проверить
                </Button>
              </Group>
              <Group justify="space-between" align="flex-end" gap="xs" wrap="nowrap">
                <TextInput
                  label="Название страницы"
                  value={statusName}
                  maxLength={60}
                  radius="md"
                  onChange={(event) => setStatusName(event.currentTarget.value)}
                  style={{ flex: 1 }}
                />
                <Button
                  size="sm"
                  variant="light"
                  color="cyan"
                  onClick={() => saveSettings({ status_name: statusName.trim() })}
                  loading={busy === 'settings'}
                  disabled={!statusName.trim() || statusName.trim() === data.status_name}
                  radius="md"
                >
                  Сохранить
                </Button>
              </Group>
              <Button
                size="sm"
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={15} />}
                onClick={askDeleteStatus}
                loading={busy === 'status:delete'}
                radius="md"
              >
                Удалить страницу
              </Button>
            </Stack>
          ) : (
            <Stack gap="sm">
              <Text size="sm" c="dimmed" lh={1.6}>
                Отдельная страница со списком серверов и историей проверок.
              </Text>
              <Button
                size="sm"
                variant="light"
                color="cyan"
                leftSection={<IconPlus size={16} />}
                onClick={() => statusAction('create')}
                loading={busy === 'status:create'}
                radius="md"
              >
                Создать страницу
              </Button>
            </Stack>
          )}
        </Box>
      )}

      {tab === 'github' && (
        <Stack gap="md" className="ring-fade-in">
          <Box className="ring-card parser-card">
            <Group gap="xs" mb="md">
              <IconBrandGithub size={17} color="#22d3ee" />
              <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
                GitHub
              </Text>
            </Group>
            <Stack gap="sm">
              <TextInput
                label="Файл .txt"
                placeholder="https://github.com/user/repo/blob/main/keys.txt"
                value={ghUrl}
                onChange={(event) => setGhUrl(event.currentTarget.value)}
                radius="md"
              />
              <TextInput
                label="Токен"
                type="password"
                placeholder={data.gh_token_set ? 'Токен сохранён — оставьте пустым' : 'ghp_...'}
                value={ghToken}
                onChange={(event) => setGhToken(event.currentTarget.value)}
                radius="md"
              />
              <Group gap="xs" grow>
                <Button
                  size="sm"
                  variant="light"
                  color="cyan"
                  onClick={saveGithub}
                  loading={busy === 'github'}
                  radius="md"
                >
                  Сохранить
                </Button>
                {data.gh_token_set || data.gh_url ? (
                  <Button
                    size="sm"
                    variant="light"
                    color="red"
                    onClick={askResetGithub}
                    loading={busy === 'github-reset'}
                    radius="md"
                  >
                    Сбросить
                  </Button>
                ) : null}
              </Group>
            </Stack>
          </Box>

          <Box className="ring-card parser-card">
            <Group gap="xs" mb="md">
              <IconActivity size={17} color="#22d3ee" />
              <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
                Приписка
              </Text>
            </Group>
            <ResizableTextarea
              placeholder="Текст перед списком ключей (необязательно)"
              minRows={3}
              maxLength={500}
              value={prefix}
              onChange={(event) => setPrefix(event.currentTarget.value)}
            />
            <Group justify="space-between" mt="xs">
              <Text size="xs" c="dimmed">{prefix.length} / 500</Text>
              <Button
                size="xs"
                variant="light"
                color="cyan"
                onClick={() => saveSettings({ prefix })}
                loading={busy === 'settings'}
                disabled={prefix === data.prefix}
                radius="md"
              >
                Сохранить
              </Button>
            </Group>
          </Box>
        </Stack>
      )}

      {tab === 'report' && data.last_report ? (
        <Box className="ring-card parser-card ring-fade-in">
          <Group gap="xs" mb="xs">
            <IconActivity size={17} color="#22d3ee" />
            <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
              Последний запуск
            </Text>
          </Group>
          <Text size="xs" c="dimmed" mb="xs">
            {data.last_run ? formatDateTime(data.last_run) : ''}
          </Text>
          <Text size="xs" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
            {data.last_report}
          </Text>
        </Box>
      ) : null}

      <Modal
        opened={addOpen}
        onClose={() => setAddOpen(false)}
        title={<Text fw={700} size="lg" className="ring-gradient-text">Добавить источники</Text>}
        centered
        radius="lg"
        classNames={{
          content: 'set-modal',
          header: 'set-modal-head',
          title: 'set-modal-heading',
          body: 'set-modal-body',
          close: 'set-modal-close',
        }}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <ResizableTextarea
            label="Ссылки (каждая с новой строки)"
            placeholder="https://example.com/sub"
            minRows={5}
            value={newSources}
            onChange={(event) => setNewSources(event.currentTarget.value)}
          />
          <Text size="xs" c="dimmed">Лимит: {sourceLimit} источников.</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="light" onClick={() => setAddOpen(false)} disabled={busy === 'add'}>
              Отмена
            </Button>
            <Button onClick={addSources} loading={busy === 'add'} className="ring-gradient-btn">
              Добавить
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={Boolean(confirmRequest)}
        onClose={() => setConfirmRequest(null)}
        title={
          <Text fw={700} size="lg" className="ring-gradient-text">
            {confirmRequest?.title || 'Подтвердите действие'}
          </Text>
        }
        centered
        radius="lg"
        classNames={{
          content: 'set-modal',
          header: 'set-modal-head',
          title: 'set-modal-heading',
          body: 'set-modal-body',
          close: 'set-modal-close',
        }}
        overlayProps={{ backgroundOpacity: 0.68, blur: 4 }}
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed" lh={1.6}>
            {confirmRequest?.description}
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="light" color="gray" onClick={() => setConfirmRequest(null)}>
              Отмена
            </Button>
            <Button
              color={confirmRequest?.danger ? 'red' : 'cyan'}
              onClick={() => {
                const action = confirmRequest?.run;
                setConfirmRequest(null);
                action?.();
              }}
            >
              {confirmRequest?.label || 'Продолжить'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
