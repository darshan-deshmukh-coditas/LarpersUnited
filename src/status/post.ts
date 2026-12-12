/**
 * Send the status block to the organisers' central URL (Buildathon brief: "posted to a central URL
 * every few minutes"; "the factory writes it, not a person").
 *
 * Runs inside the reporter process: no model is asked, every number is the reporter's. A failed post
 * never stops the reporter; the next tick posts again. Every attempt is appended to
 * `<run>/logs/status-posts.jsonl`, so the trail shows what was sent and when.
 *
 * Configured in `.env` (the URL may carry a token, so it is treated as a secret):
 * - `STATUS_POST_URL`: where to POST. Unset: nothing is sent.
 * - `STATUS_POST_TOKEN`: optional, sent as `Authorization: Bearer <token>`.
 * - `STATUS_POST_FORMAT`: `text` (default: the block as text/plain), `json`, `slack`, `discord`, `teams`.
 */
export const POST_FORMATS = ["text", "json", "slack", "discord", "teams"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

export interface PostTarget {
  url: string;
  token?: string;
  format: PostFormat;
}

export interface PostResult {
  ok: boolean;
  status?: number;
  error?: string;
  ms: number;
}

const POST_TIMEOUT_MS = 10_000;

/** The post target from env vars, or undefined when no URL is set. Bad formats fall back to text. */
export function postTarget(env: Readonly<Record<string, string | undefined>>): PostTarget | undefined {
  const url = env["STATUS_POST_URL"]?.trim();
  if (!url) return undefined;
  const asked = env["STATUS_POST_FORMAT"]?.trim().toLowerCase();
  const format = (POST_FORMATS as readonly string[]).includes(asked ?? "") ? (asked as PostFormat) : "text";
  const token = env["STATUS_POST_TOKEN"]?.trim();
  return { url, format, ...(token ? { token } : {}) };
}

/** The six-line block: everything above the `---` detail line. */
export function headBlock(text: string): string {
  const cut = text.search(/^---\s*$/m);
  return (cut === -1 ? text : text.slice(0, cut)).trimEnd();
}

/** The request body and content type for a format. */
export function postBody(
  format: PostFormat,
  text: string,
  meta: { team: string; runId: string; at: string },
): { body: string; contentType: string } {
  const block = headBlock(text);
  switch (format) {
    case "json":
      return {
        contentType: "application/json",
        body: JSON.stringify({
          team: meta.team,
          runId: meta.runId,
          at: meta.at,
          status: block,
          detail: text,
        }),
      };
    case "slack":
      return { contentType: "application/json", body: JSON.stringify({ text: "```\n" + block + "\n```" }) };
    case "discord":
      return {
        contentType: "application/json",
        body: JSON.stringify({ content: "```\n" + block + "\n```" }),
      };
    case "teams":
      return { contentType: "application/json", body: JSON.stringify({ text: "<pre>" + block + "</pre>" }) };
    case "text":
      return { contentType: "text/plain; charset=utf-8", body: block + "\n" };
  }
}

/** POST once. Never throws. */
export async function postStatus(
  target: PostTarget,
  text: string,
  meta: { team: string; runId: string; at: string },
  doFetch: typeof fetch = fetch,
): Promise<PostResult> {
  const { body, contentType } = postBody(target.format, text, meta);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, POST_TIMEOUT_MS);
  try {
    const response = await doFetch(target.url, {
      method: "POST",
      headers: {
        "content-type": contentType,
        ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
      },
      body,
      signal: controller.signal,
    });
    const ms = Date.now() - started;
    return response.ok
      ? { ok: true, status: response.status, ms }
      : { ok: false, status: response.status, error: `HTTP ${String(response.status)}`, ms };
  } catch (error) {
    const reason = controller.signal.aborted
      ? `no answer within ${String(POST_TIMEOUT_MS)} ms`
      : error instanceof Error
        ? error.message
        : String(error);
    return { ok: false, error: reason, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}
