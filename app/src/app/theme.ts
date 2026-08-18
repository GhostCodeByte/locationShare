import { useColorScheme } from 'react-native';
import { useStore } from '../state/store';

export interface Theme {
  dark: boolean;
  bg: string;
  card: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  danger: string;
  success: string;
  warning: string;
  /** Map style URL variant to load. */
  mapStyle: 'light' | 'dark';
}

const light: Theme = {
  dark: false,
  bg: '#f5f6f8',
  card: '#ffffff',
  border: '#e2e5ea',
  text: '#14181f',
  textMuted: '#69707d',
  accent: '#2f80ed',
  danger: '#d64545',
  success: '#2e9e5b',
  warning: '#d98324',
  mapStyle: 'light',
};

const dark: Theme = {
  dark: true,
  bg: '#0e1117',
  card: '#171b23',
  border: '#252b36',
  text: '#e8ebf0',
  textMuted: '#8d95a3',
  accent: '#4a9bff',
  danger: '#ef6b6b',
  success: '#45c07a',
  warning: '#e2a04a',
  mapStyle: 'dark',
};

export function useTheme(): Theme {
  const system = useColorScheme();
  const preference = useStore((s) => s.settings.theme);
  const isDark = preference === 'system' ? system === 'dark' : preference === 'dark';
  return isDark ? dark : light;
}
