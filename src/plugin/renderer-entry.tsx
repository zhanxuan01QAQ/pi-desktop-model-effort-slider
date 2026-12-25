import { useEffect, useState } from "react";
import effortCss from "../components/model-effort/effort-theme.css?raw";
import { ModelEffortSelector } from "../components/model-effort";
import { PiModelEffortAdapter } from "./PiModelEffortAdapter";
import {
  callPlugin,
  clearRendererPi,
  getActiveSessionIdFromDom,
  installRendererPi,
  subscribeHostSessionsChanged,
  type PiRendererApi,
} from "./bridge";

const STYLE_ATTR = "data-pmes-style";
const SESSION_FALLBACK_MS = 15_000;
const PREFERENCE_FALLBACK_MS = 30_000;

const HOST_CSS = `
html[data-pmes-active="true"] .composer-right .composer-model-thinking { display: none !important; }
.pmes-composer-host { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; }
.pmes-composer-host .mes-trigger {
  height: 28px;
  max-width: min(240px, 100%);
  padding: 0 7px 0 8px;
  gap: 4px;
  border-color: transparent;
  background: transparent;
  color: var(--ds-text-secondary, #a7adb8);
  font-size: 12px;
}
.pmes-composer-host .mes-trigger:hover,
.pmes-composer-host .mes-trigger.is-open {
  border-color: transparent;
  background: var(--ds-bg-hover, rgba(255, 255, 255, 0.08));
  color: var(--ds-text-primary, #f3f5f8);
}
.pmes-composer-host .mes-trigger:focus-visible { outline: 1px solid var(--ds-focus, #526fff); outline-offset: 1px; }
.pmes-composer-host .mes-trigger-model { max-width: 130px; }
.pmes-composer-host .mes-trigger-level { color: var(--ds-accent, #8ab4ff); }
.pmes-composer-host .mes-trigger-level.is-ultra { color: #cda8ff; }
`;

let adapter: PiModelEffortAdapter | null = null;
let styleEl: HTMLStyleElement | null = null;
let slotDisposer: (() => void) | null = null;

