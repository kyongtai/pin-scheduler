export const config = { maxDuration: 60 };

import { getPinterestAccessToken } from "./_lib/pinterest-token.js";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";
const HISTORY_KEY = "pin-scheduler:recent-topics";
const HISTORY_LIMIT = 30;

async function readTopicHistory() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return [];
  const response = await fetch(`${url.replace(/\\/$/, "")}/get/${encodeURIComponent(HISTORY_KEY)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Upstash 주제 기록 조회 실패: ${response.status}`);
  const data = await response.json();
  if (!data.result) return [];
  try {
    const parsed = JSON.parse(data.result);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveTopicHistory(history, topic) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return;
  const next = [{
    title: topic.title,
    pin_title: topic.pin_title,
    body: topic.body,
    saved_at: new Date().toISOString(),
  }, ...history].slice(0, HISTORY_LIMIT);
  const response = await fetch(`${url.replace(/\\/$/, "")}/set/${encodeURIComponent(HISTORY_KEY)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(JSON.stringify(next)),
  });
  if (!response.ok) throw new Error(`Upstash 주제 기록 저장 실패: ${response.status}`);
}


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
    // 1. Gemini 텍스트: 최근 게시물과 겹치지 않는 새 주제 생성
    const history = await readTopicHistory();
    const recentSummary = history.map((item) =>
      `- 제목: ${item.title}; 핀 제목: ${item.pin_title}; 문구: ${item.body}`
    ).join("\\n") || "(최근 게시 기록 없음)";
    const generationSeed = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const prompt = `너는 Pinterest 검색 유입과 Redbubble 상품 관심을 고려하는 전문 포스터 기획자이자 카피라이터야.
이번 실행의 고유 시드: ${generationSeed}
매번 완전히 새로운 주제와 문구를 기획해. 특정 캐릭터, 코기, 여행자, 캡모자, 손그림 스타일을 고정하지 말고 주제에 가장 어울리는 소재와 시각 스타일을 다양하게 선택해.
최근 게시물과 주제, 핵심 문구, 제목, 구성, 이미지 소재가 겹치지 않게 해. 단어 몇 개만 바꾼 유사 콘텐츠도 금지해.
최근 게시 기록:
${recentSummary}

아래 JSON 형식으로만 출력해.
{
 "title": "포스터에 들어갈 짧고 기억하기 쉬운 영어 제목 (2~6단어)",
 "body": "주제에 맞는 독창적인 쉬운 영어 문구 2~3줄. 매번 표현과 메시지를 새로 작성",
 "image_prompt": "세로 2:3 포스터 디자인. 이번 주제에 가장 적합한 독창적인 소재, 인물 또는 사물, 배경, 색상 팔레트, 일러스트/그래픽 스타일, 레이아웃을 구체적으로 묘사. title과 body를 철자 그대로 포함하고 다른 글자는 넣지 말 것. 이전 게시물의 캐릭터나 구성을 반복하지 말 것.",
 "pin_title": "Pinterest 검색 의도를 반영한 자연스러운 영문 핀 제목 (100자 이내)",
 "pin_description": "이미지의 실제 소재와 분위기를 구체적으로 설명하고 관련 검색어를 자연스럽게 포함한 영문 설명. 마지막에 주제에 맞는 해시태그 4~7개 포함."
}
제목·본문·이미지 콘셉트·핀 제목·설명은 서로 일관되어야 하며, 이전 게시물의 문구를 재사용하지 마.`;

    const textData = await gemini(process.env.GEMINI_TEXT_MODEL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 1.0 },
    });
    const raw = textData.candidates[0].content.parts[0].text;
    const topic = JSON.parse(raw.replace(/```json|```/g, "").trim());
    for (const key of ["title", "body", "image_prompt", "pin_title", "pin_description"]) {
      if (typeof topic[key] !== "string" || !topic[key].trim()) {
        throw new Error(`Gemini 생성 결과에 ${key} 항목이 없거나 비어 있습니다.`);
      }
    }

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

    await saveTopicHistory(history, topic);\n    return res.status(200).json({ ok: true, title: topic.title, pin_title: topic.pin_title, pin: pinData.id });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: String(e) });
  }
}
