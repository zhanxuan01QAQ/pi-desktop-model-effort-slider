import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, SearchIcon } from "./icons";
import type { ModelCapability } from "./types";

interface ModelPickerProps {
  models: readonly ModelCapability[];
  selectedModelId: string;
  onSelect: (modelId: string) => void;
  reducedMotion: boolean;
}

function matchesQuery(model: ModelCapability, query: string): boolean {
  if (!query) return true;
  const haystack = [
    model.name,
    model.provider,
    model.description ?? "",
    ...model.levels.map((level) => `${level.value} ${level.label}`),
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

/**
 * Scrollable, searchable model list. Selecting a row returns to the effort panel.
 */
export function ModelPicker({
  models,
  selectedModelId,
  onSelect,
  reducedMotion,
}: ModelPickerProps) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () => models.filter((model) => matchesQuery(model, query.trim())),
    [models, query],
  );
  const selectedIndex = filtered.findIndex((model) => model.id === selectedModelId);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, selectedIndex));
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => inputRef.current?.focus({ preventScroll: true }),
      reducedMotion ? 0 : 40,
    );
    return () => window.clearTimeout(timer);
  }, [reducedMotion]);

  useEffect(() => {
    // Keep a valid active row when the query changes; prefer the selected one.
    setActiveIndex((current) => {
      if (!filtered.length) return 0;
      if (selectedIndex >= 0) return selectedIndex;
      return Math.min(current, filtered.length - 1);
    });
  }, [query, filtered.length, selectedIndex]);

  useEffect(() => {
    optionRefs.current[activeIndex]?.scrollIntoView?.({
      block: "nearest",
    });
  }, [activeIndex]);

  const moveActive = (delta: number) => {
    if (!filtered.length) return;
    setActiveIndex((current) => {
      const next = (current + delta + filtered.length) % filtered.length;
      return next;
    });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(Math.max(0, filtered.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const model = filtered[activeIndex];
      if (model) onSelect(model.id);
    }
  };

  return (
    <div className="mes-picker" data-testid="mes-model-picker">
      <label className="mes-search">
        <SearchIcon size={14} className="mes-search-icon" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="搜索模型…"
          aria-label="搜索模型"
          aria-controls="mes-model-listbox"
          aria-activedescendant={
            filtered[activeIndex] ? `mes-model-option-${activeIndex}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          data-testid="mes-model-search"
        />
      </label>

      <div
        ref={listRef}
        className="mes-model-list"
        role="listbox"
        id="mes-model-listbox"
        aria-label="模型列表"
        data-testid="mes-model-list"
      >
        {filtered.length === 0 ? (
          <div className="mes-picker-empty">没有匹配的模型</div>
        ) : (
          filtered.map((model, index) => {
            const selected = model.id === selectedModelId;
            const active = index === activeIndex;
            const levelCount = model.levels.length;
            return (
              <button
                key={model.id}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                type="button"
                id={`mes-model-option-${index}`}
                role="option"
                aria-selected={selected}
                className={`mes-model-option ${selected ? "is-selected" : ""} ${active ? "is-active" : ""}`}
                onClick={() => onSelect(model.id)}
                onMouseEnter={() => setActiveIndex(index)}
                data-testid={`mes-model-option-${model.id}`}
                data-model-id={model.id}
              >
                <span className="mes-model-option-main">
                  <span className="mes-model-option-name">{model.name}</span>
                  <span className="mes-model-option-meta">
                    <span>{model.provider}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {levelCount > 0 ? `${levelCount} 档推理` : "无推理档位"}
                    </span>
                    {model.levels.some((level) => level.mode === "ultra") ? (
                      <span className="mes-model-option-ultra">Ultra</span>
                    ) : null}
                  </span>
                </span>
                <span className="mes-model-option-check" aria-hidden="true">
                  {selected ? <CheckIcon size={14} /> : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
