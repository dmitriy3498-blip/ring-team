import { Text, Group, Box } from '@mantine/core';
import { IconCheck, IconAlertCircle, IconX } from '@tabler/icons-react';

interface Props {
  status: string;
  daysLeft?: number | null;
}

export function StatusBadge({ status, daysLeft }: Props) {
  const isActive = status === 'ACTIVE';
  const days = typeof daysLeft === 'number' ? daysLeft : null;

  if (isActive && days !== null && days <= 0) {
    return (
      <Box className="ring-pill ring-pill-warning">
        <IconAlertCircle size={12} />
        <Text size="xs" fw={600}>Истекает</Text>
      </Box>
    );
  }

  if (isActive) {
    return (
      <Box className="ring-pill ring-pill-active">
        <IconCheck size={12} />
        <Text size="xs" fw={600}>
          Активна{days !== null ? ` • ${days} дн` : ' • ∞'}
        </Text>
      </Box>
    );
  }

  return (
    <Box className="ring-pill ring-pill-inactive">
      <IconX size={12} />
      <Text size="xs" fw={600}>Неактивна</Text>
    </Box>
  );
}