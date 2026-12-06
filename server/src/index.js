/* GameWithWords — сервер озвучки (Cloudflare Worker).
   GET /tts?lang=en&text=hello → MP3.
   - Ключ Google Cloud Text-to-Speech хранится только здесь (секрет GOOGLE_TTS_KEY).
   - Общий кэш: каждое слово озвучивается один раз для всех и хранится в KV (AUDIO); повторы бесплатны и не ограничиваются.
   - Новые слова (стоят денег) ограничиваются: «ведро с жетонами» на устройство и на IP, нарастающий штраф
     при превышении (1 мин → 2 → 4 … до 24 ч), дневной потолок на устройство и общий дневной бюджет.
   - Превышение → 429; приложение тогда тихо говорит голосом устройства.
   - Доступ только вошедшим (токен Supabase в заголовке Authorization) с галочкой permissions.can_tts —
     её ставит владелец в Supabase. Нет входа → 401, нет галочки → 403. */

const LANGS = { ru: "ru-RU", en: "en-US", no: "nb-NO", ja: "ja-JP", uk: "uk-UA", fi: "fi-FI" };
const MAX_TEXT = 80;

// лимиты на НОВЫЕ слова (то, что уже в кэше, не считается)
const LIMITS = {
  device: { cap: 40, refillMs: 10_000, daily: 300 },   // 40 сразу (целая станция), потом +1 каждые 10 с, до 300 в сутки
  ip:     { cap: 120, refillMs: 4_000, daily: 1000 },  // мягче: за одним IP бывает целый класс или офис
  global: { daily: 5000 }                              // всего новых слов в сутки на всех — защита кошелька
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return new Response("forbidden", { status: 403 });
    if (url.pathname === "/health") return json({ ok: true }, 200, cors);
    if ((url.pathname !== "/tts" && url.pathname !== "/voices") || req.method !== "GET") return json({ error: "not_found" }, 404, cors);

    const lang = url.searchParams.get("lang") || "";
    // список голосов Google для языка (для выбора в настройках)
    if (url.pathname === "/voices") {
      if (!LANGS[lang]) return json({ error: "bad_lang" }, 400, cors);
      const who = await permission(env, req, "can_tts");
      if (who === "no_login") return json({ error: "login_required" }, 401, cors);
      if (who !== "ok") return json({ error: "no_permission" }, 403, cors);
      if (!env.GOOGLE_TTS_KEY) return json({ error: "no_key" }, 503, cors);
      try {
        const list = await voiceList(env, lang), def = await pickVoice(env, lang);
        return json({ default: def.name, voices: list }, 200, cors);
      } catch (e) { return json({ error: "voice_failed", detail: String(e.message || e) }, 502, cors); }
    }
    const text = (url.searchParams.get("text") || "").replace(/\s+/g, " ").trim();
    if (!LANGS[lang]) return json({ error: "bad_lang" }, 400, cors);
    if (!text || text.length > MAX_TEXT) return json({ error: "bad_text" }, 400, cors);

    const who = await permission(env, req, "can_tts");
    if (who === "no_login") return json({ error: "login_required" }, 401, cors);
    if (who !== "ok") return json({ error: "no_permission" }, 403, cors);
    if (!env.GOOGLE_TTS_KEY) return json({ error: "no_key" }, 503, cors);
    let voice;
    const wanted = (url.searchParams.get("voice") || "").slice(0, 80);
    try {
      if (wanted) { // голос, выбранный в настройках: только из списка Google для этого языка
        const v = (await voiceList(env, lang)).find(x => x.name === wanted);
        if (!v) return json({ error: "bad_voice" }, 400, cors);
        voice = { name: v.name, languageCode: v.languageCode, chirp: /Chirp/.test(v.name) };
      } else voice = await pickVoice(env, lang);
    } catch (e) { return json({ error: "voice_failed", detail: String(e.message || e) }, 502, cors); }
    const key = `a1/${voice.name}/${await sha256(text)}`;

    // 1) общий кэш: готовый звук — сразу и без лимитов
    const hit = await env.AUDIO.get(key, "arrayBuffer");
    if (hit) return audio(hit, cors, "hit");

    // 2) новое слово: проверяем лимиты (устройство, IP, общий бюджет)
    const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";
    const device = (req.headers.get("X-Device") || "").replace(/[^a-z0-9-]/gi, "").slice(0, 64);
    const checks = [check(env, "ip:" + ip, LIMITS.ip)];
    if (device.length >= 8) checks.push(check(env, "dev:" + device, LIMITS.device));
    const results = await Promise.all(checks);
    const denied = results.find(r => !r.ok);
    if (denied) return json({ error: "rate_limited", retryAfter: denied.retryAfter }, 429, { ...cors, "Retry-After": String(denied.retryAfter) });
    const g = await check(env, "global", LIMITS.global);
    if (!g.ok) return json({ error: "daily_budget", retryAfter: g.retryAfter }, 429, { ...cors, "Retry-After": String(g.retryAfter) });

    // 3) озвучка у Google и сохранение в общий кэш
    const body = {
      input: { text },
      voice: { languageCode: voice.languageCode, name: voice.name },
      audioConfig: Object.assign({ audioEncoding: "MP3" }, voice.chirp ? {} : { speakingRate: 0.9 }) // Chirp 3 HD не поддерживает скорость
    };
    const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(env.GOOGLE_TTS_KEY)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    if (!r.ok) return json({ error: "tts_failed", status: r.status }, 502, cors);
    const { audioContent } = await r.json();
    const bytes = Uint8Array.from(atob(audioContent), c => c.charCodeAt(0));
    ctx.waitUntil(env.AUDIO.put(key, bytes, { metadata: { lang, text } }));
    return audio(bytes, cors, "miss");
  }
};

