import { makeOAuthState, oauthRedirectUri } from "../_lib/pinterest-token.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).send("Method not allowed");
  const clientId = process.env.PINTEREST_CLIENT_ID;
  const sessionSecret = process.env.SESSION_SECRET;
  if (!clientId || !sessionSecret) return res.status(500).send("PINTEREST_CLIENT_ID와 SESSION_SECRET 환경변수를 설정하세요.");

  const state = makeOAuthState();
  const redirectUri = oauthRedirectUri(req);
  res.setHeader("Set-Cookie", `pinterest_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/api/pinterest; Max-Age=600`);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "boards:read,boards:write,pins:read,pins:write",
    state,
  });
  return res.redirect(`https://www.pinterest.com/oauth/?${params.toString()}`);
}
