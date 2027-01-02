import { isRecord } from './document-model.ts'

const key = 'folisway.reading-preferences'
const themes = ['ivory', 'white', 'dark', 'custom'] as const
const sizes = [16, 19, 23, 28] as const
const margins = ['narrow', 'comfortable', 'wide'] as const
const layouts = ['continuous', 'page', 'spread'] as const
const fonts = ['serif', 'sans', 'mono'] as const
const profiles = ['standard', 'paperback', 'research', 'notebook'] as const
const spacings = ['normal', 'airy', 'wide'] as const

export interface Theme {
  paper: string
  ink: string
  font: (typeof fonts)[number]
}

export interface ReadingPreferences {
  theme: (typeof themes)[number]
  size: (typeof sizes)[number]
  margin: (typeof margins)[number]
  layout: (typeof layouts)[number]
  appearance: 'light' | 'dark'
  custom: Theme
  typography: ReturnType<typeof normalizeTypography>
}

function choice<T>(choices: readonly T[], value: unknown, fallback: T): T {
  return choices.find(item => item === value) ?? fallback
}

export function normalizeTypography(value?: unknown) {
  const record = isRecord(value) ? value : {}
  return {
    profile: choice(profiles, record.profile, 'standard'),
    spacing: choice(spacings, record.spacing, 'normal'),
    indent: record.indent === true,
    pageMotion: record.pageMotion === true,
  }
}

export const fallbackTheme: Theme = { paper: '#f7f4ed', ink: '#242723', font: 'serif' }

function luminance(color: string) {
  const linear = (start: number) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  return linear(1) * 0.2126 + linear(3) * 0.7152 + linear(5) * 0.0722
}

export function validateTheme(value: unknown): Theme {
  if (!isRecord(value)) throw new Error('The reading theme must have valid colors and a supported font.')
  const font = fonts.find(option => option === value.font)
  const { paper, ink } = value
  if (!font || typeof paper !== 'string' || typeof ink !== 'string'
    || !/^#[a-f\d]{6}$/i.test(paper) || !/^#[a-f\d]{6}$/i.test(ink)) {
    throw new Error('The reading theme must have valid colors and a supported font.')
  }
  const paperLight = luminance(paper)
  const inkLight = luminance(ink)
  if ((Math.max(paperLight, inkLight) + 0.05) / (Math.min(paperLight, inkLight) + 0.05) < 4.5) {
    throw new Error('Choose paper and ink colors with at least 4.5:1 contrast.')
  }
  return { paper, ink, font }
}

export function parsePreferences(value: unknown): ReadingPreferences {
  const raw = isRecord(value) ? value : {}
  let custom: Theme
  try {
    custom = validateTheme(raw.custom)
  } catch {
    custom = { ...fallbackTheme }
  }
  return {
    theme: choice(themes, raw.theme, 'ivory'),
    size: choice(sizes, raw.size, 19),
    margin: choice(margins, raw.margin, 'comfortable'),
    layout: choice(layouts, raw.layout, 'continuous'),
    appearance: raw.appearance === 'dark' ? 'dark' : 'light',
    custom,
    typography: normalizeTypography(raw.typography),
  }
}

export function readPreferences(): ReadingPreferences {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return parsePreferences(raw)
  } catch {
    return parsePreferences(undefined)
  }
}

export function savePreferences(value: ReadingPreferences) {
  localStorage.setItem(key, JSON.stringify(value))
}
