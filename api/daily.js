export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  // 외부에서 아무나 호출하지 못하게 막기
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).end();
  }

  try {
    // 1. Claude: 주제 생성
    const today = new Date().toISOString().slice(0, 10);
    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 1000,
        messages: [{
          role: "user",
          content: `너는 Pinterest용 힐링 문구 포스터 기획자야. 오늘 날짜(${today})를 시드로 삼아 매번 다른 새로운 주제를 골라서 아래를 JSON으로만 출력해. 설명이나 코드블록 없이 JSON만.
{
 "title": "짧은 영어 제목 (5단어 이내)",
 "body": "위로하는 쉬운 영어 문장 2~3줄 (욕설, 민감 표현 금지)",
 "image_prompt": "세로 2:3 포스터, 귀여운 손그림 일러스트, 캡모자 쓴 여행자와 코기 강아지 등장, 큰 손글씨 제목과 본문 글자를 정확히 포함, 밝고 따뜻한 색감. title과 body를 철자 그대로 넣고 다른 글자는 넣지 마.",
 "pin_title": "검색 키워드가 들어간 핀 제목 (100자 이내)",
 "pin_description": "검색 키워드와 해시태그가 들어간 핀 설명"
}`,
        }],
      }),
    });
    const claudeData = await claudeRes.json();
    const text = claudeData.content[0].text.replace(/```json|```/g, "").trim();
    const topic = JSON.parse(text);

    // 2. Gemini: 이미지 생성 (모델명은 공식 문서에서 최신 확인)
    const model = process.env.GEMINI_IMAGE_MODEL;
    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: `${topic.image_prompt}\n\n제목: "${topic.title}"\n본문: "${topic.body}"`,
            }],
          }],
        }),
      }
    );
    const geminiData = await geminiRes.json();
    const imagePart = geminiData.candidates[0].content.parts.find((p) => p.inlineData);
    if (!imagePart) throw new Error("이미지가 생성되지 않았어요");

    // 3. Pinterest: 핀 게시
    const pinRes = await fetch("https://api.pinterest.com/v5/pins", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.PINTEREST_ACCESS_TOKEN}`,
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
