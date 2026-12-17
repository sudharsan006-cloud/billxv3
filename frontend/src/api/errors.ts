/**
 * Extracts a human-readable error message from an API error response, or falls back to a default string.
 */
export function getApiErrorMessage(err: unknown, fallback: string): string {
  const msg = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  return typeof msg === 'string' && msg.trim().length > 0 ? msg : fallback;
}

/**
 * Formats an initial page-load error so server diagnostics remain visible alongside the base message.
 */
export function formatLoadError(err: unknown, baseMessage: string): string {
  const msg = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  if (typeof msg === 'string' && msg.trim().length > 0) {
    return `${baseMessage.replace(/\.$/, '')}: ${msg}`;
  }
  return baseMessage;
}
