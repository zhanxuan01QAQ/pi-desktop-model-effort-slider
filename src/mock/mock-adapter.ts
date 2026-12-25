import {
  findModel,
  normalizeSelection,
  resolveLevelForModel,
} from "../components/model-effort/capabilities-adapter";
import type {
  ModelCapability,
  ModelEffortAdapter,
  ModelEffortSelection,
} from "../components/model-effort/types";
import { MOCK_MODELS } from "./mock-models";

interface MockAdapterOptions {
  models?: ModelCapability[];
  initialSelection?: ModelEffortSelection;
  /** Simulated network/backend latency for commit calls. */
  latencyMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * In-memory adapter used by the standalone preview and tests.
 * No network requests are made; nothing is persisted.
 */
export class MockModelEffortAdapter implements ModelEffortAdapter {
  readonly models: ModelCapability[];
  readonly latencyMs: number;
  /** Preview-only switch: force every commit to reject so rollback can be inspected. */
  failNextCommit = false;
  private selection: ModelEffortSelection;
  private commitCount = 0;

  constructor(options: MockAdapterOptions = {}) {
    this.models = options.models ?? MOCK_MODELS;
    this.latencyMs = options.latencyMs ?? 180;
    this.selection = normalizeSelection(
      this.models,
      options.initialSelection ?? { modelId: this.models[0]?.id ?? "", level: null },
    );
  }

  get commitCalls(): number {
    return this.commitCount;
  }

  async listModels(): Promise<ModelCapability[]> {
    return this.models;
  }

  async getSelection(): Promise<ModelEffortSelection> {
    return { ...this.selection };
  }

  async setEffort(next: ModelEffortSelection): Promise<ModelEffortSelection> {
    await delay(this.latencyMs);
    if (this.failNextCommit) throw new Error("模拟后端：推理强度保存失败");
    const model = findModel(this.models, next.modelId);
    if (!model) throw new Error("模拟后端：模型不存在");
    this.commitCount += 1;
    this.selection = {
      modelId: model.id,
      level: resolveLevelForModel(model, next.level),
    };
    return { ...this.selection };
  }

  async setModel(next: ModelEffortSelection): Promise<ModelEffortSelection> {
    await delay(this.latencyMs);
    if (this.failNextCommit) throw new Error("模拟后端：模型切换失败");
    const model = findModel(this.models, next.modelId);
    if (!model) throw new Error("模拟后端：模型不存在");
    this.commitCount += 1;
    this.selection = {
      modelId: model.id,
      level: resolveLevelForModel(model, next.level),
    };
    return { ...this.selection };
  }

  /** Preview helper: pretend another session selected a different configuration. */
  async externalSelect(next: ModelEffortSelection): Promise<ModelEffortSelection> {
    this.selection = normalizeSelection(this.models, next);
    return { ...this.selection };
  }
}
