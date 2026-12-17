import crypto from "node:crypto";

const TOKEN_KEY = "pinterest:oauth:tokens";

function redisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Upstash Redis 환경변수(UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN)가 필요합니다.");
  return { url: url.replace(/\/$/, ""), token };
}

async function redis(command, ...args) {
  const { url, token } = redisConfig();
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify([command, ...args]),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(`토큰 저장소 오류: ${data.error || response.status}`);
  return data.result;
}

export async function savePinterestTokens(tokens) {
  await redis("SET", TOKEN_KEY, JSON.stringify(tokens));
}

export async function getPinterestTokens() {
  const raw = await redis("GET", TOKEN_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { throw new Error("저장된 Pinterest 토큰 데이터가 손상되었습니다."); }
}

function pinterestBasicAuth() {
  const id = process.env.PINTEREST_CLIENT_ID;
  const secret = process.env.PINTEREST_CLIENT_SECRET;
  if (!id || !secret) throw new Error("PINTEREST_CLIENT_ID와 PINTEREST_CLIENT_SECRET 환경변수를 설정하세요.");
  return "Basic " + Buffer.from(`${id}:${secret}`).toString("base64");
}

export async function getPinterestAccessToken() {
  // 기존 환경변수 방식도 OAuth 연결 전까지 계속 지원합니다.
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    if (process.env.PINTEREST_ACCESS_TOKEN) return process.env.PINTEREST_ACCESS_TOKEN;
    throw new Error("Pinterest OAuth 저장소가 설정되지 않았습니다.");
  }

  const tokens = await getPinterestTokens();
  if (!tokens?.access_token || !tokens?.refresh_token) {
    if (process.env.PINTEREST_ACCESS_TOKEN) return process.env.PINTEREST_ACCESS_TOKEN;
    throw new Error("Pinterest 계정 연결이 필요합니다. /api/pinterest/auth 에 접속해 연결하세요.");
  }

  if (Number(tokens.expires_at || 0) > Date.now() + 5 * 60 * 1000) return tokens.access_token;

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  const response = await fetch("https://api.pinterest.com/v5/oauth/token", {
    method: "POST",
    headers: {
      authorization: pinterestBasicAuth(),
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    throw new Error(`Pinterest 토큰 자동 갱신 실패 (${response.status}): ${JSON.stringify(data)}`);
  }

  const updated = {
    ...tokens,
    access_token: data.access_token,
    refresh_token: data.refresh_token || tokens.refresh_token,
    expires_at: Date.now() + Number(data.expires_in || 2592000) * 1000,
    refresh_token_expires_at: data.refresh_token_expires_at
      ? Number(data.refresh_token_expires_at) * 1000
      : (data.refresh_token_expires_in
        ? Date.now() + Number(data.refresh_token_expires_in) * 1000
        : tokens.refresh_token_expires_at),
    scope: data.scope || tokens.scope,
    updated_at: new Date().toISOString(),
  };
  await savePinterestTokens(updated);
  return updated.access_token;
}

export function makeOAuthState() {
  return crypto.randomBytes(24).toString("hex");
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function pinterestClientAuth() {
  return pinterestBasicAuth();
}

export function oauthRedirectUri(req) {
  const base = (process.env.APP_URL || `${req.headers["x-forwarded-proto"] || "https"}://${req.headers.host}`).replace(/\/$/, "");
  return `${base}/api/pinterest/callback`;
}
