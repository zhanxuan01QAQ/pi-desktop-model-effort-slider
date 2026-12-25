import { useEffect, useMemo, useState } from "react";
import { ModelEffortSelector } from "./components/model-effort";
import { ArrowUpIcon } from "./components/model-effort/icons";
import { usePrefersReducedMotion } from "./components/model-effort/usePrefersReducedMotion";
import { MockModelEffortAdapter } from "./mock/mock-adapter";
import { MOCK_MODELS, PREVIEW_INITIAL_SELECTION } from "./mock/mock-models";
import "./preview.css";

type Theme = "dark" | "light";

export default function App() {
  const adapter = useMemo(
    () =>
      new MockModelEffortAdapter({
        initialSelection: PREVIEW_INITIAL_SELECTION,
      }),
    [],
  );
  const [theme, setTheme] = useState<Theme>("dark");
  const [simulateReduced, setSimulateReduced] = useState(false);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [ultraDemo, setUltraDemo] = useState(false);
  const systemReduced = usePrefersReducedMotion();
  const reducedMotion = simulateReduced || systemReduced;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    adapter.failNextCommit = simulateFailure;
  }, [adapter, simulateFailure]);

  return (
    <div className="preview-shell">
      <header className="preview-chrome">
        <div className="preview-brand">
          <span className="preview-brand-dot" aria-hidden="true" />
          <span>ModelEffortSelector</span>
          <span className="preview-brand-tag">
            真实配置快照 · {MOCK_MODELS.length} 个模型
          </span>
        </div>
        <div className="preview-toolbar" role="toolbar" aria-label="预览设置">
          <div className="preview-segment" role="group" aria-label="主题">
            <button
              type="button"
              className={theme === "dark" ? "is-active" : ""}
              aria-pressed={theme === "dark"}
              onClick={() => setTheme("dark")}
            >
              深色
            </button>
            <button
              type="button"
              className={theme === "light" ? "is-active" : ""}
              aria-pressed={theme === "light"}
              onClick={() => setTheme("light")}
            >
              浅色
            </button>
          </div>
          <label
            className="preview-check"
            title="仅视觉演示：启用后把真实的 max 档呈现为紫色渐变/粒子 Ultra 效果，不新增思考等级"
          >
            <input
              type="checkbox"
              checked={ultraDemo}
              onChange={(event) => setUltraDemo(event.target.checked)}
              data-testid="preview-ultra-demo-toggle"
            />
            <span>Ultra 特效演示</span>
          </label>
          <label className="preview-check">
            <input
              type="checkbox"
              checked={simulateReduced}
              onChange={(event) => setSimulateReduced(event.target.checked)}
              data-testid="preview-reduced-toggle"
            />
            <span>减少动效</span>
          </label>
          <label className="preview-check">
            <input
              type="checkbox"
              checked={simulateFailure}
              onChange={(event) => setSimulateFailure(event.target.checked)}
              data-testid="preview-fail-toggle"
            />
            <span>模拟提交失败</span>
          </label>
        </div>
      </header>

      <main className="preview-chat" aria-label="模拟对话">
        <div className="preview-chat-inner">
          <div className="preview-daymark">今天 14:22</div>

          <div className="preview-msg preview-msg--user">
            <div className="preview-bubble">
              帮我把会话状态同步这块重构一下，先把异步竞态的问题梳理清楚。
            </div>
          </div>

          <div className="preview-msg preview-msg--assistant">
            <div className="preview-assistant-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 3.5 14.1 9l5.4 2.1-5.4 2.1L12 18.7l-2.1-5.5L4.5 11 9.9 9 12 3.5Z"
                  fill="currentColor"
                />
              </svg>
            </div>
            <div className="preview-assistant-text">
              <p>
                好的。我会先读一遍现有的请求合并和会话切换逻辑，找出竞态窗口，再给出分步修改方案。
              </p>
              <p className="preview-assistant-muted">
                思考等级来自本机 PI-Desktop 配置快照；独立预览不会调用真实模型或发送请求。
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="preview-composer-wrap">
        <div className="preview-composer">
          <textarea
            className="preview-composer-input"
            rows={2}
            defaultValue=""
            placeholder="输入消息，@ 引用文件…"
            aria-label="消息输入框（预览）"
          />
          <div className="preview-composer-bar">
            <div className="preview-composer-left">
              <button
                type="button"
                className="preview-icon-btn"
                aria-label="添加附件（预览占位）"
                tabIndex={-1}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 5v14M5 12h14"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <span className="preview-composer-hint">独立预览</span>
            </div>
            <div className="preview-composer-right">
              <ModelEffortSelector
                adapter={adapter}
                theme={theme}
                reducedMotion={reducedMotion}
                ultraDemo={ultraDemo}
              />
              <button
                type="button"
                className="preview-send-btn"
                aria-label="发送（预览占位）"
                tabIndex={-1}
              >
                <ArrowUpIcon size={15} />
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