/* право пользователя: Supabase сам проверяет токен (поддельный → 401) и по правилам доступа отдаёт только его строку прав.
   Ответ запоминается на 5 минут, чтобы не спрашивать базу на каждое слово. */
const permCache = new Map();
async function permission(env, req, perm) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token.length < 20) return "no_login";
  const key = perm + ":" + token, c = permCache.get(key);
  if (c && c.exp > Date.now()) return c.res;
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/permissions?select=${perm}`, { headers: { apikey: env.SUPABASE_KEY, Authorization: "Bearer " + token } });
  let res = "no_login";
  if (r.ok) { const rows = await r.json(); res = rows[0] && rows[0][perm] ? "ok" : "no_permission"; }
  if (permCache.size > 5000) permCache.clear();
  permCache.set(key, { res, exp: Date.now() + 300_000 });
  return res;
}

/* голос Google для языка: выбирается один раз (Neural2 → WaveNet → Chirp 3 HD → Standard) и хранится в KV */
async function pickVoice(env, lang) {
  const cached = await env.AUDIO.get("voice/" + lang, "json");
  if (cached) return cached;
  const lc = LANGS[lang];
  const r = await fetch(`https://texttospeech.googleapis.com/v1/voices?languageCode=${encodeURIComponent(lc)}&key=${encodeURIComponent(env.GOOGLE_TTS_KEY)}`);
  if (!r.ok) throw new Error("voices " + r.status);
  const { voices = [] } = await r.json();
  const rank = n => /Neural2/.test(n) ? 0 : /Wavenet/.test(n) ? 1 : /Chirp3-HD/.test(n) ? 2 : /Standard/.test(n) ? 3 : 9;
  const list = voices.filter(v => (v.languageCodes || []).some(c => c.toLowerCase() === lc.toLowerCase()))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  if (!list.length) throw new Error("no voice for " + lc);
  const v = { name: list[0].name, languageCode: list[0].languageCodes[0], chirp: /Chirp/.test(list[0].name) };
  await env.AUDIO.put("voice/" + lang, JSON.stringify(v));
  return v;
}

