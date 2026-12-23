import {
  DEFAULT_COPILOT_PANEL_PREFS,
  type CopilotPanelPrefs,
} from "@/lib/copilot/workspace-types";

const STORAGE_KEY = "reelwalia-copilot-panel";

export function loadCopilotPanelPrefs(): CopilotPanelPrefs {
  if (typeof window === "undefined") return DEFAULT_COPILOT_PANEL_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // On a small screen the panel would cover the page, so start with it closed.
    const smallScreen = window.innerWidth < 1024;
    if (!raw) return { ...DEFAULT_COPILOT_PANEL_PREFS, collapsed: smallScreen };
    const parsed = JSON.parse(raw) as Partial<CopilotPanelPrefs>;
    return {
      ...DEFAULT_COPILOT_PANEL_PREFS,
      ...parsed,
      collapsed: smallScreen || (parsed.collapsed ?? DEFAULT_COPILOT_PANEL_PREFS.collapsed),
      width: clamp(parsed.width ?? DEFAULT_COPILOT_PANEL_PREFS.width, 300, 560),
    };
  } catch {
    return DEFAULT_COPILOT_PANEL_PREFS;
  }
}

export function saveCopilotPanelPrefs(prefs: CopilotPanelPrefs): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
