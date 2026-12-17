export const config = { maxDuration: 60 };

async function vercelEnv() {
  const r = await fetch(
    `https://api.vercel.com/v10/projects/${process.env.VERCEL_PROJECT_ID}/env?decrypt=true`,
    { headers: { authorization: `Bearer ${process.env.VERCEL_API_TOKEN}` } }
  );
  if (!r.ok) throw new Error(`Vercel 환경변수 조회 실패 (${r.status}): ${await r.text()}`);
  const d = await r.json();
  return (d.envs || []).find((e) => e.key === "SCHEDULE_ENABLED");
}

async function getEnabled() {
  const e = await vercelEnv();
  return e?.value === "true";
}

async function setEnabled(v) {
  const e = await vercelEnv();
  if (!e) throw new Error("SCHEDULE_ENABLED 환경변수가 없어요");
  const r = await fetch(
    `https://api.vercel.com/v9/projects/${process.env.VERCEL_PROJECT_ID}/env/${e.id}`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${process.env.VERCEL_API_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ value: String(v) }),
    }
  );
  if (!r.ok) throw new Error(`예약 설정 변경 실패 (${r.status}): ${await r.text()}`);
}

const PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>핀 스케줄러</title>
<style>body{font-family:system-ui;background:#111;color:#eee;max-width:520px;margin:40px auto;padding:0 16px}
button{width:100%;padding:16px;margin:8px 0;font-size:18px;border:0;border-radius:12px;background:#333;color:#fff;cursor:pointer}
#st{font-size:26px;margin:20px 0}.on{color:#4ade80}.off{color:#f87171}
#msg{color:#ddd;word-break:break-word;white-space:pre-wrap;background:#1c1c1c;padding:14px;border-radius:10px;margin-top:12px;font-size:14px;line-height:1.5}
#progressWrap{display:none;margin:14px 0;padding:14px;background:#1c1c1c;border-radius:10px}
#progressLabel{font-size:14px;margin-bottom:9px;color:#ddd}
#progressTrack{height:10px;background:#383838;border-radius:20px;overflow:hidden}
#progressBar{height:100%;width:35%;background:#60a5fa;border-radius:20px;animation:loading 1.4s ease-in-out infinite}
@keyframes loading{0%{transform:translateX(-110%)}100%{transform:translateX(290%)}}
.error{color:#fca5a5!important}</style></head><body>
<h2>핀 스케줄러</h2>
<div id="st">상태 확인 중...</div>
<button onclick="call('status')">상태 확인</button>
<button onclick="call('on')">자동 예약 켜기</button>
<button onclick="call('off')">자동 예약 끄기</button>
<button onclick="if(confirm('지금 1회 실행하면 이미지 생성 및 Pinterest 게시가 진행됩니다. 실행할까요?'))call('run')">지금 1회 실행</button>
<div id="progressWrap" role="status" aria-live="polite">
<div id="progressLabel">준비 중...</div>
<div id="progressTrack"><div id="progressBar"></div></div>
</div>
<div id="msg">실행 결과와 오류 상세 내용이 여기에 표시됩니다.</div>
<button id="copyBtn" onclick="copyError()">오류 복사하기</button>
<div id="copyStatus" aria-live="polite"></div>
<script>
const $=id=>document.getElementById(id);
async function copyError(){
  const text=$('msg').innerText || '';
  try{
    if(navigator.clipboard && window.isSecureContext){
      await navigator.clipboard.writeText(text);
    }else{
      const area=document.createElement('textarea');
      area.value=text;area.style.position='fixed';area.style.opacity='0';
      document.body.appendChild(area);area.select();
      const ok=document.execCommand('copy');area.remove();
      if(!ok)throw new Error('복사 권한이 없습니다.');
    }
    $('copyStatus').textContent='오류 내용이 복사되었습니다.';
  }catch(e){
    $('copyStatus').textContent='복사 실패: '+String(e);
  }
}
async function call(action){
  $('msg').className='';
  $('msg').textContent='처리 중...';
  if(action==='run'){
    $('progressWrap').style.display='block';
    $('progressLabel').textContent='글감 준비 → 이미지 생성 중 → 이미지 완성 후 Pinterest 게시';
  }
  try{
    const r=await fetch('/api/admin',{method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({action})});
    const raw=await r.text();
    let d;
    try{d=JSON.parse(raw)}catch{d={error:raw||'서버가 빈 응답을 반환했습니다.'}}
    if(typeof d.enabled==='boolean'){
      $('st').textContent=d.enabled?'● 자동 예약 켜짐':'● 자동 예약 꺼짐';
      $('st').className=d.enabled?'on':'off';
    }
    if(action==='run'){
      $('progressWrap').style.display='none';
      if(!r.ok || d.ran===false){
        $('msg').className='error';
        $('msg').textContent='실행 실패 (HTTP '+r.status+')\\n'+JSON.stringify(d.result??d.error??d,null,2);
      }else{
        $('msg').textContent='실행 응답 (HTTP '+r.status+')\\n'+JSON.stringify(d.result??d,null,2);
      }
      return;
    }
    if(!r.ok){
      $('msg').className='error';
      $('msg').textContent='요청 실패 (HTTP '+r.status+')\\n'+JSON.stringify(d,null,2);
      return;
    }
    $('msg').textContent=action==='status'?'상태 확인 완료':'설정 변경 완료';
  }catch(e){
    $('progressWrap').style.display='none';
    $('msg').className='error';
    $('msg').textContent='통신 오류: '+String(e);
  }
}
call('status');
</script></body></html>`;

export default async function handler(req, res) {
  if (req.method === "GET") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.status(200).send(PAGE);
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const { action } = req.body || {};
    if (action === "on" || action === "off") {
      await setEnabled(action === "on");
      return res.status(200).json({ enabled: action === "on" });
    }
    if (action === "run") {
      const r = await fetch(`https://${req.headers.host}/api/daily`, {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, "x-force": "1" },
      });
      const raw = await r.text();
      let result;
      try { result = JSON.parse(raw); } catch { result = raw || "응답 내용이 없습니다."; }
      if (!r.ok) {
        return res.status(200).json({
          ran: false,
          upstreamStatus: r.status,
          error: result?.error || result?.message || String(result),
          result,
        });
      }
      if (result?.error) {
        return res.status(200).json({ ran: false, upstreamStatus: r.status, error: result.error, result });
      }
      return res.status(200).json({ ran: true, upstreamStatus: r.status, result });
    }
    if (action === "status" || !action) {
      return res.status(200).json({ enabled: await getEnabled() });
    }
    return res.status(400).json({ error: "알 수 없는 action" });
  } catch (e) {
    return res.status(500).json({ error: String(e?.stack || e) });
  }
}
