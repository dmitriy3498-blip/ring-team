import { create } from 'zustand';
import { getAppToken } from '@/api/client';

interface AuthState {
  userId: number;
  username: string;
  firstName: string;
  photoUrl: string;
  isReady: boolean;
  /** true, когда Mini App открыт не из Telegram, а из APK/EXE-приложения. */
  isApp: boolean;
  init: () => void;
}

function getTgUser() {
  try {
    const unsafe = window.Telegram?.WebApp?.initDataUnsafe;
    if (unsafe?.user && unsafe.user.id > 0) {
      return {
        userId: unsafe.user.id,
        username: unsafe.user.username || '',
        firstName: unsafe.user.first_name || '',
        photoUrl: unsafe.user.photo_url || '',
      };
    }
  } catch {}
  return null;
}

export const useAuthStore = create<AuthState>((set) => ({
  userId: 0,
  username: '',
  firstName: '',
  photoUrl: '',
  isReady: false,
  isApp: false,
  init: () => {
    const tg = getTgUser();
    if (tg) {
      set({ ...tg, isApp: false, isReady: true });
      return;
    }
    // Открыто в APK/EXE: имя пользователя приходит из /me по токену устройства.
    if (getAppToken()) {
      set({ isApp: true, isReady: true });
      fetch('/api/miniapp/me', {
        headers: { 'X-App-Token': getAppToken() },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          set({
            userId: Number(data.user_id) || 0,
            username: data.username || '',
            firstName: data.username || 'Ring Team',
          });
        })
        .catch(() => {});
      return;
    }
    // dev-заглушка для запуска в браузере
    set({ userId: 123456789, username: 'dev_user', firstName: 'Dev', isApp: false, isReady: true });
  },
}));
