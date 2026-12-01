// Error codes shared by all Edge Functions. Keep in sync with SQLSTATE codes (class WX). HTTP
// statuses and responses are in serve.ts.
type ErrorCode =
  | "unauthorized"
  | "bad_request"
  | "conflict"
  | "not_implemented"
  | "unavailable"
  | "internal";

class WaxError extends Error {
  constructor(public code: ErrorCode, message: string = code) {
    super(message);
  }
}

// SQLSTATEs raised by Wax SQL functions; messages start with "<code>: ".
const sqlCodes: Record<string, ErrorCode> = {
  WX002: "unauthorized",
  WX003: "bad_request",
  WX004: "conflict",
};

/**
 * Turns an error returned by `.rpc()` into a WaxError with the SQL message. Anything else
 * becomes a plain Error, which serve.ts logs and reports as "internal".
 */
function fromRpc(error: { code?: string; message: string }): Error {
  const code = sqlCodes[error.code ?? ""];
  return !code
    ? new Error(`rpc failed: ${error.code} ${error.message}`)
    : new WaxError(code, error.message.replace(/^[a-z_]+: /, ""));
}

export { fromRpc, WaxError };
export type { ErrorCode };
