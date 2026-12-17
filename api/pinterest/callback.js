import {
  oauthRedirectUri,
  pinterestClientAuth,
  safeEqual,
  savePinterestTokens,
} from "../_lib/pinterest-token.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).send("Method not allowed");
  const stateCookie = (req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith("pinterest_oauth_state="));
  const cookieState = stateCookie ? decodeURIComponent(stateCookie.split("=").slice(1).join("=")) : "";
  const state = String(req.query.state || "");
  res.setHeader("Set-Cookie", "pinterest_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/api/pinterest; Max-Age=0");

  if (!state || !safeEqual(state, cookieState)) return res.status(400).send("OAuth state 검증 실패. 다시 연결을 시작하세요.");
  if (req.query.error) return res.status(400).send(`Pinterest 인증이 취소되었거나 실패했습니다: ${String(req.query.error)}`);
  if (!req.query.code) return res.status(400).send("Pinterest 인증 코드가 없습니다.");

  try {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: String(req.query.code),
      redirect_uri: oauthRedirectUri(req),
    });
    const response = await fetch("https://api.pinterest.com/v5/oauth/token", {
      method: "POST",
      headers: {
        authorization: pinterestClientAuth(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    });
    const data = await response.json();
    if (!response.ok || !data.access_token || !data.refresh_token) {
      throw new Error(`Pinterest 토큰 발급 실패 (${response.status}): ${JSON.stringify(data)}`);
    }

    await savePinterestTokens({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + Number(data.expires_in || 2592000) * 1000,
      refresh_token_expires_at: data.refresh_token_expires_at
        ? Number(data.refresh_token_expires_at) * 1000
        : (data.refresh_token_expires_in ? Date.now() + Number(data.refresh_token_expires_in) * 1000 : null),
      scope: data.scope || "",
      connected_at: new Date().toISOString(),
    });
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.status(200).send("<!doctype html><html lang='ko'><meta charset='utf-8'><meta name='viewport' content='width=device-width'><title>Pinterest 연결 완료</title><body style='font-family:system-ui;padding:32px'><h2>Pinterest 계정 연결 완료</h2><p>토큰이 안전하게 저장되었습니다. 이제 매일 실행할 때 자동으로 갱신됩니다.</p><p><a href='/api/admin'>관리자 페이지로 돌아가기</a></p></body></html>");
  } catch (error) {
    console.error("Pinterest OAuth callback:", error);
    return res.status(500).send(String(error.message || error));
  }
}
