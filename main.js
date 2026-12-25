"use strict";

/**
 * 模型与推理强度滑块 — PI-Desktop 插件主进程
 *
 * 插件主进程只做只读能力与设置查询：
 *   - models.list：把宿主 pi.models.list() 的真实模型与 thinkingLevels 传给渲染层；
 *   - preferences.get：读取插件设置（ultraDemo 仅控制 max 档的视觉演示）；
 *   - session.active：在 DOM 尚未挂载会话面板时提供当前活动会话 id。
 *
 * 会话模型/思考等级的读写由渲染层通过 PI-Desktop 自带本地桥接
 * （sessionGet / sessionConfigureModel / providersList）完成，与宿主输入框
 * 原生模型切换走同一通道。主进程不联网、不读写文件，也不接触供应商密钥。
 */

const MODELS_TTL_MS = 3000;
let modelsCache = { at: 0, items: [] };
let settingsCache = { at: 0, values: { ultraDemo: false } };

async function onLoad() {
  modelsCache = { at: 0, items: [] };
  settingsCache = { at: 0, values: { ultraDemo: false } };
}

async function onUnload() {
  modelsCache = { at: 0, items: [] };
  settingsCache = { at: 0, values: { ultraDemo: false } };
}

async function readSettings() {
  const now = Date.now();
  if (now - settingsCache.at > 1000) {
    let raw = {};
    try {
      raw = (await pi.plugin.getSettings()) ?? {};
    } catch {
      raw = {};
    }
    settingsCache = { at: now, values: { ultraDemo: raw.ultraDemo === true } };
  }
  return { ...settingsCache.values };
}

async function readModels() {
  const now = Date.now();
  if (now - modelsCache.at > MODELS_TTL_MS) {
    let items = [];
    try {
      const res = await pi.models.list();
      if (Array.isArray(res)) items = res;
      else if (res && Array.isArray(res.models)) items = res.models;
    } catch {
      items = [];
    }
    modelsCache = { at: now, items };
  }
  return modelsCache.items;
}

function projectModel(item) {
  if (!item || typeof item !== "object") return null;
  const providerId = typeof item.providerId === "string" ? item.providerId.trim() : "";
  const modelId = typeof item.modelId === "string" ? item.modelId.trim() : "";
  const rawKey = typeof item.key === "string" ? item.key.trim() : "";
  const key = rawKey || (providerId && modelId ? `${providerId}/${modelId}` : "");
  if (!key) return null;
  return {
    key,
    providerId,
    providerName: typeof item.providerName === "string" ? item.providerName : "",
    modelId,
    label: typeof item.label === "string" ? item.label : "",
    alias: typeof item.alias === "string" ? item.alias : "",
    supportsReasoning: item.supportsReasoning === true,
    isDefault: item.isDefault === true,
    thinkingLevels: Array.isArray(item.thinkingLevels)
      ? item.thinkingLevels.filter((level) => typeof level === "string" && level.trim()).map((level) => level.trim())
      : [],
  };
}

async function onRendererCall(method, args) {
  const name = String(method ?? "");
  if (name === "models.list") {
    const models = await readModels();
    return { models: models.map(projectModel).filter(Boolean) };
  }
  if (name === "preferences.get") {
    return await readSettings();
  }
  if (name === "session.active") {
    try {
      const active = await pi.session.getActive();
      return { sessionId: active && typeof active.sessionId === "string" ? active.sessionId : null };
    } catch {
      return { sessionId: null };
    }
  }
  throw new Error(`onRendererCall: unknown method ${name}`);
}

module.exports = { onLoad, onUnload, onRendererCall };
