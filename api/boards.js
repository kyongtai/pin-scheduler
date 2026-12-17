import { getPinterestAccessToken } from "./_lib/pinterest-token.js";

export default async function handler(req, res) {
  if (req.query.key !== process.env.CRON_SECRET) return res.status(401).end();

  const base = process.env.PINTEREST_API_BASE || "https://api.pinterest.com";
  const headers = {
    authorization: `Bearer ${process.env.PINTEREST_ACCESS_TOKEN}`,
    "content-type": "application/json",
  };

  try {
    // ?create=보드이름 이면 보드를 새로 만들어요
    if (req.query.create) {
      const accessToken = await getPinterestAccessToken();
    headers.authorization = `Bearer ${accessToken}`;

    const r = await fetch(`${base}/v5/boards`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: req.query.create }),
      });
      return res.status(r.status).json(await r.json());
    }

    // 기본은 보드 목록 조회
    const r = await fetch(`${base}/v5/boards`, { headers });
    const data = await r.json();
    return res
      .status(r.status)
      .json(r.ok ? (data.items || []).map((b) => ({ id: b.id, name: b.name })) : data);
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
