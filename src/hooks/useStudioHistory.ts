import { useState, useCallback, useRef } from 'react';
import type { PageFilterConfig } from '../types/filters';
import type { LoadedPDF } from '../lib/pdf/pdfLoader';

export interface StudioHistoryEntry {
  label: string;
  arrayBuffer: ArrayBuffer;
  globalConfig: PageFilterConfig;
  pageConfigs: Map<number, PageFilterConfig>;
  currentPage: number;
}

interface UseStudioHistoryOptions {
  currentArrayBuffer: ArrayBuffer;
  globalConfig: PageFilterConfig;
  pageConfigs: Map<number, PageFilterConfig>;
  currentPage: number;
  restoreFilterState: (
    nextGlobal: PageFilterConfig,
    nextPageConfigs: Map<number, PageFilterConfig>
  ) => void;
  setCurrentPage: (page: number) => void;
  onReplaceDocumentBuffer: (nextBuffer: ArrayBuffer) => Promise<LoadedPDF>;
}

const MAX_HISTORY_STEPS = 35;
const BURST_WINDOW_MS = 650;

function cloneFilterConfig(cfg: PageFilterConfig): PageFilterConfig {
  return {
    ...cfg,
    adjustments: { ...cfg.adjustments },
  };
}

function clonePageConfigs(map: Map<number, PageFilterConfig>): Map<number, PageFilterConfig> {
  const next = new Map<number, PageFilterConfig>();
  map.forEach((val, key) => {
    next.set(key, cloneFilterConfig(val));
  });
  return next;
}

export function useStudioHistory({
  currentArrayBuffer,
  globalConfig,
  pageConfigs,
  currentPage,
  restoreFilterState,
  setCurrentPage,
  onReplaceDocumentBuffer,
}: UseStudioHistoryOptions) {
  const undoStackRef = useRef<StudioHistoryEntry[]>([]);
  const redoStackRef = useRef<StudioHistoryEntry[]>([]);
  const lastBurstRef = useRef<{ key: string; time: number } | null>(null);
  const isApplyingRef = useRef<boolean>(false);

  // Keep latest state in ref so async or keyboard undo/redo never reads stale values
  const latestStateRef = useRef({
    arrayBuffer: currentArrayBuffer,
    globalConfig,
    pageConfigs,
    currentPage,
  });
  latestStateRef.current = {
    arrayBuffer: currentArrayBuffer,
    globalConfig,
    pageConfigs,
    currentPage,
  };

  const [historyMeta, setHistoryMeta] = useState<{
    canUndo: boolean;
    canRedo: boolean;
    undoLabel: string | null;
    redoLabel: string | null;
    isApplyingHistory: boolean;
  }>({
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
    isApplyingHistory: false,
  });

  const syncMeta = useCallback((isApplying: boolean = isApplyingRef.current) => {
    const undoStack = undoStackRef.current;
    const redoStack = redoStackRef.current;
    setHistoryMeta({
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: undoStack.length > 0 ? undoStack[undoStack.length - 1].label : null,
      redoLabel: redoStack.length > 0 ? redoStack[redoStack.length - 1].label : null,
      isApplyingHistory: isApplying,
    });
  }, []);

  /**
   * Captures current state BEFORE a mutation.
   * Passing `burstKey` coalesces continuous slider drags into a single Undo step.
   */
  const pushSnapshot = useCallback(
    (label: string, burstKey?: string) => {
      const now = Date.now();
      if (
        burstKey &&
        lastBurstRef.current &&
        lastBurstRef.current.key === burstKey &&
        now - lastBurstRef.current.time < BURST_WINDOW_MS
      ) {
        lastBurstRef.current.time = now;
        redoStackRef.current = [];
        syncMeta();
        return;
      }

      const { arrayBuffer, globalConfig: gCfg, pageConfigs: pMap, currentPage: page } =
        latestStateRef.current;

      const snapshot: StudioHistoryEntry = {
        label,
        arrayBuffer,
        globalConfig: cloneFilterConfig(gCfg),
        pageConfigs: clonePageConfigs(pMap),
        currentPage: page,
      };

      const nextUndo = [...undoStackRef.current.slice(-(MAX_HISTORY_STEPS - 1)), snapshot];
      undoStackRef.current = nextUndo;
      redoStackRef.current = [];
      lastBurstRef.current = burstKey ? { key: burstKey, time: now } : null;
      syncMeta();
    },
    [syncMeta]
  );

  /**
   * Discards the most recent snapshot if a speculative async mutation failed
   */
  const discardLastSnapshot = useCallback(() => {
    if (undoStackRef.current.length > 0) {
      undoStackRef.current = undoStackRef.current.slice(0, -1);
      lastBurstRef.current = null;
      syncMeta();
    }
  }, [syncMeta]);

  const applyEntry = useCallback(
    async (entry: StudioHistoryEntry) => {
      let targetPageCount: number | null = null;
      if (entry.arrayBuffer !== latestStateRef.current.arrayBuffer) {
        const replaced = await onReplaceDocumentBuffer(entry.arrayBuffer);
        targetPageCount = replaced.doc.numPages;
      }

      restoreFilterState(entry.globalConfig, entry.pageConfigs);
      const safePage =
        targetPageCount !== null
          ? Math.max(1, Math.min(entry.currentPage, targetPageCount))
          : Math.max(1, entry.currentPage);
      setCurrentPage(safePage);
    },
    [onReplaceDocumentBuffer, restoreFilterState, setCurrentPage]
  );

  const undo = useCallback(async () => {
    if (isApplyingRef.current || undoStackRef.current.length === 0) return;

    const target = undoStackRef.current[undoStackRef.current.length - 1];
    const { arrayBuffer, globalConfig: gCfg, pageConfigs: pMap, currentPage: page } =
      latestStateRef.current;

    const redoEntry: StudioHistoryEntry = {
      label: target.label,
      arrayBuffer,
      globalConfig: cloneFilterConfig(gCfg),
      pageConfigs: clonePageConfigs(pMap),
      currentPage: page,
    };

    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current.slice(-(MAX_HISTORY_STEPS - 1)), redoEntry];
    lastBurstRef.current = null;

    isApplyingRef.current = true;
    syncMeta(true);

    try {
      await applyEntry(target);
    } finally {
      isApplyingRef.current = false;
      syncMeta(false);
    }
  }, [applyEntry, syncMeta]);

  const redo = useCallback(async () => {
    if (isApplyingRef.current || redoStackRef.current.length === 0) return;

    const target = redoStackRef.current[redoStackRef.current.length - 1];
    const { arrayBuffer, globalConfig: gCfg, pageConfigs: pMap, currentPage: page } =
      latestStateRef.current;

    const undoEntry: StudioHistoryEntry = {
      label: target.label,
      arrayBuffer,
      globalConfig: cloneFilterConfig(gCfg),
      pageConfigs: clonePageConfigs(pMap),
      currentPage: page,
    };

    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current.slice(-(MAX_HISTORY_STEPS - 1)), undoEntry];
    lastBurstRef.current = null;

    isApplyingRef.current = true;
    syncMeta(true);

    try {
      await applyEntry(target);
    } finally {
      isApplyingRef.current = false;
      syncMeta(false);
    }
  }, [applyEntry, syncMeta]);

  return {
    canUndo: historyMeta.canUndo,
    canRedo: historyMeta.canRedo,
    undoLabel: historyMeta.undoLabel,
    redoLabel: historyMeta.redoLabel,
    isApplyingHistory: historyMeta.isApplyingHistory,
    pushSnapshot,
    discardLastSnapshot,
    undo,
    redo,
  };
}
