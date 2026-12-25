// 부산광역시 버스정보시스템(BusanBIMS) 무료 중계 서버 — Cloudflare Workers용
// 환경변수(Secret): BUS_API_KEY = 공공데이터포털 일반 인증키(Encoding 또는 Decoding)
// 허용 노선: 189-1, 115-1, 129-1, 189, 187

const ALLOWED_ORIGINS = new Set([
  "https://pbsjjj0318-stack.github.io",
]);

const ALLOWED_ROUTES = new Set(["189-1", "115-1", "129-1", "189", "187"]);
const ROUTE_ID_CACHE = new Map();

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin)
    ? origin
    : "https://pbsjjj0318-stack.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  };
}

function xmlTag(block, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

function xmlItems(xml) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function keyParam(rawKey) {
  const k = (rawKey || "").trim();
  // Encoding 키(% 포함)는 그대로, Decoding 키는 인코딩해서 사용
  return k.includes("%") ? k : encodeURIComponent(k);
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "GET only" }), {
        status: 405,
        headers,
      });
    }

    const url = new URL(request.url);
    const lineno = (url.searchParams.get("lineno") || "").trim();

    if (!ALLOWED_ROUTES.has(lineno)) {
      return new Response(
        JSON.stringify({ error: "허용되지 않은 노선입니다.", lineno }),
        { status: 400, headers }
      );
    }
    if (!env.BUS_API_KEY) {
      return new Response(
        JSON.stringify({ error: "BUS_API_KEY 환경변수가 없습니다." }),
        { status: 500, headers }
      );
    }

    const sk = keyParam(env.BUS_API_KEY);
    const base = "https://apis.data.go.kr/6260000/BusanBIMS";

    try {
      // 1) 노선번호 -> lineid 조회 (캐시)
      let lineid = ROUTE_ID_CACHE.get(lineno);
      if (!lineid) {
        const infoRes = await fetch(
          `${base}/busInfo?serviceKey=${sk}&lineno=${encodeURIComponent(lineno)}`
        );
        if (!infoRes.ok) {
          return new Response(
            JSON.stringify({ error: `busInfo HTTP ${infoRes.status}` }),
            { status: 502, headers }
          );
        }
        const infoXml = await infoRes.text();
        const items = xmlItems(infoXml);
        const match =
          items.find((it) => xmlTag(it, "buslinenum") === lineno) ||
          items.find((it) => xmlTag(it, "lineno") === lineno) ||
          items[0];
        lineid = match ? xmlTag(match, "lineid") || xmlTag(match, "lineId") : "";
        if (!lineid) {
          const code = xmlTag(infoXml, "resultCode");
          const msg = xmlTag(infoXml, "resultMsg");
          return new Response(
            JSON.stringify({
              error: `노선ID를 찾지 못했습니다 (${code || "?"}: ${msg || "응답 없음"})`,
            }),
            { status: 502, headers }
          );
        }
        ROUTE_ID_CACHE.set(lineno, lineid);
      }

      // 2) 노선 정류소 + 실시간 버스 위치 조회
      const posRes = await fetch(
        `${base}/busInfoByRouteId?serviceKey=${sk}&lineid=${encodeURIComponent(lineid)}`
      );
      if (!posRes.ok) {
        return new Response(
          JSON.stringify({ error: `busInfoByRouteId HTTP ${posRes.status}` }),
          { status: 502, headers }
        );
      }
      const posXml = await posRes.text();
      const rows = xmlItems(posXml);

      const items = [];
      for (const it of rows) {
        const carno = xmlTag(it, "carno");
        if (!carno) continue; // 버스가 없는 정류소는 제외
        const lat = parseFloat(xmlTag(it, "lat") || xmlTag(it, "gpsy"));
        const lon = parseFloat(xmlTag(it, "lin") || xmlTag(it, "gpsx"));
        const lowRaw = xmlTag(it, "lowplate");
        const dirRaw = xmlTag(it, "direction");
        items.push({
          lineno,
          lineid,
          carno,
          bstopidx: xmlTag(it, "bstopidx"),
          bstopnm: xmlTag(it, "bstopnm"),
          arsno: xmlTag(it, "arsno"),
          direction: dirRaw === "1" ? "상행" : dirRaw === "2" ? "하행" : dirRaw,
          lowplate: lowRaw === "1" ? "저상" : lowRaw === "0" ? "일반" : "",
          gpsy: Number.isFinite(lat) ? lat : null,
          gpsx: Number.isFinite(lon) ? lon : null,
          gpsym: xmlTag(it, "gpsym"),
        });
      }

      return new Response(
        JSON.stringify({ lineno, lineid, count: items.length, items }),
        { status: 200, headers }
      );
    } catch (e) {
      return new Response(
        JSON.stringify({ error: String(e && e.message ? e.message : e) }),
        { status: 502, headers }
      );
    }
  },
};
