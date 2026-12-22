// DeepSeek 模型调用：请求校验 + 一次 chat/completions 往返（零依赖，用 Node 18+ 内置 fetch）。
//
// 密钥只存在于服务端配置（见 ai-config.js），不会出现在任何响应、日志或前端代码里。

import { ApiError } from '../core/errors.js';

const ROLES = new Set(['system', 'user', 'assistant']);
const MAX_MESSAGES = 32;
const MAX_CONTENT_CHARS = 8000;
const MAX_TOKENS_LIMIT = 8192;
const MIN_TEMPERATURE = 0;
const MAX_TEMPERATURE = 2;

function invalid(message) {
  return new ApiError(400, 'INVALID_MESSAGES', message);
}

function normalizeMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw invalid('messages 必须是非空数组，元素形如 {"role":"user","content":"你好"}');
  }
  if (raw.length > MAX_MESSAGES) {
    throw invalid(`messages 最多 ${MAX_MESSAGES} 条，当前 ${raw.length} 条`);
  }
  return raw.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw invalid(`messages[${i}] 必须是对象`);
    }
    const { role, content } = item;
    if (!ROLES.has(role)) {
      throw invalid(`messages[${i}].role 必须是 system / user / assistant`);
    }
    if (typeof content !== 'string' || content.trim() === '') {
      throw invalid(`messages[${i}].content 必须是非空字符串`);
    }
    if (content.length > MAX_CONTENT_CHARS) {
      throw invalid(`messages[${i}].content 不能超过 ${MAX_CONTENT_CHARS} 个字符`);
    }
    return { role, content };
  });
}

/**
 * 校验 POST /api/ai/chat 的请求体。
 * @returns {{ messages: Array<{role:string,content:string}>, temperature: number|null, maxTokens: number }}
 */
export function normalizeChatRequest(body, config) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('请求体必须是 JSON 对象');
  }

  let messages;
  if (Array.isArray(body.messages)) {
    messages = normalizeMessages(body.messages);
  } else if (typeof body.prompt === 'string') {
    const prompt = body.prompt.trim();
    if (!prompt) throw invalid('prompt 不能为空');
    if (prompt.length > MAX_CONTENT_CHARS) {
      throw invalid(`prompt 不能超过 ${MAX_CONTENT_CHARS} 个字符`);
    }
    messages = [{ role: 'user', content: prompt }];
  } else {
    throw invalid('需要 messages 数组（[{role,content}]）或 prompt 字符串');
  }

  let temperature = null;
  if (body.temperature !== undefined && body.temperature !== null) {
    const t = body.temperature;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < MIN_TEMPERATURE || t > MAX_TEMPERATURE) {
      throw new ApiError(400, 'INVALID_TEMPERATURE', `temperature 必须是 ${MIN_TEMPERATURE}–${MAX_TEMPERATURE} 之间的数字`);
    }
    temperature = t;
  }

  let maxTokens = config.maxTokens;
  if (body.maxTokens !== undefined && body.maxTokens !== null) {
    const n = body.maxTokens;
    if (!Number.isInteger(n) || n < 1 || n > MAX_TOKENS_LIMIT) {
      throw new ApiError(400, 'INVALID_MAX_TOKENS', `maxTokens 必须是 1–${MAX_TOKENS_LIMIT} 的整数`);
    }
    maxTokens = n;
  }

  return { messages, temperature, maxTokens };
}

/**
 * 调用 DeepSeek chat/completions。
 * @param {object} config             loadAiConfig() 的返回值
 * @param {{messages:Array,temperature:number|null,maxTokens:number}} request
 * @param {object} [options]
 * @param {Function} [options.fetchImpl] 注入 fetch（测试用）
 * @returns {Promise<{reply:string, model:string, usage:object|null, finishReason:string|null}>}
 */
export async function chatWithDeepSeek(config, request, options = {}) {
  if (!config.configured) {
    throw new ApiError(503, 'AI_NOT_CONFIGURED', '尚未配置 DeepSeek API Key，无法调用模型', {
      howToConfigure: [
        '设置环境变量 DEEPSEEK_API_KEY 后重启服务',
        `或在 ${config.configFile} 中填写 {"deepseek":{"apiKey":"sk-..."}}`,
      ],
      statusEndpoint: 'GET /api/ai/chat',
    });
  }

  const { fetchImpl = fetch } = options;
  const payload = {
    model: config.model,
    messages: request.messages,
    stream: false,
    max_tokens: request.maxTokens,
  };
  if (request.temperature !== null) payload.temperature = request.temperature;

  let res;
  try {
    res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ApiError(504, 'AI_TIMEOUT', `调用 DeepSeek 超时（超过 ${config.timeoutMs} ms）`);
    }
    // 注意：这里只带错误来源，绝不回显 Authorization 头或密钥
    throw new ApiError(502, 'AI_UPSTREAM_ERROR', `无法连接 DeepSeek：${err?.message ?? '网络错误'}`, {
      baseUrl: config.baseUrl,
    });
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    // 上游返回非 JSON 时下面统一按错误处理
  }

  if (!res.ok) {
    const upstreamMessage =
      (data && data.error && (data.error.message || data.error.type)) || `HTTP ${res.status}`;
    throw new ApiError(502, 'AI_UPSTREAM_ERROR', `DeepSeek 返回 ${res.status}：${upstreamMessage}`, {
      upstreamStatus: res.status,
      upstreamType: (data && data.error && data.error.type) || null,
    });
  }

  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
  const content = choice && choice.message ? choice.message.content : null;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new ApiError(502, 'AI_UPSTREAM_ERROR', 'DeepSeek 响应中没有可用的回复内容');
  }

  return {
    reply: content,
    model: (data && data.model) || config.model,
    usage: (data && data.usage) || null,
    finishReason: choice.finish_reason ?? null,
  };
}
