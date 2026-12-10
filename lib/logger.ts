type LogContext = Record<string, unknown>;

function serializeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

/** Structured JSON-line logging — no external account required, visible in Vercel's function logs. */
export function logError(scope: string, error: unknown, context?: LogContext): void {
  console.error(
    JSON.stringify({
      level: "error",
      scope,
      timestamp: new Date().toISOString(),
      ...serializeError(error),
      ...(context ? { context } : {}),
    }),
  );
}

export function logInfo(scope: string, message: string, context?: LogContext): void {
  console.log(
    JSON.stringify({
      level: "info",
      scope,
      message,
      timestamp: new Date().toISOString(),
      ...(context ? { context } : {}),
    }),
  );
}

export function logWarn(scope: string, message: string, context?: LogContext): void {
  console.warn(
    JSON.stringify({
      level: "warn",
      scope,
      message,
      timestamp: new Date().toISOString(),
      ...(context ? { context } : {}),
    }),
  );
}
