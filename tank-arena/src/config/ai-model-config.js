// DeepSeek 接入配置：密钥只从配置项读取，代码里不出现任何真实 Key。
//
// 读取优先级（高 → 低）：
//   1. 环境变量：DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL / DEEPSEEK_MAX_TOKENS
//   2. 配置文件：config.local.json（已被 .gitignore 忽略；可用 TANK_AI_CONFIG 指定其它路径）
//   3. 内置默认值
//
// config.local.json 两种写法都支持：
//   { "deepseek": { "apiKey": "sk-...", "model": "deepseek-chat" } }
//   { "apiKey": "sk-...", "model": "deepseek-chat" }

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 配置文件根目录仍是项目根（模块从 src/ 下移到 src/config/ 后需多回退一级）。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const AI_PROVIDER = 'deepseek';

export const DEFAULT_AI_CONFIG = Object.freeze({
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  timeoutMs: 30000,
  maxTokens: 512,
  configFile: 'config.local.json',
});

function toText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' ? null : text;
}

function toPositiveInt(value, fallback) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function normalizeBaseUrl(value) {
  const text = toText(value);
  if (!text) return DEFAULT_AI_CONFIG.baseUrl;
  if (!/^https?:\/\//i.test(text)) {
    throw new Error(`DeepSeek baseUrl 必须以 http:// 或 https:// 开头，当前为：${text}`);
  }
  return text.replace(/\/+$/, '');
}

/** 读取配置文件；不存在返回空对象，JSON 损坏则直接报错，避免「填了 Key 却静默不生效」。 */
function readConfigFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return {};
    throw new Error(`无法读取 AI 配置文件 ${file}：${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`AI 配置文件不是合法 JSON（${file}）：${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`AI 配置文件必须是 JSON 对象（${file}）`);
  }
  const scoped = parsed.deepseek ?? parsed.ai ?? parsed;
  return scoped && typeof scoped === 'object' && !Array.isArray(scoped) ? scoped : {};
}

/**
 * 载入 DeepSeek 配置。
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]  环境变量来源（测试可注入）
 * @param {string} [options.root]            配置文件根目录
 * @param {string} [options.configPath]      指定配置文件（优先于 TANK_AI_CONFIG）
 */
export function loadAiConfig(options = {}) {
  const { env = process.env, root = ROOT, configPath } = options;
  const relativeConfigFile = toText(configPath) ?? toText(env.TANK_AI_CONFIG) ?? DEFAULT_AI_CONFIG.configFile;
  const file = path.resolve(root, relativeConfigFile);
  const fileConfig = readConfigFile(file);

  const envKey = toText(env.DEEPSEEK_API_KEY);
  const fileKey = toText(fileConfig.apiKey ?? fileConfig.api_key);
  const apiKey = envKey ?? fileKey;
  const apiKeySource = envKey ? 'env:DEEPSEEK_API_KEY' : fileKey ? `config:${relativeConfigFile}` : null;

  const config = {
    provider: AI_PROVIDER,
    apiKey,
    apiKeySource,
    configured: Boolean(apiKey),
    baseUrl: normalizeBaseUrl(toText(env.DEEPSEEK_BASE_URL) ?? fileConfig.baseUrl ?? fileConfig.base_url),
    model: toText(env.DEEPSEEK_MODEL) ?? toText(fileConfig.model) ?? DEFAULT_AI_CONFIG.model,
    timeoutMs:
      toPositiveInt(env.DEEPSEEK_TIMEOUT_MS) ?? toPositiveInt(fileConfig.timeoutMs) ?? DEFAULT_AI_CONFIG.timeoutMs,
    maxTokens:
      toPositiveInt(env.DEEPSEEK_MAX_TOKENS) ?? toPositiveInt(fileConfig.maxTokens) ?? DEFAULT_AI_CONFIG.maxTokens,
    configFile: relativeConfigFile,
  };
  return Object.freeze(config);
}

/** 对外暴露的接入状态：绝不包含 apiKey 本身。 */
export function describeAiConfig(config) {
  return {
    provider: config.provider,
    configured: config.configured,
    model: config.model,
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    maxTokens: config.maxTokens,
    apiKeySource: config.apiKeySource,
    configFile: config.configFile,
    hint: config.configured
      ? `已从 ${config.apiKeySource} 读取 DeepSeek API Key；POST /api/ai/chat 即可调用 ${config.model}`
      : `未配置 DeepSeek API Key：设置环境变量 DEEPSEEK_API_KEY，或在 ${config.configFile} 中填写 {"deepseek":{"apiKey":"sk-..."}}，然后重启服务`,
  };
}