function readHostTheme(): "dark" | "light" {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light") return "light";
  if (attr === "dark") return "dark";
  try {
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function useHostTheme(): "dark" | "light" {
  const [theme, setTheme] = useState<"dark" | "light">(() => readHostTheme());
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      const next = readHostTheme();
      setTheme((previous) => (previous === next ? previous : next));
    });
    // Only the host theme attribute matters; class churn on <html> is ignored.
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/**
 * Tracks whether an active session pane exists.
 * - Event driven: session events, pane attribute changes, focus, visibility.
 * - A 15s fallback is kept only while the DOM has no discoverable pane and
 *   the page is visible; it is removed while hidden and on unmount.
 */
function useActiveSession(): boolean {
  const [hasSession, setHasSession] = useState<boolean>(() => Boolean(getActiveSessionIdFromDom()));
  useEffect(() => {
    let disposed = false;
    let busy = false;
    let fallbackTimer: number | null = null;

    function clearFallback() {
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    }

    function applyHasSession(next: boolean) {
      setHasSession((previous) => (previous === next ? previous : next));
    }

    async function check() {
      if (disposed || busy || document.hidden) return;
      if (getActiveSessionIdFromDom()) {
        applyHasSession(true);
        clearFallback();
        return;
      }
      busy = true;
      try {
        const res = await callPlugin<{ sessionId?: string | null }>("session.active");
        if (!disposed) applyHasSession(Boolean(res?.sessionId));
      } catch {
        if (!disposed) applyHasSession(false);
      } finally {
        busy = false;
        scheduleFallback();
      }
    }

    function scheduleFallback() {
      if (disposed || document.hidden || fallbackTimer !== null) return;
      // In normal operation the active pane exposes its session id in the DOM
      // and events keep us in sync, so no polling timer is created at all.
      if (getActiveSessionIdFromDom()) return;
      fallbackTimer = window.setInterval(() => {
        void check();
      }, SESSION_FALLBACK_MS);
    }

    function updateFromDom() {
      if (disposed || document.hidden) return;
      if (getActiveSessionIdFromDom()) {
        applyHasSession(true);
        clearFallback();
        return;
      }
      void check();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        clearFallback();
        return;
      }
      updateFromDom();
      scheduleFallback();
    }

    const observer = new MutationObserver(() => updateFromDom());
    observer.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-visible", "data-session-pane"],
    });
    const unsubscribeHost = subscribeHostSessionsChanged(() => updateFromDom());
    window.addEventListener("focus", onVisibilityChange);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // If the pane already exists this resolves from DOM without any IPC.
    void check();
    scheduleFallback();

    return () => {
      disposed = true;
      clearFallback();
      observer.disconnect();
      unsubscribeHost();
      window.removeEventListener("focus", onVisibilityChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  return hasSession;
}

/**
 * Reads the plugin visual setting once on mount, then on window focus /
 * page-visible and with a 30s visible-only fallback (removed while hidden).
 */
function useUltraDemoPreference(): boolean {
  const [ultraDemo, setUltraDemo] = useState(false);
  useEffect(() => {
    let disposed = false;
    let busy = false;
    let fallbackTimer: number | null = null;

    function clearFallback() {
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    }

    function ensureFallback() {
      if (disposed || fallbackTimer !== null || document.hidden) return;
      fallbackTimer = window.setInterval(() => {
        void load();
      }, PREFERENCE_FALLBACK_MS);
    }

    async function load() {
      if (disposed || busy || document.hidden) return;
      busy = true;
      try {
        const prefs = await callPlugin<{ ultraDemo?: boolean }>("preferences.get");
        if (!disposed) {
          const next = prefs?.ultraDemo === true;
          setUltraDemo((previous) => (previous === next ? previous : next));
        }
      } catch {
        /* keep the previous visual preference */
      } finally {
        busy = false;
      }
    }

    function onFocus() {
      if (document.hidden) return;
      void load();
      ensureFallback();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        clearFallback();
        return;
      }
      void load();
      ensureFallback();
    }

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void load();
    ensureFallback();

    return () => {
      disposed = true;
      clearFallback();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  return ultraDemo;
}

/** Mounted through PI-Desktop's real `composerControl` slot (right side). */
function HostedComposerControl({ position }: { position: "left" | "right" }) {
  const theme = useHostTheme();
  const hasSession = useActiveSession();
  const ultraDemo = useUltraDemoPreference();

  useEffect(() => {
    const root = document.documentElement;
    if (hasSession && adapter) root.setAttribute("data-pmes-active", "true");
    else root.removeAttribute("data-pmes-active");
    return () => {
      root.removeAttribute("data-pmes-active");
    };
  }, [hasSession]);

  if (!hasSession || !adapter) return null;
  return (
    <div className="pmes-composer-host" data-pi-model-effort="true" data-position={position}>
      <ModelEffortSelector adapter={adapter} theme={theme} ultraDemo={ultraDemo} />
    </div>
  );
}

export function onLoad(pi: PiRendererApi): void {
  installRendererPi(pi);
  styleEl = document.createElement("style");
  styleEl.setAttribute(STYLE_ATTR, "");
  styleEl.textContent = `${effortCss}\n${HOST_CSS}`;
  document.head.appendChild(styleEl);
  adapter = new PiModelEffortAdapter();
  slotDisposer = pi.slots.register({
    slot: "composerControl",
    component: HostedComposerControl,
    positions: ["right"],
  });
}

export function onUnload(): void {
  slotDisposer?.();
  slotDisposer = null;
  adapter?.destroy();
  adapter = null;
  document.documentElement.removeAttribute("data-pmes-active");
  styleEl?.remove();
  styleEl = null;
  clearRendererPi();
}
