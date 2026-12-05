import React, { useState } from 'react';
import { RotateCcw, Sliders } from 'lucide-react';
import type { FilterPresetId, FilterCategory } from '../types/filters';
import { FILTER_PRESETS, FILTER_CATEGORIES } from '../lib/filters/filterPresets';
import { FilterCard } from './FilterCard';

interface FilterPanelProps {
  selectedPresetId: FilterPresetId;
  onSelectPreset: (presetId: FilterPresetId) => void;
  onOpenAdjust?: () => void;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  selectedPresetId,
  onSelectPreset,
  onOpenAdjust,
}) => {
  const [activeCategory, setActiveCategory] = useState<FilterCategory | 'all'>('all');

  const filteredPresets = FILTER_PRESETS.filter((p) => {
    if (activeCategory === 'all') return true;
    return p.category === activeCategory;
  });

  const activePreset = FILTER_PRESETS.find((p) => p.id === selectedPresetId);

  return (
    <div className="flex flex-col space-y-3.5">
      {/* Category Pills */}
      <div className="flex items-center flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setActiveCategory('all')}
          className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            activeCategory === 'all'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          All ({FILTER_PRESETS.length})
        </button>

        {FILTER_CATEGORIES.map((cat) => {
          const count = FILTER_PRESETS.filter((p) => p.category === cat.id).length;
          const isActive = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Preset Cards Grid - Flows naturally with parent scroll without fixed height cap */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {filteredPresets.map((preset) => (
          <FilterCard
            key={preset.id}
            preset={preset}
            isSelected={selectedPresetId === preset.id}
            onClick={() => onSelectPreset(preset.id)}
          />
        ))}
      </div>

      {/* Selected Preset Status & Quick Actions Footer */}
      {activePreset && (
        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 truncate">{activePreset.name}</p>
            <p className="text-[11px] text-slate-500 truncate">{activePreset.description}</p>
          </div>

          <div className="flex items-center space-x-1.5 flex-shrink-0">
            {onOpenAdjust && (
              <button
                type="button"
                onClick={onOpenAdjust}
                className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-[11px] transition-colors cursor-pointer"
                title="Fine-tune brightness, contrast & sharpness"
              >
                <Sliders className="w-3 h-3 mr-1 text-blue-600" />
                Tune
              </button>
            )}

            {selectedPresetId !== 'original' && (
              <button
                type="button"
                onClick={() => onSelectPreset('original')}
                className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium text-[11px] transition-colors cursor-pointer"
                title="Reset preset to Original"
              >
                <RotateCcw className="w-3 h-3 mr-1" />
                Reset
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
