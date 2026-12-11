// Worker 入口：/api/polish 转发豆包（密钥在 Cloudflare 环境变量里），其余请求交给静态网页。
// 环境变量：ARK_API_KEY（火山方舟 Key）、ARK_MODEL（接入点 ID 或模型 ID）、
// 可选 DAILY_LIMIT（每日上限，默认 200）、ACCESS_CODE（访问口令）。

const DEFAULT_RULES = `你是学生干部工作总结润色助手。把用户素材润色成可直接上交的正式工作总结，只改表达不改事实。
铁律：不瞎编素材里没有的数字/时间/人数/结果；不补素材没说的原因；不加“反响热烈、圆满完成”等评价；素材里的数字原样保留；涉及具体同学的负面描述脱敏不点名；已完成与下周计划严格区分。
润色：口语转正式（弄完了→已完成、搞→推进/完成/落实），每项用正式动词起句（组织开展/完成/积极配合/及时跟进），流水账按常规/重点/临时分类归并，按模板结构输出，没素材的章节整节省略，300-600字，素材少就写短不凑字。
只输出成品正文，不解释、不寒暄。`;

let counter = { day: "", count: 0 };

async function handlePolish(request, env) {
  const json = (obj, status = 200) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });

  if (!env.ARK_API_KEY || !env.ARK_MODEL) {
    return json({ error: "服务器还没配置豆包密钥" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "请求格式不对" }, 400);
  }

  if (env.ACCESS_CODE && body.code !== env.ACCESS_CODE) {
    return json({ error: "访问口令不对" }, 403);
  }

  const material = String(body.material || "").trim();
  if (!material) return json({ error: "没有素材" }, 400);
  if (material.length > 8000) return json({ error: "素材太长" }, 400);

  const today = new Date().toISOString().slice(0, 10);
  if (counter.day !== today) counter = { day: today, count: 0 };
  const limit = parseInt(env.DAILY_LIMIT || "200", 10);
  if (counter.count >= limit) {
    return json({ error: "今天的 AI 次数用完了，明天再来" }, 429);
  }

  const role = String(body.role || "");
  const template = String(body.template || "");
  const rules = String(body.rules || "").trim() || DEFAULT_RULES;
  const userPrompt = [
    role ? `职务：${role}` : "",
    template ? `模板：${template}` : "",
    "素材如下：",
    material,
  ]
    .filter(Boolean)
    .join("\n");

  let resp;
  try {
    resp = await fetch("https://ark.cn-beijing.volces.com/api/v3/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.ARK_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.ARK_MODEL,
        messages: [
          { role: "system", content: rules },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.4,
      }),
    });
  } catch {
    return json({ error: "连不上豆包接口" }, 502);
  }

  if (!resp.ok) {
    const hint =
      resp.status === 401 || resp.status === 403
        ? "豆包密钥不对，请站长检查"
        : resp.status === 404
          ? "接入点不存在，请站长检查"
          : resp.status === 429
            ? "豆包额度不足或太频繁"
            : "豆包接口出错";
    return json({ error: hint }, 502);
  }

  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) return json({ error: "豆包没有返回内容" }, 502);

  counter.count += 1;
  return json({ text });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/polish" && request.method === "POST") {
      return handlePolish(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
