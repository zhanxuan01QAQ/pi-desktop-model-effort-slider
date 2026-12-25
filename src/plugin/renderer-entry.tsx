import { useEffect, useState } from "react";
import effortCss from "../components/model-effort/effort-theme.css?raw";
import { ModelEffortSelector } from "../components/model-effort";
import { PiModelEffortAdapter } from "./PiModelEffortAdapter";
import {
  callPlugin,
  clearRendererPi,
  getActiveSessionIdFromDom,
  installRendererPi,
  type PiRendererApi,
} from "./bridge";

const STYLE_ATTR = "data-pmes-style";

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
    const observer = new MutationObserver(() => setTheme(readHostTheme()));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function useActiveSession(): boolean {
  const [hasSession, setHasSession] = useState<boolean>(() => Boolean(getActiveSessionIdFromDom()));
  useEffect(() => {
    let disposed = false;
    let busy = false;
    const check = async () => {
      if (disposed || busy) return;
      if (getActiveSessionIdFromDom()) {
        setHasSession(true);
        return;
      }
      busy = true;
      try {
        const res = await callPlugin<{ sessionId?: string | null }>("session.active");
        if (!disposed) setHasSession(Boolean(res?.sessionId));
      } catch {
        if (!disposed) setHasSession(false);
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = window.setInterval(() => {
      void check();
    }, 1400);
    const onFocus = () => {
      void check();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  return hasSession;
}

function useUltraDemoPreference(): boolean {
  const [ultraDemo, setUltraDemo] = useState(false);
  useEffect(() => {
    let disposed = false;
    const load = async () => {
      try {
        const prefs = await callPlugin<{ ultraDemo?: boolean }>("preferences.get");
        if (!disposed) setUltraDemo(prefs?.ultraDemo === true);
      } catch {
        /* keep the previous visual preference */
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 3000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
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
  adapter = null;
  document.documentElement.removeAttribute("data-pmes-active");
  styleEl?.remove();
  styleEl = null;
  clearRendererPi();
}
