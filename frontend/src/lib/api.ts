const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
const TIMEOUT_MS = 90_000;

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number, // 0 when no response arrived
    public isNetworkError = false,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ValidationIssue {
  loc?: (string | number)[];
  msg?: string;
}

function errorMessage(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return (detail as ValidationIssue[])
      .map((issue) => {
        const field = String(issue.loc?.at(-1) ?? "input").replaceAll("_", " ");
        return `${field}: ${(issue.msg ?? "is invalid").replace(/^Value error, /, "")}`;
      })
      .join("; ");
  }
  return status >= 500
    ? "The server had a problem. Please try again."
    : `Request failed (HTTP ${status}).`;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      signal: options.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    // A caller cancelling its own request is not a failure to report.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    // Also covers unhandled 500s, which arrive without CORS headers.
    throw new ApiError("Could not reach the server. Check your connection and try again.", 0, true);
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(errorMessage(response.status, body), response.status);
  if (body === null) throw new ApiError("The server sent an unreadable response.", response.status);
  return body as T;
}
