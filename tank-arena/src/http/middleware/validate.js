// HTTP 中间件：通用请求体读取与字段校验。
// 游戏语义（action / direction / duration / owner / mapId 等）仍由 Game 方法裁决，
// 保证在线接口与离线 LocalHost 使用完全相同的规则，不在 HTTP 层重复实现。

import { ApiError } from '../../core/errors.js';

export const MAX_BODY_BYTES = 16 * 1024;

/** 读取 JSON 对象请求体：16KB 上限、空体、非法 JSON、非对象均返回既有错误码。 */
export async function readJsonBody(req, { allowEmpty = false } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `请求体不能超过 ${MAX_BODY_BYTES} 字节`);
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) {
    if (allowEmpty) return {};
    throw new ApiError(400, 'INVALID_JSON', '请求体不能为空，需要 JSON 对象，例如 {"action":"stop"}');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'INVALID_JSON', '请求体不是合法的 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'INVALID_BODY', '请求体必须是 JSON 对象');
  }
  return parsed;
}

/** 必填字段检查，错误码由调用方按 API 契约指定。 */
export function requireField(body, field, code, message) {
  if (!Object.prototype.hasOwnProperty.call(body, field)) {
    throw new ApiError(400, code, message);
  }
}
