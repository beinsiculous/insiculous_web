// Short-lived passes to Cloudflare's TURN service, which carries a party room's picture and sound
// when two networks refuse a direct connection.
//
// The key that makes passes lives in Worker secrets and never reaches a browser. Cloudflare sets no
// spending cap on TURN and a room needs no account, so three things bound what a stranger can run
// up: the rate limit here, the expiry, and revoking each pass when its guest leaves or is removed. They
// slow a determined stranger rather than stop one; deleting the key in Cloudflare stops everybody.

const KEYS_URL = 'https://rtc.live.cloudflare.com/v1/turn/keys';
/** Longer than a party. When it runs out the relay stops, and the controller link carries on. */
const PASS_SECONDS = 4 * 60 * 60;
/** A guest waits on this to get in, and a room without TURN beats a slow door. */
const REQUEST_TIMEOUT_MILLISECONDS = 2000;
/**
 * The two of Cloudflare's addresses worth trying: the quick one, and the one that looks like any
 * secure website to a strict firewall. Browsers warn that five or more servers slow connecting.
 */
const RELAY_URLS = [
  'turn:turn.cloudflare.com:3478?transport=udp',
  'turns:turn.cloudflare.com:443?transport=tcp',
];

/** Returns { issue, revoke }. Neither ever throws: without a pass a room still works. */
export function createTurnPasses(env, fetchImpl = (...parameters) => fetch(...parameters)) {
  const keyId = env?.TURN_KEY_ID;
  const keyToken = env?.TURN_KEY_API_TOKEN;
  const limiter = env?.TURN_PASS_LIMITER;
  // No limiter means no passes: a deploy that loses the binding must not issue without limit.
  const configured = Boolean(keyId && keyToken && limiter);

  function post(path, body) {
    return fetchImpl(`${KEYS_URL}/${keyId}/credentials/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${keyToken}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
    });
  }

  /** One ICE server entry with its username and credential, or null. */
  async function issue() {
    if (!configured) return null;
    try {
      // One count for everybody: the limit protects the bill, so nobody's address is looked at.
      const { success } = await limiter.limit({ key: 'turn-pass' });
      if (!success) return null;
      const response = await post('generate-ice-servers', { ttl: PASS_SECONDS });
      if (!response.ok) return null;
      const { iceServers } = await response.json();
      const relay = iceServers.find((server) => server.username && server.credential);
      const urls = RELAY_URLS.filter((url) => relay.urls.includes(url));
      if (urls.length === 0) return null;
      return { urls, username: relay.username, credential: relay.credential };
    } catch {
      return null;
    }
  }

  async function revoke(username) {
    if (!configured || !username) return;
    try {
      await post(`${encodeURIComponent(username)}/revoke`);
    } catch {
      // It expires by itself.
    }
  }

  return { issue, revoke };
}
