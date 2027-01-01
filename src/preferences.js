const key = 'folisway.reading-preferences'
const defaults = { theme: 'ivory', size: 19, margin: 'comfortable', layout: 'continuous', appearance: 'light' }
export const fallbackTheme = { paper: '#f7f4ed', ink: '#242723', font: 'serif' }

function luminance(color) {
  const [red, green, blue] = color.slice(1).match(/../g).map(pair => {
    const channel = Number.parseInt(pair, 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return red * 0.2126 + green * 0.7152 + blue * 0.0722
}

export function validateTheme(value) {
  if (!value || !['serif', 'sans', 'mono'].includes(value.font)
    || typeof value.paper !== 'string' || typeof value.ink !== 'string'
    || !/^#[a-f\d]{6}$/i.test(value.paper) || !/^#[a-f\d]{6}$/i.test(value.ink)) {
    throw new Error('The reading theme must have valid colors and a supported font.')
  }
  const tones = [luminance(value.paper), luminance(value.ink)].sort((a, b) => b - a)
  if ((tones[0] + 0.05) / (tones[1] + 0.05) < 4.5) throw new Error('Choose paper and ink colors with at least 4.5:1 contrast.')
  return { paper: value.paper, ink: value.ink, font: value.font }
}

export function readPreferences() {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}')
    let custom
    try {
      custom = validateTheme(raw.custom)
    } catch {
      custom = { ...fallbackTheme }
    }
    return {
      theme: ['ivory', 'white', 'dark', 'custom'].includes(raw.theme) ? raw.theme : defaults.theme,
      size: [16, 19, 23, 28].includes(raw.size) ? raw.size : defaults.size,
      margin: ['narrow', 'comfortable', 'wide'].includes(raw.margin) ? raw.margin : defaults.margin,
      layout: ['continuous', 'page', 'spread'].includes(raw.layout) ? raw.layout : defaults.layout,
      appearance: raw.appearance === 'dark' ? 'dark' : 'light',
      custom,
    }
  } catch {
    return { ...defaults, custom: { ...fallbackTheme } }
  }
}

export function savePreferences(value) {
  localStorage.setItem(key, JSON.stringify(value))
}
