export class ApiError extends Error {
  constructor(code, message, status = 400, options = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.publicMessage = typeof options.publicMessage === 'string' && options.publicMessage.trim()
      ? options.publicMessage.trim()
      : null
  }
}

export function toApiError(error) {
  if (error instanceof ApiError) return error
  return new ApiError('internal_error', '服务暂时不可用', 500)
}

export function errorBody(error) {
  const apiError = toApiError(error)
  return {
    error: {
      code: apiError.code,
      message: apiError.publicMessage || apiError.message,
    },
  }
}
