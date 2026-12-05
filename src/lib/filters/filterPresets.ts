import type { FilterPresetDefinition, FilterCategory } from '../../types/filters';

export const FILTER_CATEGORIES: { id: FilterCategory; label: string }[] = [
  { id: 'scanner', label: 'Doc Scan' },
  { id: 'basic', label: 'Basic' },
  { id: 'reading', label: 'Reading' },
];

export const FILTER_PRESETS: FilterPresetDefinition[] = [
  // 0. Original
  {
    id: 'original',
    name: 'Original',
    category: 'basic',
    description: 'Natural document colors without changes',
    previewColors: ['#ffffff', '#0f172a'],
  },

  // 1. Google Drive Style Document Scan Filters
  {
    id: 'driveAuto',
    name: 'Auto Scan (Drive)',
    category: 'scanner',
    description: 'Adaptive shadow removal, pure white paper & vivid ink',
    previewColors: ['#ffffff', '#2563eb'],
    defaultAdjustments: { sharpness: 22 },
  },
  {
    id: 'driveColor',
    name: 'Color Scan',
    category: 'scanner',
    description: 'Clean bright background with natural true-color balance',
    previewColors: ['#f8fafc', '#0ea5e9'],
    defaultAdjustments: { sharpness: 15 },
  },
  {
    id: 'driveBW',
    name: 'Scan B&W',
    category: 'scanner',
    description: 'Shadow-free adaptive black & white with crisp text',
    previewColors: ['#ffffff', '#020617'],
    defaultAdjustments: { bwThreshold: 178, sharpness: 20 },
  },
  {
    id: 'driveGray',
    name: 'Scan Grayscale',
    category: 'scanner',
    description: 'Evenly lit clean paper grayscale preserving shading',
    previewColors: ['#f8fafc', '#475569'],
    defaultAdjustments: { sharpness: 15 },
  },
  {
    id: 'driveWhiteboard',
    name: 'Whiteboard & Notes',
    category: 'scanner',
    description: 'Clears glare, smudges & faint grid lines for sharp ink',
    previewColors: ['#ffffff', '#059669'],
    defaultAdjustments: { sharpness: 25 },
  },

  // 2. Basic Print & Clarity Filters
  {
    id: 'grayscale',
    name: 'Grayscale',
    category: 'basic',
    description: 'Clean balanced grayscale conversion',
    previewColors: ['#f1f5f9', '#475569'],
    defaultAdjustments: { saturation: 0 },
  },
  {
    id: 'blackAndWhite',
    name: 'Black & White',
    category: 'basic',
    description: 'Clean document scan black & white with text preservation',
    previewColors: ['#ffffff', '#000000'],
    defaultAdjustments: { bwThreshold: 165 },
  },
  {
    id: 'highContrast',
    name: 'High Contrast',
    category: 'basic',
    description: 'Crisp text with amplified black and white levels',
    previewColors: ['#f8fafc', '#09090b'],
    defaultAdjustments: { contrast: 160, brightness: 105 },
  },
  {
    id: 'light',
    name: 'Light',
    category: 'basic',
    description: 'Lifted exposure and brighter paper tone',
    previewColors: ['#ffffff', '#cbd5e1'],
    defaultAdjustments: { brightness: 125, exposure: 20 },
  },
  {
    id: 'dark',
    name: 'Dark',
    category: 'basic',
    description: 'Subdued paper background for eye comfort',
    previewColors: ['#334155', '#0f172a'],
    defaultAdjustments: { brightness: 80, contrast: 115 },
  },

  // 3. Reading & Accessibility Filters
  {
    id: 'softContrast',
    name: 'Soft Contrast',
    category: 'reading',
    description: 'Gentle low-glare reading profile for text clarity',
    previewColors: ['#f8fafc', '#334155'],
    defaultAdjustments: { contrast: 88, brightness: 104, saturation: 90 },
  },
  {
    id: 'sepia',
    name: 'Warm Paper',
    category: 'reading',
    description: 'Warm archival paper tint to reduce eye strain',
    previewColors: ['#fef3c7', '#78350f'],
  },
  {
    id: 'invertColors',
    name: 'Night Invert',
    category: 'reading',
    description: 'Dark-mode color inversion for low-light reading',
    previewColors: ['#0f172a', '#ffffff'],
  },
];
