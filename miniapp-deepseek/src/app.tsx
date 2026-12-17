import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, Box, Group, Stack, Text, Button, Modal } from '@mantine/core';
import { IconList, IconUser, IconShield, IconWand, IconLock } from '@tabler/icons-react';
import { api, getAppToken } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { LinksPage } from '@/pages/links/links.page';
import type { LinksViewState } from '@/pages/links/links.page';
import { EditPage } from '@/pages/edit/edit.page';
import { SettingsPage } from '@/pages/settings/settings.page';
import { AdminPage } from '@/pages/admin/admin.page';
import { ParserPage } from '@/pages/parser/parser.page';
import { EncryptPage } from '@/pages/encrypt/encrypt.page';

type Page = 'links' | 'edit' | 'settings' | 'admin' | 'parser' | 'encrypt';

export function App() {
  const { isReady, init, firstName, userId } = useAuthStore();
  const [page, setPage] = useState<Page>('links');
  const [editCode, setEditCode] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [requiredChannels, setRequiredChannels] = useState<any[]>([]);
  const [authError, setAuthError] = useState('');
  const [offline, setOffline] = useState(false);
  const [linksView, setLinksView] = useState<LinksViewState>({ query: '', filter: 'all', sort: null });
  const editorState = useRef({ dirty: false, saving: false });
  const [pendingPage, setPendingPage] = useState<Page | null>(null);
  const onEditorStateChange = useCallback((state: { dirty: boolean; saving: boolean }) => {
    editorState.current = state;
  }, []);
  const changePage = (next: Page) => {
    setPage(next);
    setEditCode(null);
  };
  const navigate = (next: Page) => {
    if (editorState.current.saving) return;
    if (editorState.current.dirty) {
      setPendingPage(next);
      return;
    }
    try { window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('light'); } catch {}
    changePage(next);
  };
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    init();
    api.settings().then((settings) => {
      setLinksView((current) => current.sort === null ? { ...current, sort: settings.sort || 'new' } : current);
    }).catch(() => {});
    const authHeaders: Record<string, string> = {
      'X-Telegram-Init-Data': window.Telegram?.WebApp?.initData || '',
    };
    const appToken = getAppToken();
    if (appToken) authHeaders['X-App-Token'] = appToken;
    // Check access
    fetch('/api/miniapp/check-access', { headers: authHeaders })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setAuthError('Не удалось подтвердить вход через Telegram. Закройте и откройте Mini App заново.');
          return;
        }
        if (!data.has_access) {
          setAccessDenied(true);
          setRequiredChannels(data.channels || []);
        }
      })
      .catch(() => {
        // Нет связи с сервером — не блокируем приложение: шифровка/дешифровка
        // работает офлайн, остальные запросы повторятся, когда появится связь.
        setOffline(true);
      });
    
    // Check admin
    fetch('/api/miniapp/admin/stats', { headers: authHeaders })
      .then((res) => res.ok && setIsAdmin(true))
      .catch(() => {});

    // Ссылки happ://, incy://, v2ray://, v2raytun://, открытые через приложение
    // Ring Team: переключаемся на страницу шифровки с предзаполненным полем.
    const onIncomingLink = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail) {
        (window as any).__RING_INCOMING_LINK__ = detail;
      }
      navigateRef.current('encrypt');
    };
    window.addEventListener('ring-incoming-link', onIncomingLink);

    // Связь восстановилась — убираем офлайн-плашку.
    const onOnline = () => setOffline(false);
    window.addEventListener('ring-online', onOnline);

    return () => {
      window.removeEventListener('ring-incoming-link', onIncomingLink);
      window.removeEventListener('ring-online', onOnline);
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [page, editCode]);

  useEffect(() => {
    const back = window.Telegram?.WebApp?.BackButton;
    if (!back) return;
    const goBack = () => navigateRef.current('links');
    if (page === 'edit') { back.show(); back.onClick(goBack); }
    else back.hide();
    return () => { back.offClick(goBack); back.hide(); };
  }, [page]);

  // Android WebView calls this function for the hardware/system Back button.
  // Return true when the Mini App consumed the navigation; the native shell
  // shows its exit menu only when the current page is already the root.
  useEffect(() => {
    window.__ringNativeBack = () => {
      if (page === 'links') return false;
      navigateRef.current('links');
      return true;
    };
    return () => { delete window.__ringNativeBack; };
  }, [page]);

  // Загрузочного экрана в миниапе нет: нативный сплэш — только в APK.
  // Пока авторизация не готова, просто ничего не рисуем (тёмный фон).
  if (!isReady) {
    return null;
  }

  if (authError) {
    return (
      <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100dvh', background: 'var(--ring-bg)', padding: 24 }}>
        <Stack align="center" gap="lg" style={{ maxWidth: 380, width: '100%' }}>
          <Box style={{
            width: 72,
            height: 72,
            borderRadius: 20,
            background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.15), rgba(245, 158, 11, 0.1))',
            border: '1px solid rgba(239, 68, 68, 0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 32,
          }}>
            🔐
          </Box>
          <Text size="lg" fw={700} ta="center" className="ring-gradient-text">
            Нет доступа
          </Text>
          <Text size="sm" c="dimmed" ta="center" lh={1.6}>
            {authError}
          </Text>
          <Button
            onClick={() => window.location.reload()}
            className="ring-gradient-btn"
            fullWidth
            size="md"
          >
            Повторить
          </Button>
        </Stack>
      </Box>
    );
  }

  if (accessDenied) {
    return (
      <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100dvh', background: 'var(--ring-bg)', padding: 24 }}>
        <Stack align="center" gap="lg" style={{ maxWidth: 380, width: '100%' }}>
          <Box style={{
            width: 72,
            height: 72,
            borderRadius: 20,
            background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.15), rgba(245, 158, 11, 0.1))',
            border: '1px solid rgba(239, 68, 68, 0.2)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 32,
          }}>
            🔒
          </Box>
          <Text size="lg" fw={700} ta="center" className="ring-gradient-text">
            Доступ ограничен
          </Text>
          <Text size="sm" c="dimmed" ta="center" lh={1.6}>
            Для использования Mini App подпишитесь на обязательные каналы:
          </Text>
          <Stack gap="xs" style={{ width: '100%' }}>
            {requiredChannels.map((ch) => (
              <Button
                key={ch.id}
                component="a"
                href={ch.url}
                target="_blank"
                variant="light"
                fullWidth
                color="cyan"
                radius="md"
              >
                {ch.title || `Канал ${ch.id}`}
              </Button>
            ))}
          </Stack>
          <Button
            onClick={() => window.location.reload()}
            className="ring-gradient-btn"
            fullWidth
            size="md"
          >
            Проверить подписку
          </Button>
        </Stack>
      </Box>
    );
  }

  const navItems = [
    { id: 'links' as Page, label: 'Ссылки', icon: IconList },
    { id: 'encrypt' as Page, label: 'Шифровка', icon: IconLock },
    { id: 'parser' as Page, label: 'Парсер', icon: IconWand },
    { id: 'settings' as Page, label: 'Профиль', icon: IconUser },
  ];

  if (isAdmin) {
    navItems.push({ id: 'admin' as Page, label: 'Админ', icon: IconShield });
  }

  const navigation = navItems.map((item) => {
    const active = page === item.id || (item.id === 'links' && page === 'edit');
    const Icon = item.icon;
    return (
      <button key={item.id} type="button" className={`ring-nav-item${active ? ' is-active' : ''}`}
        aria-current={active ? 'page' : undefined} onClick={() => navigate(item.id)}>
        <span className="ring-nav-icon"><Icon size={21} stroke={1.7} /></span>
        <span className="ring-nav-label">{item.label}</span>
      </button>
    );
  });

  return (
    <AppShell
      header={{ height: 72 }}
      navbar={{ width: 224, breakpoint: 'md', collapsed: { mobile: true } }}
      footer={{ height: { base: 96, md: 0 } }}
      padding={0}
      styles={{
        main: {
          background: 'transparent',
          minHeight: '100dvh',
          position: 'relative',
          zIndex: 1,
        },
      }}
    >
      {/* Header */}
      <AppShell.Header className="ring-app-header">
        <Group h="100%" justify="space-between" wrap="nowrap" className="studio-header-inner">
          <button className="studio-brand" type="button" onClick={() => navigate('links')} aria-label="Ring Encrypt — главная">
            <span className="studio-brand-mark" aria-hidden="true"><i /><i /></span>
            <span className="studio-brand-name">ring<span>encrypt</span></span>
          </button>
          <Group gap="sm" wrap="nowrap">
            {offline && <span className="studio-offline-label">Офлайн</span>}
            <button type="button" className="studio-account" onClick={() => navigate('settings')} aria-label="Открыть профиль">
              <span className="studio-account-name">{firstName || `ID ${userId}`}</span>
              <span className="studio-account-avatar">{(firstName || 'R').slice(0, 1).toUpperCase()}</span>
            </button>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar className="studio-sidebar">
        <span className="studio-sidebar-label">Рабочее пространство</span>
        <nav aria-label="Основная навигация" className="studio-desktop-nav">{navigation}</nav>
        <div className="studio-sidebar-note"><span className="studio-brand-mark" aria-hidden="true"><i /><i /></span><p>Все подключения.<br />Одно пространство.</p><span>RING ENCRYPT</span></div>
      </AppShell.Navbar>

      {/* Main Content */}
      <AppShell.Main>
        {offline ? (
          <Box
            px="md"
            py={6}
            style={{
              background: 'rgba(245, 158, 11, 0.12)',
              borderBottom: '1px solid rgba(245, 158, 11, 0.25)',
            }}
          >
            <Text size="xs" c="orange" ta="center">
              Нет связи с сервером — шифровка и дешифровка работают офлайн
            </Text>
          </Box>
        ) : null}
        <Box className="ring-page-frame">
          <Box key={page + (editCode || '')} className="ring-fade-in">
            {page === 'links' && !editCode && (
              <LinksPage view={linksView} onViewChange={setLinksView} onEdit={(code) => { setEditCode(code); setPage('edit'); }} />
            )}
            {page === 'edit' && editCode && (
              <EditPage code={editCode} onNavigationStateChange={onEditorStateChange} onBack={() => { setEditCode(null); setPage('links'); }} />
            )}
            {page === 'encrypt' && <EncryptPage />}
            {page === 'parser' && <ParserPage />}
            {page === 'settings' && <SettingsPage />}
            {page === 'admin' && isAdmin && <AdminPage />}
          </Box>
        </Box>
      </AppShell.Main>

      {/* Bottom Navigation */}
      <AppShell.Footer className="ring-app-footer">
        <nav className="studio-mobile-nav" aria-label="Основная навигация">{navigation}</nav>
      </AppShell.Footer>
      <Modal opened={pendingPage !== null} onClose={() => setPendingPage(null)} title="Есть несохранённые изменения" centered>
        <Text size="sm">Сохраните подписку в редакторе или перейдите в другой раздел без сохранения.</Text>
        <Group justify="flex-end" mt="lg">
          <Button variant="light" onClick={() => setPendingPage(null)}>Продолжить редактирование</Button>
          <Button color="red" onClick={() => {
            if (pendingPage && !editorState.current.saving) {
              editorState.current = { dirty: false, saving: false };
              changePage(pendingPage);
              setPendingPage(null);
            }
          }}>Выйти без сохранения</Button>
        </Group>
      </Modal>
    </AppShell>
  );
}
