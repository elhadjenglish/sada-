// Minimal Upstash Redis REST client (server only). Used by Speaking Rush Duel rooms.
// Needs UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (or Vercel KV's KV_REST_API_URL + KV_REST_API_TOKEN).
const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

export const redisReady = () => !!(url() && token());

export class RedisDown extends Error {}

/** Runs several commands in one request. Returns their results in order. */
export async function pipe(cmds) {
  let r;
  try {
    r = await fetch(`${url()}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds.map((c) => c.map(String))),
      signal: AbortSignal.timeout(4000),
    });
  } catch { throw new RedisDown('redis unreachable'); }
  if (!r.ok) throw new RedisDown(`redis ${r.status}`);
  const out = await r.json();
  return out.map((x) => (x && 'error' in x && x.error ? null : x?.result ?? null));
}
