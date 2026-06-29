import { getStore } from "@netlify/blobs";

/*
 寶寶手帳家庭同步後端。
 以「家庭碼」為 key，讀寫一份共用資料。
 端點： /.netlify/functions/sync?code=<家庭碼>
   GET  -> { data: <共用資料或 null> }
   POST -> 寫入（body 為整份資料）-> { ok: true }
*/

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: cors });
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response("", { headers: cors });

  const url = new URL(req.url);
  const code = (url.searchParams.get("code") || "").trim();
  if (code.length < 4) return json({ error: "code too short" }, 400);

  const store = getStore("families");
  const key = "fam_" + encodeURIComponent(code);

  try {
    // —— 照片：以 logId 為 key 單獨存放，不塞進主資料 ——
    const photoId = url.searchParams.get("photo");
    if (photoId) {
      const ps = getStore("photos");
      const pkey = "pic_" + encodeURIComponent(code) + "_" + encodeURIComponent(photoId);
      if (req.method === "GET") {
        const p = await ps.get(pkey, { consistency: "strong" });
        return json({ photo: p || null });
      }
      if (req.method === "POST") {
        const b = await req.json();
        await ps.set(pkey, (b && b.photo) || "");
        return json({ ok: true });
      }
      return json({ error: "method not allowed" }, 405);
    }

    if (req.method === "GET") {
      const data = await store.get(key, { type: "json", consistency: "strong" });
      return json({ data: data || null });
    }
    if (req.method === "POST") {
      const body = await req.json();
      if (!body || typeof body !== "object") return json({ error: "bad body" }, 400);
      await store.setJSON(key, body);
      return json({ ok: true });
    }
    return json({ error: "method not allowed" }, 405);
  } catch (e) {
    return json({ error: String(e && e.message || e) }, 500);
  }
};