/* все подходящие голоса Google для языка (Neural2, WaveNet, Chirp HD, Standard), хранятся в KV сутки.
   Studio и прочие дорогие голоса не предлагаются. */
const VOICE_RANK = n => /Neural2/.test(n) ? 0 : /Wavenet/.test(n) ? 1 : /Chirp3-HD/.test(n) ? 2 : /Chirp-HD/.test(n) ? 3 : /Standard/.test(n) ? 4 : 9;
async function voiceList(env, lang) {
  const cached = await env.AUDIO.get("voices2/" + lang, "json");
  if (cached) return cached;
  const lc = LANGS[lang];
  const r = await fetch(`https://texttospeech.googleapis.com/v1/voices?languageCode=${encodeURIComponent(lc)}&key=${encodeURIComponent(env.GOOGLE_TTS_KEY)}`);
  if (!r.ok) throw new Error("voices " + r.status);
  const { voices = [] } = await r.json();
  const list = voices.filter(v => (v.languageCodes || []).some(c => c.toLowerCase() === lc.toLowerCase()) && VOICE_RANK(v.name) < 9)
    .sort((a, b) => VOICE_RANK(a.name) - VOICE_RANK(b.name) || a.name.localeCompare(b.name))
    .map(v => ({ name: v.name, languageCode: v.languageCodes[0], gender: v.ssmlGender || "" }));
  await env.AUDIO.put("voices2/" + lang, JSON.stringify(list), { expirationTtl: 86400 });
  return list;
}

/* проверка лимита в Durable Object (одна сущность на ключ: устройство, IP или «global») */
async function check(env, name, limit) {
  const stub = env.LIMITER.get(env.LIMITER.idFromName(name));
  const r = await stub.fetch("https://limiter/take", { method: "POST", body: JSON.stringify(limit) });
  return r.json();
}

/* ограничитель: жетоны + нарастающий штраф + дневной счётчик */
export class Limiter {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const limit = await req.json();
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
    const s = (await this.state.storage.get("s")) || { tokens: limit.cap || 0, last: now, strikes: 0, lastStrike: 0, blockedUntil: 0, day, count: 0 };
    if (s.day !== day) { s.day = day; s.count = 0; }
    if (s.strikes && now - s.lastStrike > 3_600_000) s.strikes = 0; // час без нарушений — штраф сбрасывается

    const deny = async (retryMs) => { await this.state.storage.put("s", s); return Response.json({ ok: false, retryAfter: Math.ceil(retryMs / 1000) }); };
    if (s.blockedUntil > now) return deny(s.blockedUntil - now);

    if (limit.daily && s.count >= limit.daily) {
      const tomorrow = Date.parse(day + "T00:00:00Z") + 86_400_000;
      return deny(tomorrow - now);
    }
    if (limit.cap) {
      s.tokens = Math.min(limit.cap, s.tokens + (now - s.last) / limit.refillMs);
      s.last = now;
      if (s.tokens < 1) { // жетоны кончились — нарастающий штраф: 1, 2, 4, 8 … минут, максимум сутки
        s.strikes += 1; s.lastStrike = now;
        s.blockedUntil = now + Math.min(86_400_000, 60_000 * 2 ** (s.strikes - 1));
        return deny(s.blockedUntil - now);
      }
      s.tokens -= 1;
    }
    s.count += 1;
    await this.state.storage.put("s", s);
    return Response.json({ ok: true });
  }
}

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return null;
  return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "X-Device, Authorization", "Access-Control-Max-Age": "86400", "Vary": "Origin" };
}
const json = (obj, status, headers) => {
  if (status >= 400) console.log("tts error", status, JSON.stringify(obj)); // причина ошибки видна в логах (wrangler tail)
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json" } });
};
const audio = (bytes, cors, cache) => new Response(bytes, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Cache": cache } });
async function sha256(t) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}
