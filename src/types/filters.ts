export type FilterCategory = 'scanner' | 'basic' | 'reading';

export type FilterPresetId =
  // Google Drive Style Document Scan Filters
  | 'driveAuto'
  | 'driveColor'
  | 'driveBW'
  | 'driveGray'
  | 'driveWhiteboard'
  // Basic Document & Print Filters
  | 'original'
  | 'grayscale'
  | 'blackAndWhite'
  | 'highContrast'
  | 'light'
  | 'dark'
  // Reading & Accessibility Filters
  | 'softContrast'
  | 'sepia'
  | 'invertColors';

export interface ColorAdjustments {
  brightness: number; // 0 - 200%, default 100
  contrast: number;   // 0 - 200%, default 100
  saturation: number; // 0 - 200%, default 100
  exposure: number;   // -100 to 100, default 0
  temperature: number;// -100 (cool) to 100 (warm), default 0
  hue: number;        // -180 to 180 deg, default 0
  sharpness: number;  // 0 to 100%, default 0
  bwThreshold: number;// 0 to 255, default 128 (for black & white mode)
  shadowLift?: number; // 0 to 100%, default 0 (adaptive shadow & paper clean)
  autoLevels?: number; // 0 to 100%, default 0 (histogram contrast stretch)
  inkDarkness?: number;// 0 to 100%, default 0 (faint text & ink deepening)
  clarity?: number;    // 0 to 100%, default 0 (edge-aware luminance text sharpening)
}

export interface PageFilterConfig {
  presetId: FilterPresetId;
  adjustments: ColorAdjustments;
  isCustomized?: boolean;
}

export interface FilterPresetDefinition {
  id: FilterPresetId;
  name: string;
  category: FilterCategory;
  description: string;
  previewColors: [string, string]; // gradient or pair of representative colors
  defaultAdjustments?: Partial<ColorAdjustments>;
}

export const DEFAULT_ADJUSTMENTS: ColorAdjustments = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  exposure: 0,
  temperature: 0,
  hue: 0,
  sharpness: 0,
  bwThreshold: 165,
  shadowLift: 0,
  autoLevels: 0,
  inkDarkness: 0,
  clarity: 0,
};

export function isDefaultAdjustments(adjustments: ColorAdjustments): boolean {
  return (
    adjustments.brightness === 100 &&
    adjustments.contrast === 100 &&
    adjustments.saturation === 100 &&
    adjustments.exposure === 0 &&
    adjustments.temperature === 0 &&
    adjustments.hue === 0 &&
    adjustments.sharpness === 0 &&
    (adjustments.shadowLift ?? 0) === 0 &&
    (adjustments.autoLevels ?? 0) === 0 &&
    (adjustments.inkDarkness ?? 0) === 0 &&
    (adjustments.clarity ?? 0) === 0
  );
}

export const DEFAULT_PAGE_FILTER_CONFIG: PageFilterConfig = {
  presetId: 'original',
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  isCustomized: false,
};
