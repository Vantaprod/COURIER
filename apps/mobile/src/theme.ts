// COURIER Global Logistics — official design tokens for mobile.
export const palette = {
  navy: '#071831',
  brandNavy: '#102B50',
  orange: '#FF6B16',
  white: '#FFFFFF',
  surface: '#F5F7FA',
  muted: '#718096',
  line: '#E2E8F0',
  ink: '#071831',
  inkOnDark: '#F7FAFF',
  mutedOnDark: '#A6BAD5',
  lineOnDark: 'rgba(222, 237, 255, 0.15)',
  orangeSoft: 'rgba(255, 107, 22, 0.16)',
  surfaceOnDark: 'rgba(183, 216, 251, 0.08)',
  inputOnDark: 'rgba(7, 24, 49, 0.45)',
  success: '#4ADE80',
  warning: '#FBBF24',
  error: '#F87171',
  info: '#60A5FA',
  whiteOnDark: '#FFFFFF',
  whiteMutedOnDark: 'rgba(247, 250, 255, 0.35)',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;
export const motionMs = { fast: 160, base: 240, slow: 360 } as const;