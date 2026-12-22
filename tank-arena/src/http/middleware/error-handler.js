// HTTP 中间件：统一错误处理与 405 响应（含 Allow 头）。
// ApiError 按既有 status/code/message/details 输出；未预期异常记录日志后降级为 500。

import { ApiError } from '../../core/errors.js';
import { sendJson } from './response.js';

export function sendMethodNotAllowed(res, message, allow) {
  sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message } }, { Allow: allow });
}

export function handleError(err, req, res) {
  if (res.headersSent) {
    // 响应已开始写出（例如 SSE 中途出错），只能结束连接，不能改写状态码。
    try {
      res.end();
    } catch {
      // ignore
    }
    return;
  }
  if (err instanceof ApiError) {
    sendJson(res, err.status, err.toJSON(), err.status === 405 ? { Allow: 'GET, POST, OPTIONS' } : {});
  } else {
    console.error('[tank-arena] 未处理异常:', err);
    sendJson(res, 500, {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' },
    });
  }
}
