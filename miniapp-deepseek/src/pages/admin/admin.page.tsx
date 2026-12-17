import { useEffect, useRef, useState } from 'react';
import { Box, Card, Group, Stack, Text, Button, TextInput, Badge, Modal, SimpleGrid } from '@mantine/core';
import { IconShield, IconUsers, IconLink, IconBan, IconSearch } from '@tabler/icons-react';
import { api } from '@/api/client';
import { ResizableTextarea } from '@/components/ui/resizable-textarea';
import { PageHeading } from '@/components/ui/page-heading';

export function AdminPage() {
  const [stats, setStats] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [banModalOpen, setBanModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<number | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    api.adminStats().then(setStats).catch(() => {});
  }, []);

  const fetchUsers = async (q?: string) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const data = await api.adminUsers(q);
      if (requestId === requestRef.current) setUsers(data.users || []);
    } catch (e: any) {
      console.error(e);
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };

  // Живой поиск: запрос уходит по мере ввода, с задержкой на набор.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchUsers(search.trim() || undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const handleSearch = () => fetchUsers(search.trim() || undefined);

  const handleBan = async (userId: number, action: 'ban' | 'unban', reason?: string) => {
    try {
      await api.adminBan(userId, action, reason);
      fetchUsers(search || undefined);
      setBanModalOpen(false);
      setSelectedUser(null);
    } catch (e: any) {
      alert('Ошибка: ' + (e.message || ''));
    }
  };

  return (
    <Stack gap="md" className="admin-page ring-fade-in">
      <PageHeading eyebrow="Управление" title="Администратор" description="Пользователи и подписки. Полная картина." actions={<span className="studio-heading-icon"><IconShield size={23} stroke={1.5} /></span>} />
      {/* Admin Hero */}
      <Box className="ring-hero studio-admin-hero">
        <Group gap="xs" mb="md">
          <IconShield size={24} color="#22d3ee" stroke={1.5} />
          <Text fw={700} size="lg" className="ring-gradient-text" style={{ fontFamily: 'var(--ring-font-heading)' }}>
            Обзор сервиса
          </Text>
        </Group>
        {stats && (
          <SimpleGrid cols={2} spacing="sm">
            <Box className="ring-stat">
              <Text className="ring-stat-value">{stats.total_users}</Text>
              <Text className="ring-stat-label">Пользователей</Text>
            </Box>
            <Box className="ring-stat">
              <Text className="ring-stat-value">{stats.total_links}</Text>
              <Text className="ring-stat-label">Ссылок</Text>
            </Box>
          </SimpleGrid>
        )}
      </Box>

      {/* Users Section */}
      <Group gap="xs" mb={4}>
        <IconUsers size={18} color="#22d3ee" stroke={1.5} />
        <Text fw={600} size="sm" style={{ fontFamily: 'var(--ring-font-heading)' }}>
          Управление пользователями
        </Text>
      </Group>

      <Group gap="xs" wrap="nowrap">
        <TextInput
          placeholder="Поиск по ID или username..."
          leftSection={<IconSearch size={18} stroke={1.5} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          style={{ flex: 1 }}
        />
        <Button onClick={handleSearch} variant="light" color="cyan">
          Поиск
        </Button>
      </Group>

      {loading ? (
        <Text c="dimmed" ta="center" size="sm">Загрузка...</Text>
      ) : users.length === 0 ? (
        <Box py={40} ta="center">
          <Text c="dimmed" size="md">Пользователи не найдены</Text>
        </Box>
      ) : (
        <Stack gap="sm" className="ring-list">
          {users.map((user) => (
            <Card key={user.user_id} padding="sm" radius="lg">
              <Group justify="space-between" wrap="nowrap">
                <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                  <Group gap="xs" wrap="nowrap">
                    <Text fw={600} size="sm" className="ring-truncate">
                      {user.username || `ID ${user.user_id}`}
                    </Text>
                    {user.banned && <Badge size="xs" color="red" radius="sm" variant="light">Забанен</Badge>}
                  </Group>
                  <Text size="xs" c="dimmed" ff="var(--ring-font-mono)">ID: {user.user_id}</Text>
                  {user.links_count > 0 && (
                    <Text size="xs" c="dimmed">Ссылок: {user.links_count}</Text>
                  )}
                </Stack>
                <Button
                  size="xs"
                  variant="light"
                  color={user.banned ? 'green' : 'red'}
                  leftSection={<IconBan size={14} />}
                  onClick={() => {
                    setSelectedUser(user.user_id);
                    if (user.banned) {
                      handleBan(user.user_id, 'unban');
                    } else {
                      setBanModalOpen(true);
                    }
                  }}
                >
                  {user.banned ? 'Разбанить' : 'Забанить'}
                </Button>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <BanModal
        opened={banModalOpen}
        userId={selectedUser}
        onClose={() => {
          setBanModalOpen(false);
          setSelectedUser(null);
        }}
        onBan={handleBan}
      />
    </Stack>
  );
}

function BanModal({ opened, userId, onClose, onBan }: { opened: boolean; userId: number | null; onClose: () => void; onBan: (userId: number, action: 'ban', reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={700} size="lg" style={{ fontFamily: 'var(--ring-font-heading)' }}>Забанить пользователя</Text>}
      centered
      radius="lg"
    >
      <Stack gap="md">
        <ResizableTextarea
          label="Причина (необязательно)"
          placeholder="Нарушение правил..."
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          minRows={3}
        />
        <Group justify="flex-end" gap="xs">
          <Button variant="light" onClick={onClose}>Отмена</Button>
          <Button color="red" onClick={() => { if (userId) onBan(userId, 'ban', reason); }}>Забанить</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
