// 统一的 API 错误类型：HTTP 层根据 status / code / message / details 输出稳定错误结构。

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toJSON() {
    const error = { code: this.code, message: this.message };
    if (this.details !== null && this.details !== undefined) {
      error.details = this.details;
    }
    return { ok: false, error };
  }
}
