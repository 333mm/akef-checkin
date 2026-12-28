// fetch with a per-request timeout and a small number of retries on
// network errors / timeouts, so a hung connection fails fast instead
// of stalling the workflow until the job timeout.
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;

export async function fetchWithTimeout(
    url: string,
    init: RequestInit = {},
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
    retries: number = DEFAULT_RETRIES,
): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        } catch (error) {
            lastError = error;
            const isTimeout = error instanceof Error &&
                (error.name === "TimeoutError" || error.name === "AbortError");
            console.error(
                `fetch attempt ${attempt + 1}/${retries + 1} failed` +
                `${isTimeout ? ` (timeout after ${timeoutMs}ms)` : ""}: ` +
                `${error instanceof Error ? error.message : String(error)}`,
            );
            if (attempt < retries) {
                await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
            }
        }
    }
    throw lastError;
}
