import React from 'react';
import type { ColorAdjustments } from '../types/filters';
import type { FilterTargetMode } from '../hooks/usePDFFilters';
import {
  ENHANCE_PROFILES,
  hasActiveEnhancements,
  type EnhanceProfileDefinition,
} from '../lib/filters/pageEnhancer';
import {
  Wand2,
  Sparkles,
  SunMedium,
  Contrast,
  Type,
  Focus,
  RotateCcw,
  CheckCheck,
  Check,
} from 'lucide-react';

interface EnhancePanelProps {
  currentPage: number;
  totalPages: number;
  targetMode: FilterTargetMode;
  adjustments: ColorAdjustments;
  onTargetModeChange: (mode: FilterTargetMode) => void;
  onApplyProfile: (profile: EnhanceProfileDefinition) => void;
  onChangeAdjustment: (key: keyof ColorAdjustments, value: number) => void;
  onApplyEnhanceToAll: () => void;
  onResetEnhance: () => void;
}

export const EnhancePanel: React.FC<EnhancePanelProps> = ({
  currentPage,
  totalPages,
  targetMode,
  adjustments,
  onTargetModeChange,
  onApplyProfile,
  onChangeAdjustment,
  onApplyEnhanceToAll,
  onResetEnhance,
}) => {
  const shadowLift = adjustments.shadowLift ?? 0;
  const autoLevels = adjustments.autoLevels ?? 0;
  const inkDarkness = adjustments.inkDarkness ?? 0;
  const clarity = adjustments.clarity ?? 0;
  const isEnhanced = hasActiveEnhancements(adjustments);

  const isProfileActive = (profile: EnhanceProfileDefinition) =>
    shadowLift === (profile.adjustments.shadowLift ?? 0) &&
    autoLevels === (profile.adjustments.autoLevels ?? 0) &&
    inkDarkness === (profile.adjustments.inkDarkness ?? 0) &&
    clarity === (profile.adjustments.clarity ?? 0);

  return (
    <div className="space-y-4 text-xs">
      {/* Scope Selector */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
        <button
          type="button"
          onClick={() => onTargetModeChange('current')}
          className={`py-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
            targetMode === 'current'
              ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          This Page (Page {currentPage})
        </button>
        <button
          type="button"
          onClick={() => onTargetModeChange('all')}
          className={`py-1.5 px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
            targetMode === 'all'
              ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          All Pages ({totalPages})
        </button>
      </div>

      {/* Hero 1-Click Auto Enhance Button */}
      <div className="p-3 rounded-2xl bg-gradient-to-br from-indigo-600 via-blue-600 to-indigo-700 text-white shadow-md shadow-indigo-600/20 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-bold text-sm flex items-center">
              <Sparkles className="w-4 h-4 mr-1.5 text-amber-300" />
              Color-Safe Page Enhancer
            </p>
            <p className="text-[11px] text-indigo-100 mt-0.5 leading-snug">
              Sharpens text &amp; improves readability while keeping your exact colors intact.
            </p>
          </div>
          {isEnhanced && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-400/20 text-emerald-100 border border-emerald-300/40 whitespace-nowrap">
              Active
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onApplyProfile(ENHANCE_PROFILES[0])}
            className="flex-1 inline-flex items-center justify-center py-2 px-3 rounded-xl text-xs font-bold bg-white text-indigo-900 hover:bg-indigo-50 active:scale-[0.98] transition-all shadow-xs cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 mr-1.5 text-indigo-600" />
            Enhance {targetMode === 'all' ? 'All Pages' : `Page ${currentPage}`} (Keep Colors)
          </button>

          {isEnhanced && totalPages > 1 && targetMode === 'current' && (
            <button
              type="button"
              onClick={onApplyEnhanceToAll}
              title="Apply current page enhancement to every page in this PDF"
              className="inline-flex items-center justify-center py-2 px-2.5 rounded-xl text-[11px] font-bold bg-indigo-500/40 hover:bg-indigo-500/60 text-white border border-white/25 transition-all cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5 mr-1" />
              All {totalPages}
            </button>
          )}
        </div>
      </div>

      {/* Enhance Profiles */}
      <div className="space-y-2">
        <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
          Enhance Modes
        </span>

        <div className="space-y-1.5">
          {ENHANCE_PROFILES.map((profile) => {
            const active = isProfileActive(profile);
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => onApplyProfile(profile)}
                className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-500/20 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                }`}
              >
                <div
                  className="w-8 h-8 rounded-lg flex-shrink-0 flex items-center justify-center text-white shadow-xs mt-0.5"
                  style={{
                    background: `linear-gradient(135deg, ${profile.accentGradient[0]}, ${profile.accentGradient[1]})`,
                  }}
                >
                  {active ? <Check className="w-4 h-4 stroke-[3]" /> : <Wand2 className="w-3.5 h-3.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-900">{profile.name}</span>
                    {profile.badge && (
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-100 text-indigo-800">
                        {profile.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                    {profile.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Fine-Tune Enhancement Sliders */}
      <div className="pt-2 border-t border-slate-200/80 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
            Fine-Tune Enhancement
          </span>
          <button
            type="button"
            onClick={onResetEnhance}
            disabled={!isEnhanced}
            className="inline-flex items-center text-[11px] font-medium text-slate-500 hover:text-slate-900 disabled:opacity-40 px-2 py-0.5 rounded hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3 mr-1" />
            Clear Enhance
          </button>
        </div>

        {/* 1. Shadow & Paper Clean */}
        <div>
          <div className="flex justify-between items-center mb-1 text-slate-700 font-medium">
            <span className="flex items-center">
              <SunMedium className="w-3.5 h-3.5 mr-1.5 text-sky-500" />
              Shadow &amp; Glare Clean
            </span>
            <span className="font-mono text-slate-500">{shadowLift}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={shadowLift}
            onChange={(e) => onChangeAdjustment('shadowLift', Number(e.target.value))}
          />
        </div>

        {/* 2. Auto Contrast Levels */}
        <div>
          <div className="flex justify-between items-center mb-1 text-slate-700 font-medium">
            <span className="flex items-center">
              <Contrast className="w-3.5 h-3.5 mr-1.5 text-indigo-500" />
              Auto Contrast Levels
            </span>
            <span className="font-mono text-slate-500">{autoLevels}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={autoLevels}
            onChange={(e) => onChangeAdjustment('autoLevels', Number(e.target.value))}
          />
        </div>

        {/* 3. Ink & Text Darkness */}
        <div>
          <div className="flex justify-between items-center mb-1 text-slate-700 font-medium">
            <span className="flex items-center">
              <Type className="w-3.5 h-3.5 mr-1.5 text-slate-800" />
              Faint Ink &amp; Text Boost
            </span>
            <span className="font-mono text-slate-500">{inkDarkness}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={inkDarkness}
            onChange={(e) => onChangeAdjustment('inkDarkness', Number(e.target.value))}
          />
        </div>

        {/* 4. Edge-Aware Text Clarity */}
        <div>
          <div className="flex justify-between items-center mb-1 text-slate-700 font-medium">
            <span className="flex items-center">
              <Focus className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
              Text Clarity (Noise-Free)
            </span>
            <span className="font-mono text-slate-500">{clarity}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={clarity}
            onChange={(e) => onChangeAdjustment('clarity', Number(e.target.value))}
          />
          <p className="text-[10px] text-slate-400 mt-0.5">
            Sharpens text &amp; lines without adding grain to paper background
          </p>
        </div>
      </div>
    </div>
  );
};
