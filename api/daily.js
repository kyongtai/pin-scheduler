export const config = { maxDuration: 60 };

import { getPinterestAccessToken } from "./_lib/pinterest-token.js";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";

async function gemini(model, body) {
  const maxRetries = 3;
  const retryDelayMs = 5000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let r;
    let data;

    try {
      r = await fetch(`${GEMINI}/${model}:generateContent`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify(body),
      });
      const responseText = await r.text();
      try {
        data = JSON.parse(responseText);
      } catch {
        data = { raw: responseText };
      }
    } catch (error) {
      if (attempt >= maxRetries) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      continue;
    }

    if (r.ok) return data;

    // Gemini 503은 일시적인 서버 혼잡일 수 있어 최대 3회 재시도
    if (r.status === 503 && attempt < maxRetries) {
      console.warn(`Gemini 503 응답: ${attempt + 1}/${maxRetries}회 재시도 대기`);
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      continue;
    }

    throw new Error(JSON.stringify(data));
  }

  throw new Error("Gemini 요청 재시도 횟수를 초과했습니다.");
}

async function isEnabled() {
  try {
    const r = await fetch(
      `https://api.vercel.com/v10/projects/${process.env.VERCEL_PROJECT_ID}/env?decrypt=true`,
      { headers: { authorization: `Bearer ${process.env.VERCEL_API_TOKEN}` } }
    );
    if (!r.ok) return false;
    const d = await r.json();
    const e = (d.envs || []).find((x) => x.key === "SCHEDULE_ENABLED");
    return e?.value === "true";
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).end();
  }

  if (req.headers["x-force"] !== "1" && !(await isEnabled())) {
    return res.status(200).json({ skipped: "schedule is off" });
  }

  try {
    // 1. Gemini 텍스트: 주제 생성
    const today = new Date().toISOString().slice(0, 10);
    const prompt = `너는 Pinterest용 힐링 문구 포스터 기획자야. 오늘 날짜(${today})를 시드로 삼아 매번 다른 새로운 주제를 골라서 아래 JSON으로만 출력해.
{
 "title": "짧은 영어 제목 (5단어 이내)",
 "body": "위로하는 쉬운 영어 문장 2~3줄 (욕설, 민감 표현 금지)",
 "image_prompt": "세로 2:3 포스터, 귀여운 손그림 일러스트, 캡모자 쓴 여행자와 코기 강아지 등장, 큰 손글씨 제목과 본문 글자를 정확히 포함, 밝고 따뜻한 색감. title과 body를 철자 그대로 넣고 다른 글자는 넣지 마.",
 "pin_title": "검색 키워드가 들어간 핀 제목 (100자 이내)",
 "pin_description": "검색 키워드와 해시태그가 들어간 핀 설명"
}`;

    const textData = await gemini(process.env.GEMINI_TEXT_MODEL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json" },
    });
    const raw = textData.candidates[0].content.parts[0].text;
    const topic = JSON.parse(raw.replace(/```json|```/g, "").trim());

    // 2. Cloudflare Workers AI: 무료 FLUX 이미지 생성
    if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN) {
      throw new Error("Cloudflare 환경변수 누락: CLOUDFLARE_ACCOUNT_ID와 CLOUDFLARE_API_TOKEN을 설정하세요.");
    }

    const imagePrompt = `${topic.image_prompt}\n\n제목: "${topic.title}"\n본문: "${topic.body}"\n\n세로형 2:3 구도, 포스터 디자인, 글자는 제목과 본문만 정확하게 표시.`;
    const imageRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
        },
        body: JSON.stringify({
          prompt: imagePrompt,
          steps: 4,
        }),
      }
    );

    if (!imageRes.ok) {
      const errorText = await imageRes.text();
      throw new Error(`Cloudflare 이미지 생성 실패 (${imageRes.status}): ${errorText}`);
    }

    let imageBase64;
    let imageMime = "image/jpeg";
    const responseType = imageRes.headers.get("content-type") || "";

    if (responseType.includes("application/json")) {
      const imageData = await imageRes.json();
      imageBase64 =
        imageData?.result?.image ||
        imageData?.result?.data ||
        imageData?.image;
      if (!imageBase64) {
        throw new Error(`Cloudflare 응답에 이미지 데이터가 없습니다: ${JSON.stringify(imageData).slice(0, 1200)}`);
      }
      imageMime = imageData?.result?.mime_type || "image/jpeg";
    } else {
      const imageBuffer = Buffer.from(await imageRes.arrayBuffer());
      imageBase64 = imageBuffer.toString("base64");
      if (responseType.startsWith("image/")) imageMime = responseType.split(";")[0];
    }

    if (!imageBase64) throw new Error("이미지가 생성되지 않았어요");
    const imagePart = {
      inlineData: {
        mimeType: imageMime,
        data: imageBase64,
      },
    };

    // 3. Pinterest: 핀 게시
    const base = process.env.PINTEREST_API_BASE || "https://api.pinterest.com";
    const pinterestAccessToken = await getPinterestAccessToken();
    const pinRes = await fetch(`${base}/v5/pins`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${pinterestAccessToken}`,
      },
      body: JSON.stringify({
        board_id: process.env.PINTEREST_BOARD_ID,
        title: topic.pin_title.slice(0, 100),
        description: topic.pin_description,
        media_source: {
          source_type: "image_base64",
          content_type: imagePart.inlineData.mimeType || "image/png",
          data: imagePart.inlineData.data,
        },
      }),
    });
    const pinData = await pinRes.json();
    if (!pinRes.ok) throw new Error(JSON.stringify(pinData));

    return res.status(200).json({ ok: true, title: topic.title, pin: pinData.id });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: String(e) });
  }
}
