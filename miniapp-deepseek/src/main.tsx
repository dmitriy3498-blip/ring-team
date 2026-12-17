import React from 'react';
import ReactDOM from 'react-dom/client';
import { MantineProvider, createTheme } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { App } from './app';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './global.css';
import './studio.css';

const theme = createTheme({
  primaryColor: 'cyan',
  primaryShade: 5,
  defaultRadius: 'md',
  cursorType: 'pointer',
  fontFamily: 'Montserrat, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontFamilyMonospace: '"Fira Mono", "JetBrains Mono", "Cascadia Code", monospace',
  headings: {
    fontFamily: 'Unbounded, Montserrat, sans-serif',
    fontWeight: '600' as const,
  },
  fontSmoothing: true,
  focusRing: 'auto',
  autoContrast: true,
  luminanceThreshold: 0.3,
  scale: 1,
  white: '#ffffff',
  black: '#101116',
  colors: {
    dark: [
      '#f0eff7', '#cbc9da', '#a2a0b3', '#77758a',
      '#454251', '#33303f', '#24222e', '#1a1922',
      '#131219', '#0d0c12'
    ],
    cyan: [
      '#f3f0ff', '#e8e0ff', '#d8caff', '#c7b3ff',
      '#b79cff', '#a68af0', '#9273dc', '#7d5ec5',
      '#694aad', '#563892'
    ],
    blue: [
      '#ddf4ff', '#b6e3ff', '#80ccff', '#54aeff',
      '#218bff', '#0969da', '#0550ae', '#033d8b',
      '#0a3069', '#002155'
    ],
    green: [
      '#dafbe1', '#aceebb', '#6fdd8b', '#4ac26b',
      '#2da44e', '#1a7f37', '#116329', '#044f1e',
      '#003d16', '#002d11'
    ],
    red: [
      '#ffe3e3', '#ffc9c9', '#ffa8a8', '#ff8787',
      '#ff6b6b', '#fa5252', '#f03e3e', '#e03131',
      '#c92a2a', '#9b0404'
    ],
    yellow: [
      '#fff8c5', '#fae17d', '#eac54f', '#d4a72c',
      '#bf8700', '#9a6700', '#7d4e00', '#633c01',
      '#4d2d00', '#3b2300'
    ],
    orange: [
      '#fff1e5', '#ffd8b5', '#ffb77c', '#fb8f44',
      '#e16f24', '#bc4c00', '#953800', '#762c00',
      '#5c2200', '#471700'
    ],
    violet: [
      '#f3f0ff', '#e5dbff', '#d0bfff', '#b197fc',
      '#9775fa', '#845ef7', '#7950f2', '#7048e8',
      '#6741d9', '#5f3dc4'
    ]
  },
});

if (window.Telegram?.WebApp) {
  window.Telegram.WebApp.ready();
  window.Telegram.WebApp.expand();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <Notifications position="top-center" limit={3} zIndex={4000} />
      <App />
    </MantineProvider>
  </React.StrictMode>
);
