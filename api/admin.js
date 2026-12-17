export const config = { maxDuration: 60 };

async function vercelEnv() {
  const r = await fetch(
    `https://api.vercel.com/v10/projects/${process.env.VERCEL_PROJECT_ID}/env?decrypt=true`,
    { headers: { authorization: `Bearer ${process.env.VERCEL_API_TOKEN}` } }
  );
  if (!r.ok) throw new Error(await r.text());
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
  if (!r.ok) throw new Error(await r.text());
}

const PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>핀 스케줄러</title>
<style>body{font-family:system-ui;background:#111;color:#eee;max-width:420px;margin:40px auto;padding:0 16px}
button{width:100%;padding:16px;margin:8px 0;font-size:18px;border:0;border-radius:12px;background:#333;color:#fff}
input{width:100%;padding:14px;font-size:16px;border-radius:10px;border:1px solid #444;background:#1c1c1c;color:#fff;box-sizing:border-box}
#st{font-size:28px;margin:20px 0}.on{color:#4ade80}.off{color:#f87171}#msg{color:#aaa;word-break:break-all}</style></head><body>
<h2>핀 스케줄러</h2>
<input id="pw" type="password" placeholder="관리자 비밀번호">
<div id="st">상태 미확인</div>
<button onclick="call('status')">상태 확인</button>
<button onclick="call('on')">켜기</button>
<button onclick="call('off')">끄기</button>
<button onclick="if(confirm('지금 1회 실행하면 이미지 요금이 나가요. 실행할까요?'))call('run')">지금 1회 실행</button>
<div id="msg"></div>
<script>
const $=id=>document.getElementById(id);
$('pw').value=localStorage.getItem('pw')||'';
async function call(action){
  localStorage.setItem('pw',$('pw').value);
  $('msg').textContent='처리 중...';
  try{
    const r=await fetch('/api/admin',{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+$('pw').value},
      body:JSON.stringify({action})});
    const d=await r.json();
    if(!r.ok){$('msg').textContent=d.error||'오류';return;}
    if(typeof d.enabled==='boolean'){
      $('st').textContent=d.enabled?'● 켜짐':'● 꺼짐';
      $('st').className=d.enabled?'on':'off';
    }
    $('msg').textContent=d.ran?('실행 결과: '+JSON.stringify(d.result)):'완료';
  }catch(e){$('msg').textContent=String(e);}
}
if($('pw').value)call('status');
</script></body></html>`;

export default async function handler(req, res) {
  if (req.method === "GET") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    return res.status(200).send(PAGE);
  }
  if (!process.env.ADMIN_PASSWORD) return res.status(500).json({ error: "ADMIN_PASSWORD 없음" });
  if (req.headers.authorization !== `Bearer ${process.env.ADMIN_PASSWORD}`) {
    return res.status(401).json({ error: "비밀번호가 틀려요" });
  }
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
      return res.status(200).json({ ran: true, result: await r.json().catch(() => null) });
    }
    return res.status(200).json({ enabled: await getEnabled() });
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
}
