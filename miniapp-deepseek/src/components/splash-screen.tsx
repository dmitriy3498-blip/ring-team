import { useEffect, useState } from 'react';
import { Box, Stack, Text, Progress } from '@mantine/core';

/**
 * Сплэш-экран при входе в приложение: 5 секунд, логотип
 * с вращающимся кольцом-орбитой, градиентный статус-бар
 * и поэтапные подписи в стиле Ring Team.
 *
 *Вызывается автоматически через 5 с. Скип недоступен.
 */

const SPLASH_DURATION_MS = 5_000;
const FADE_MS = 400;

const STEPS = [
  'Инициализация…',
  'Загрузка ключей…',
  'Подключение к серверу…',
  'Проверка доступа…',
  'Готово',
];

const STEP_INTERVAL_MS = SPLASH_DURATION_MS / STEPS.length;

export function SplashScreen({ onDone }: { onDone: () => void }) {
  const [progress, setProgress] = useState(0);
  const [step, setStep] = useState(0);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const started = Date.now();

    const tick = window.setInterval(() => {
      const elapsed = Date.now() - started;
      setProgress(Math.min(100, Math.round((elapsed / SPLASH_DURATION_MS) * 100)));
      setStep(Math.min(STEPS.length - 1, Math.floor(elapsed / STEP_INTERVAL_MS)));
    }, 50);

    const fade = window.setTimeout(() => setFading(true), SPLASH_DURATION_MS - FADE_MS);
    const done = window.setTimeout(onDone, SPLASH_DURATION_MS);

    return () => {
      window.clearInterval(tick);
      window.clearTimeout(fade);
      window.clearTimeout(done);
    };
  }, [onDone]);

  return (
    <Box
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10_000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--ring-bg)',
        opacity: fading ? 0 : 1,
        transition: `opacity ${FADE_MS}ms ease`,
        pointerEvents: fading ? 'none' : 'auto',

      }}
    >
      {/* Дышащее радиальное свечение за логотипом */}
      <Box
        style={{
          position: 'absolute',
          width: 340,
          height: 340,
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(34, 211, 238, 0.13) 0%, transparent 70%)',
          animation: 'splashBreathe 2.5s ease-in-out infinite',
        }}
      />

      <Stack align="center" gap="xl" style={{ position: 'relative', width: 'min(320px, 84vw)' }}>
        {/* Логотип + орбита */}
        <Box style={{ position: 'relative' }}>
          <Box
            style={{
              position: 'absolute',
              inset: -14,
              borderRadius: '50%',
              border: '2px solid rgba(34, 211, 238, 0.15)',
              borderTopColor: 'var(--ring-primary)',
              animation: 'splashSpin 1.8s linear infinite',
            }}
          />
          <img
            src="/assets/ring-encrypt-logo.png?v=ring-circle-3"
            alt="Ring Team"
            width={88}
            height={88}
            style={{
              borderRadius: '50%',
              objectFit: 'cover',
              boxShadow: '0 12px 48px rgba(34, 211, 238, 0.35)',
            }}
          />
        </Box>

        <Text ff="var(--ring-font-heading)" fw={600} size="xl" className="ring-gradient-text">
          Ring Team
        </Text>

        {/* Статус-бар */}
        <Box style={{ width: '100%' }}>
          <Progress
            value={progress}
            size="xs"
            radius="xl"
            color="cyan"
            styles={{
              root: { background: 'rgba(255, 255, 255, 0.06)' },
              section: {
                background: 'linear-gradient(90deg, var(--ring-primary), var(--ring-secondary))',
              },
            }}
          />
          <Text size="xs" c="dimmed" ta="center" mt={10} style={{ minHeight: 18 }}>
            {STEPS[step]}
          </Text>
        </Box>

        <Text size="xs" c="dimmed" style={{ opacity: 0.45 }}>
           v7.1.19
        </Text>
      </Stack>
    </Box>
  );
}
