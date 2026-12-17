/// <reference types="vite/client" />

interface Window {
  RingTeamNative?: {
    crypto: (op: string, args: string) => string;
    api: (id: number, method: string, path: string, headers: string, body: string) => void;
    saveFile?: (name: string, content: string) => string;
    modem?: (flag: string) => void;
    server?: () => string;
    isBeta?: () => string;
    claim?: (server: string, code: string) => void;
  };
  __RING_INCOMING_LINK__?: string;
  __ringNativeBack?: () => boolean;
  Telegram?: {
    WebApp: {
      initData: string;
      initDataUnsafe: {
        user?: { id: number; first_name: string; last_name?: string; username?: string; photo_url?: string; };
        start_param?: string;
      };
      ready: () => void;
      expand: () => void;
      close: () => void;
      enableClosingConfirmation?: () => void;
      disableClosingConfirmation?: () => void;
      MainButton: {
        setText: (text: string) => void;
        show: () => void;
        hide: () => void;
        onClick: (fn: () => void) => void;
        offClick: (fn: () => void) => void;
        enable: () => void;
        disable: () => void;
      };
      BackButton: {
        show: () => void;
        hide: () => void;
        onClick: (fn: () => void) => void;
        offClick: (fn: () => void) => void;
      };
      HapticFeedback: {
        impactOccurred: (style: 'light' | 'medium' | 'heavy') => void;
      };
      showPopup: (params: { title?: string; message: string; buttons: Array<{ type?: string; text: string }> }) => void;
    };
  };
}
