// Production deployment aligned with frontend baseline 81c69cff4fc736508e931416755258756eeb1aeb.
const normalizeMediaOrigin = value => {
  if (typeof value === "string") return value.replaceAll("https://share.hellogomogie.com/v1/", "https://gomogie-api.terajuciptabina.workers.dev/v1/");
  if (Array.isArray(value)) return value.map(normalizeMediaOrigin);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeMediaOrigin(item)]));
  return value;
};
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(normalizeMediaOrigin(data)), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});

const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
export const normalizeGroupTitle = value => typeof value === "string" && value.trim().length > 0 && value.trim().length <= 60 ? value.trim() : null;
const b64url = (bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
};
const fromB64url = (value) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PRIMARY_FRONTEND_ORIGIN = "https://hellogomogie.com";
const OAUTH_CALLBACK_ORIGIN = "https://share.hellogomogie.com";
const LEGACY_FRONTEND_ORIGINS = new Set(["https://terajuciptabina-eng.github.io", "http://hellogomogie.com"]);
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const configured = (env.ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
  const allowed = new Set([PRIMARY_FRONTEND_ORIGIN, ...configured.filter(value => !LEGACY_FRONTEND_ORIGINS.has(value))]);
  if (!origin || !allowed.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}

async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return "pbkdf2-sha256$100000$" + b64url(salt) + "$" + b64url(new Uint8Array(bits));
}

async function passwordVerify(password, stored) {
  try {
    const [scheme, rounds, saltText, hashText] = stored.split("$");
    if (scheme !== "pbkdf2-sha256" || Number(rounds) !== 100000) return false;
    const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromB64url(saltText), iterations: Number(rounds) }, key, 256);
    const actual = new Uint8Array(bits);
    const expected = fromB64url(hashText);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}

async function signToken(user, env, lifetimeSeconds = 2592000) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) throw new Error("JWT_SECRET must be configured with at least 32 characters");
  const header = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const subject = typeof user?.id === "string" ? user.id : user?.sub;
  if (typeof subject !== "string" || !subject) throw new Error("JWT subject is required");
  const payload = b64url(encoder.encode(JSON.stringify({ sub: subject, username: user.username || "", ver: Number(user.session_version ?? user.ver ?? 0), iat: now, exp: now + lifetimeSeconds })));
  const input = header + "." + payload;
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return input + "." + b64url(new Uint8Array(signature));
}

async function authenticate(request, env, diagnostic = null) {
  const reject = (reason) => { if (diagnostic) diagnostic.reason = reason; return null; };
  const value = request.headers.get("Authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  if (!match) return reject("missing_bearer");
  // Missing signing configuration is an infrastructure fault, never evidence
  // that a member's saved token is invalid.
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) return reject("jwt_secret_unavailable");

  let payload;
  try {
    const parts = match[1].split(".");
    if (parts.length !== 3 || parts.some(part => !part)) return reject("malformed_token");
    const [head, body, signature] = parts;
    const header = JSON.parse(decoder.decode(fromB64url(head)));
    if (header.alg !== "HS256" || header.typ !== "JWT") return reject("unsupported_token_header");
    const key = await crypto.subtle.importKey("raw", encoder.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, fromB64url(signature), encoder.encode(head + "." + body));
    if (!valid) return reject("signature_invalid");
    payload = JSON.parse(decoder.decode(fromB64url(body)));
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.sub !== "string" || !payload.sub || !Number.isInteger(payload.exp) ||
        !Number.isInteger(payload.iat) || payload.iat > now + 60 ||
        payload.exp - payload.iat > 2592000) return reject("invalid_claims");
    if (payload.exp <= now) return reject("token_expired");
  } catch {
    return reject("token_parse_or_verification_error");
  }

  // Keep D1 failures separate from invalid JWTs. A transient database outage
  // must not make the frontend erase a valid member session.
  let account;
  try {
    account = await env.DB.prepare("SELECT status,session_version FROM users WHERE id = ?").bind(payload.sub).first();
  } catch {
    return reject("auth_service_unavailable");
  }
  if (!account) return reject("account_not_found");
  if (account.status !== "active") return reject("account_inactive");
  if (Number(payload.ver || 0) !== Number(account.session_version || 0)) return reject("session_revoked");
  return payload;
}
async function readJson(request, maxBytes = 65536) {
  try {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > maxBytes) return null;
    const raw = await request.text();
    if (encoder.encode(raw).byteLength > maxBytes) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

function uuid() { return crypto.randomUUID(); }

const IMAGE_LIMIT = 8 * 1024 * 1024;
function detectImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP") return "image/webp";
  if (bytes.length >= 6 && ["GIF87a","GIF89a"].includes(String.fromCharCode(...bytes.slice(0,6)))) return "image/gif";
  return null;
}
function mediaUrl(id) { return "https://gomogie-api.terajuciptabina.workers.dev/v1/media/" + encodeURIComponent(id); }
function storyMediaUrl(id) { return "https://gomogie-api.terajuciptabina.workers.dev/v1/stories/media/" + encodeURIComponent(id); }
function storyVideoUrl(id) { return "https://gomogie-api.terajuciptabina.workers.dev/v1/stories/video/" + encodeURIComponent(id); }

/**
 * Recover likely legacy multi-photo Moments without changing stored records.
 * Older rows have story_group_id === id because their original publish-session
 * boundary was never stored. Only adjacent legacy image uploads by the same
 * member and audience are grouped, using the linked media upload timestamps.
 * Explicit modern groups are never altered.
 */
export function assignLegacyMomentGroups(rows, { maxGapMs = 120000, maxSpanMs = 600000 } = {}) {
  const output = rows.map(row => ({
    ...row,
    resolvedStoryGroupId: row.story_group_id || row.id
  }));
  const buckets = new Map();
  output.forEach((row, index) => {
    const isLegacy = !row.story_group_id || row.story_group_id === row.id;
    if (!isLegacy || (row.media_type || "image") !== "image") return;
    const key = [row.user_id, row.visibility || "public"].join("|");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ row, index, timestamp: Date.parse(row.media_created_at || row.created_at) });
  });
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => a.timestamp - b.timestamp);
    let cluster = [];
    const flush = () => {
      if (cluster.length > 1) {
        const groupId = "legacy-" + cluster[0].row.id;
        for (const entry of cluster) output[entry.index].resolvedStoryGroupId = groupId;
      }
      cluster = [];
    };
    for (const entry of bucket) {
      if (!Number.isFinite(entry.timestamp)) { flush(); continue; }
      const first = cluster[0];
      const previous = cluster[cluster.length - 1];
      if (first && (entry.timestamp - previous.timestamp > maxGapMs || entry.timestamp - first.timestamp > maxSpanMs)) flush();
      cluster.push(entry);
    }
    flush();
  }
  return output;
}
function videoUrl(id) { return "https://gomogie-api.terajuciptabina.workers.dev/v1/videos/" + encodeURIComponent(id); }
function isMp4(bytes) { return bytes.length >= 12 && String.fromCharCode(...bytes.slice(4,8)) === "ftyp"; }
const VIDEO_LIMIT = 50 * 1024 * 1024;



let newsSyncPromise = null;

const NEWS_FEEDS=[
{id:"bernama-en",name:"BERNAMA",url:"https://www.bernama.com/en/rssfeed.php/",language:"en",contentType:"article"},
{id:"thesun-my",name:"The Sun Malaysia",url:"https://thesun.my/feed/",language:"en",contentType:"article"},
{id:"astroawani-ms",name:"Astro AWANI",url:"https://www.astroawani.com/rss/latest/public",language:"ms",contentType:"article"},
{id:"sinarharian-latest",name:"Sinar Harian",url:"https://premium.sinarharian.com.my/rssFeed/14",language:"ms",contentType:"article"},
{id:"sinarharian-video",name:"Sinar Harian",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UCY4WxCgJjIJghSQifLSs3yg",language:"ms",contentType:"video"},
{id:"mlstudios-articles",name:"ML Studios",url:"https://mlstudios.my/feed/",language:"ms",contentType:"article"},
{id:"mlstudios-video",name:"ML Studios",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UCSkOqbajcG6-jguycOHzhDg",language:"ms",contentType:"video"},
{id:"aphd-video",name:"APHD Channel",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UChpjlRq-Ikx8JRUiRauIAJg",language:"ms",contentType:"documentary"},
{id:"siakapkeli-articles",name:"Siakap Keli",url:"https://siakapkeli.my/feed",language:"ms",contentType:"article"},
{id:"siakapkeli-video",name:"Siakap Keli",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UCo5TWROsmkTHVhzmFUW94oA",language:"ms",contentType:"video"},
{id:"astroawani-video",name:"Astro AWANI",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UC5dYmq91e5_g54krpO06NJw",language:"ms",contentType:"video"},
{id:"buletintv3-video",name:"Buletin TV3",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UC2p8wkJVSjsMsRv0MjTikgA",language:"ms",contentType:"video"},
{id:"kinitv-video",name:"KiniTV",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UC9ULnkwvyofZ_sWrzRpyvrg",language:"ms",contentType:"video"},
{id:"thestar-video",name:"The Star",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UCpWvshQVx1d7BqCsPnVuNIw",language:"en",contentType:"video"},
{id:"fmt-video",name:"Free Malaysia Today",url:"https://www.youtube.com/feeds/videos.xml?channel_id=UC2CzLwbhTiI8pTKNVyrOnJQ",language:"en",contentType:"video"},
{id:"google-my-ms",name:"Google News Malaysia",url:"https://news.google.com/rss?hl=ms&gl=MY&ceid=MY:ms",language:"ms",contentType:"article"},
{id:"google-my-en",name:"Google News Malaysia",url:"https://news.google.com/rss?hl=en-MY&gl=MY&ceid=MY:en",language:"en",contentType:"article"},
{id:"google-global",name:"Google News Global",url:"https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en",language:"en",contentType:"article"},
{id:"google-viral-ms",name:"Google News Trending",url:"https://news.google.com/rss/search?q=(viral+OR+trending+OR+popular+OR+populariti)+when:1d&hl=ms&gl=MY&ceid=MY:ms",language:"ms",contentType:"article"},
{id:"google-entertainment",name:"Google News Entertainment",url:"https://news.google.com/rss/search?q=(entertainment+OR+celebrity+OR+film+OR+music)+when:1d&hl=en-US&gl=US&ceid=US:en",language:"en",contentType:"article"},
{id:"mediahiburan-entertainment",name:"Media Hiburan",url:"https://www.mediahiburan.my/feed",language:"ms",contentType:"article",category:"entertainment"},
{id:"soompi-entertainment",name:"Soompi",url:"https://www.soompi.com/feed/",language:"en",contentType:"article",category:"entertainment"},
{id:"koreaboo-entertainment",name:"Koreaboo",url:"https://www.koreaboo.com/feed/",language:"en",contentType:"article",category:"entertainment"},
{id:"variety-entertainment",name:"Variety",url:"https://variety.com/feed/",language:"en",contentType:"article",category:"entertainment"},
{id:"google-tech",name:"Google News Technology",url:"https://news.google.com/rss/search?q=(technology+OR+AI+OR+gaming)+when:1d&hl=en-US&gl=US&ceid=US:en",language:"en",contentType:"article"},
{id:"google-sports",name:"Google News Sports",url:"https://news.google.com/rss/search?q=(sports+OR+football+OR+badminton)+when:1d&hl=en-US&gl=US&ceid=US:en",language:"en",contentType:"article"},
{id:"reddit-popular",name:"Reddit Popular",url:"https://www.reddit.com/r/popular/.rss",language:"en",contentType:"article"},
{id:"reddit-videos",name:"Reddit Videos",url:"https://www.reddit.com/r/videos/.rss",language:"en",contentType:"video"},
{id:"reddit-malaysia",name:"Reddit Malaysia",url:"https://www.reddit.com/r/malaysia/.rss",language:"en",contentType:"article"},
{id:"hackernews-top",name:"Hacker News",url:"https://news.ycombinator.com/rss",language:"en",contentType:"article"},
{id:"bbc-world",name:"BBC News World",url:"https://feeds.bbci.co.uk/news/world/rss.xml",language:"en",contentType:"article"},
{id:"bbc-top",name:"BBC News",url:"https://feeds.bbci.co.uk/news/rss.xml",language:"en",contentType:"article"},
{id:"bbc-tech",name:"BBC Technology",url:"https://feeds.bbci.co.uk/news/technology/rss.xml",language:"en",contentType:"article"},
{id:"bbc-sport",name:"BBC Sport",url:"https://feeds.bbci.co.uk/sport/rss.xml",language:"en",contentType:"article"},
{id:"guardian-world",name:"The Guardian World",url:"https://www.theguardian.com/world/rss",language:"en",contentType:"article"},
{id:"aljazeera-en",name:"Al Jazeera English",url:"https://www.aljazeera.com/xml/rss/all.xml",language:"en",contentType:"article"},
{id:"npr-news",name:"NPR News",url:"https://feeds.npr.org/1001/rss.xml",language:"en",contentType:"article"},
{id:"theverge-tech",name:"The Verge",url:"https://www.theverge.com/rss/index.xml",language:"en",contentType:"article"},
{id:"techcrunch",name:"TechCrunch",url:"https://techcrunch.com/feed/",language:"en",contentType:"article"},
{id:"wired-tech",name:"WIRED",url:"https://www.wired.com/feed/rss",language:"en",contentType:"article"},
{id:"sciencedaily",name:"ScienceDaily",url:"https://www.sciencedaily.com/rss/all.xml",language:"en",contentType:"article"},
{id:"ign-gaming",name:"IGN",url:"https://www.ign.com/rss/articles/feed",language:"en",contentType:"article"}
];
function decodeNewsXml(v){let s=String(v||"").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1");const entities=()=>s.replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));s=entities();s=s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<br\s*\/?\s*>|<\/(p|div|li|h[1-6])\s*>/gi," ").replace(/<[^>]*>/g," ");s=entities().replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();return s.replace(/Â/g,"").replace(/â€™/g,"'").replace(/â€œ|â€/g,'"').replace(/â€“|â€”/g,"-")}
function newsTag(block,name){const m=block.match(new RegExp("<"+name+"(?:\\s[^>]*)?>([\\s\\S]*?)</"+name+">","i"));return m?decodeNewsXml(m[1]):""}
function newsImageFromRss(block,articleUrl){
 const tags=[...block.matchAll(/<(media:thumbnail|media:content|enclosure|img)\b[^>]*>/gi)];
 for(const match of tags){
  const tag=match[0],raw=tag.match(/(?:url|src|data-src|data-original)\s*=\s*["']([^"']+)["']/i)?.[1]||"";
  if(!raw)continue;
  if(match[1].toLowerCase()==="enclosure"&&!/type\s*=\s*["']image\//i.test(tag))continue;
  if(match[1].toLowerCase()==="media:content"&&!/(?:type\s*=\s*["']image\/|medium\s*=\s*["']image)/i.test(tag))continue;
  try{const u=new URL(raw.replace(/&amp;/gi,"&"),articleUrl);if(["http:","https:"].includes(u.protocol)&&!/(logo|avatar|icon|sprite)/i.test(u.pathname))return u.href}catch{}
 }
 return "";
}
function newsCategory(title,summary){const v=(title+" "+summary).toLowerCase();if(/sport|football|soccer|badminton|tennis|sukan|bola sepak|olahraga/.test(v))return"sports";if(/business|econom|market|trade|finance|ringgit|bank|perniagaan|ekonomi|pasaran|kewangan|perdagangan/.test(v))return"business";if(/technology|digital|artificial intelligence|cyber|software|semiconductor|teknologi|kecerdasan buatan|siber/.test(v))return"technology";if(/politic|parliament|minister|election|government|cabinet|politik|menteri|parlimen|pilihan raya|kerajaan/.test(v))return"politics";if(/entertainment|celebrity|film|movie|cinema|music|singer|actor|actress|drama|television|tv show|concert|album|hiburan|selebriti|filem|wayang|muzik|penyanyi|pelakon|konsert|album|persembahan/.test(v))return"entertainment";if(/food|travel|culture|lifestyle|makanan|budaya|pelancongan|gaya hidup/.test(v))return"lifestyle";if(/world|global|international|asean|united states|china|europe|dunia|antarabangsa/.test(v))return"world";return"national"}
function newsRegion(title,summary){const v=(title+" "+summary).toLowerCase();const map=[["MY-PRK",/perak|ipoh|taiping|manjung|lumut|kuala kangsar|teluk intan|gerik/],["MY-KUL",/kuala lumpur|putrajaya/],["MY-SEL",/selangor|shah alam|petaling jaya|klang|subang jaya/],["MY-JHR",/johor|johor bahru|batu pahat|muar/],["MY-PNG",/penang|pulau pinang|george town/],["MY-KDH",/kedah|alor setar|sungai petani|langkawi/],["MY-NSN",/negeri sembilan|seremban/],["MY-MLK",/melaka|malacca/],["MY-PAH",/pahang|kuantan/],["MY-TRG",/terengganu|kuala terengganu/],["MY-KTN",/kelantan|kota bharu/],["MY-PLS",/perlis|kangar/],["MY-SBH",/sabah|kota kinabalu|tawau|sandakan/],["MY-SWK",/sarawak|kuching|miri|sibu/]];return map.find(x=>x[1].test(v))?.[0]||"MY"}
async function fetchNewsOgImage(articleUrl){
  try{
    const target=new URL(articleUrl);
    if(!["http:","https:"].includes(target.protocol))return "";
    const response=await fetch(target.href,{headers:{accept:"text/html,application/xhtml+xml;q=0.9","user-agent":"Mozilla/5.0 (compatible; GomoGieNews/1.1)"},signal:AbortSignal.timeout(7000)});
    if(!response.ok||!/html|xhtml/i.test(response.headers.get("content-type")||""))return "";
    const reader=response.body?.getReader();if(!reader)return "";
    const chunks=[];let total=0;
    while(total<250000){const part=await reader.read();if(part.done)break;const chunk=part.value.slice(0,250000-total);chunks.push(chunk);total+=chunk.length;if(chunk.length<part.value.length)break}
    try{await reader.cancel()}catch{}
    const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
    const source=new TextDecoder().decode(bytes);
    const parseAttrs=tag=>{const attrs={};for(const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[match[1].toLowerCase()]=match[2]??match[3]??match[4]??"";return attrs};
    const metaTags=source.match(/<meta\b[^>]*>/gi)||[];
    for(const key of ["og:image","og:image:secure_url","og:image:url","twitter:image","twitter:image:src"]){
      for(const tag of metaTags){const attrs=parseAttrs(tag);if((attrs.property||attrs.name||"").toLowerCase()===key&&attrs.content){const image=new URL(attrs.content.replace(/&amp;/gi,"&"),target);if(["http:","https:"].includes(image.protocol))return image.href}}
    }
    const imageTags=source.match(/<img\b[^>]*>/gi)||[];
    for(const tag of imageTags){const attrs=parseAttrs(tag),raw=attrs.src||attrs["data-src"]||attrs["data-original"]||attrs["data-lazy-src"]||"";if(!raw)continue;const candidate=new URL(raw.replace(/&amp;/gi,"&"),target);if(!["http:","https:"].includes(candidate.protocol))continue;const hint=(attrs.alt||"")+" "+(attrs.class||"")+" "+candidate.pathname;if(/logo|icon|avatar|banner|sprite/i.test(hint))continue;if(/storage\/photos|\/uploads\/|\/images\/|\.jpe?g(?:$|\?)|\.png(?:$|\?)|\.webp(?:$|\?)/i.test(hint))return candidate.href}
    const anchorTags=source.match(/<a\b[^>]*>/gi)||[];
    for(const tag of anchorTags){const attrs=parseAttrs(tag),raw=attrs.href||"";if(!raw)continue;const candidate=new URL(raw.replace(/&amp;/gi,"&"),target);if(!["http:","https:"].includes(candidate.protocol))continue;if(/\/storage\/photos\/.*(?:large|medium|small)?(?:\?|$)/i.test(candidate.pathname))return candidate.href}
  }catch{}
  return "";
}
async function fetchNewsArticleContent(articleUrl){
 try{
  const target=new URL(articleUrl);
  if(!["http:","https:"].includes(target.protocol))return null;
  const response=await fetch(target.href,{headers:{accept:"text/html,application/xhtml+xml;q=0.9","user-agent":"Mozilla/5.0 (compatible; GomoGieNews/1.1)"},signal:AbortSignal.timeout(8000)});
  if(!response.ok||!/html|xhtml/i.test(response.headers.get("content-type")||""))return null;
  const reader=response.body?.getReader();if(!reader)return null;
  const chunks=[];let total=0;
  while(total<500000){const part=await reader.read();if(part.done)break;const chunk=part.value.slice(0,500000-total);chunks.push(chunk);total+=chunk.length;if(chunk.length<part.value.length)break}
  try{await reader.cancel()}catch{}
  const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
  const source=new TextDecoder().decode(bytes);
  const meta=(key)=>{const tags=source.match(/<meta\b[^>]*>/gi)||[];for(const tag of tags){const name=tag.match(/(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase(),content=tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1]||"";if(name===key.toLowerCase()&&content)return decodeNewsXml(content)}return""};
  const description=meta("og:description")||meta("description")||meta("twitter:description");
  const article=source.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]||source.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]||source;
  const clean=article.replace(/<(script|style|nav|footer|header|aside|form|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<(?:div|section|ul|ol|figure|figcaption|h[1-6])\b[^>]*>/gi," ").replace(/<\/(?:div|section|ul|ol|figure|figcaption|h[1-6])\s*>/gi," ");
  const paragraphs=[...clean.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>decodeNewsXml(m[1])).filter(p=>p.length>45&&!/^(share|read more|related|subscribe|advertisement|iklan|berita berkaitan|baca juga)\b/i.test(p));
  const unique=[...new Set(paragraphs)];
  let body=unique.join("\n\n").slice(0,6000);
  if(body.length<180){const text=decodeNewsXml(clean);if(text.length>body.length)body=text.slice(0,6000)}
  if(body.length<160)return description?{summary:description.slice(0,700),body:""}:null;
  return{summary:(description||body).slice(0,700),body};
 }catch{return null}
}
async function syncNewsFeedsSingleFlight(env) {
  if (newsSyncPromise) return newsSyncPromise;
  newsSyncPromise = syncNewsFeeds(env).finally(() => { newsSyncPromise = null; });
  return newsSyncPromise;
}

async function discoverPulseFeedAlternativeAutomatically(source){
 const current=new URL(source.feed_url),origin=current.origin,base=current.pathname.replace(/\.rss$/,'').replace(/\/$/,''),expectedContentType=source.contentType||"article",candidates=new Set();
 for(const path of [current.pathname.replace(/\/$/,'')+'.rss',base+'/feed',base+'.xml','/feed/','/rss.xml','/feed.xml','/atom.xml']){try{const u=new URL(path,origin);if(u.href!==current.href)candidates.add(u.href)}catch{}}
 const tokens=String(source.name||'').toLowerCase().split(/[^a-z0-9]+/).filter(x=>x.length>2),ranked=[];
 for(const url of [...candidates].slice(0,8)){try{const response=await fetch(url,{headers:{accept:'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9','user-agent':'GomoGieSourceMonitor/1.0'},signal:AbortSignal.timeout(5000),redirect:'follow'});if(!response.ok)continue;const finalUrl=new URL(response.url||url);if(finalUrl.origin!==origin)continue;const xml=(await response.text()).slice(0,250000);if(!/<rss\b|<feed\b|<rdf:RDF\b/i.test(xml)||!/<(?:item|entry)\b/i.test(xml))continue;const isVideoFeed=/<yt:videoId\b|<media:group\b|<media:content\b/i.test(xml)||/youtube\.com\/feeds\/videos\.xml/i.test(finalUrl.href);if(expectedContentType==="article"?isVideoFeed:!isVideoFeed)continue;const title=(xml.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i)?.[1]||'').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').trim().slice(0,120);const overlap=tokens.filter(t=>title.toLowerCase().includes(t)).length;const score=Math.min(100,65+Math.min(25,overlap*12)+(finalUrl.hostname===current.hostname?10:0));if(score>=75)ranked.push({url:finalUrl.href,score,title})}catch{}}
 ranked.sort((a,b)=>b.score-a.score);return ranked[0]||null;
}
function pulseSourceCategory(feed){
 if(feed.category)return feed.category;
 const id=String(feed.id||'').toLowerCase(),name=String(feed.name||'').toLowerCase();
 for(const category of ['entertainment','technology','sports','business','politics','lifestyle','world'])if(id.includes(category)||name.includes(category))return category;
 return '';
}
// Keep category-matched global fallback behavior while enforcing exact content-type and language compatibility.
async function findGlobalPulseFallback(sourceFeed,sourceUrl,sourceRows){
 const sourceKind=sourceFeed.contentType||"article",sourceLanguage=sourceFeed.language||"";
 const sourceCategory=pulseSourceCategory(sourceFeed),sourceHost=new URL(sourceUrl).hostname;
 const candidates=NEWS_FEEDS.filter(candidate=>{
  if(candidate.id===sourceFeed.id||candidate.language!==sourceLanguage||candidate.contentType!==sourceKind||new URL(candidate.url).hostname===sourceHost)return false;
  const candidateCategory=pulseSourceCategory(candidate);
  return !sourceCategory||!candidateCategory||candidateCategory===sourceCategory;
 });
 for(const candidate of candidates){
  const row=sourceRows.get(candidate.id);if(!row)continue;
  try{
   const target=row.feed_url||candidate.url,response=await fetch(target,{headers:{accept:"application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9","user-agent":"GomoGieSourceMonitor/1.0"},signal:AbortSignal.timeout(6000),redirect:"follow"});
   if(!response.ok)continue;
   const finalUrl=new URL(response.url||target);if(!["http:","https:"].includes(finalUrl.protocol))continue;
   const xml=(await response.text()).slice(0,300000);
   if(!/<rss\b|<feed\b|<rdf:RDF\b/i.test(xml)||!/<(?:item|entry)\b/i.test(xml))continue;
   return {id:candidate.id,name:candidate.name,url:finalUrl.href,alreadyActive:Boolean(row.active),contentType:candidate.contentType,language:candidate.language};
  }catch{}
 }
 return null;
}
async function recordNewsSourceEvent(env,event){
 try{
  await env.DB.prepare("INSERT INTO gomogie_news_source_events (id,source_id,source_type,event_type,actor_user_id,actor_type,previous_feed_url,new_feed_url,failure_code,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
   .bind(crypto.randomUUID(),event.sourceId,event.sourceType,event.eventType,event.actorUserId||null,event.actorType||"system",event.previousFeedUrl||null,event.newFeedUrl||null,event.failureCode||null,String(event.reason||"").slice(0,500)||null,event.createdAt||new Date().toISOString()).run();
 }catch(error){console.error("Unable to record news source lifecycle event",event.sourceId,event.eventType,error)}
}
// Pulse recovery and category-matched fallback run inside the scheduled feed sync; keep this path on the production Worker deployment.
async function syncNewsFeeds(env){
 const now=new Date().toISOString();let inserted=0,checked=0,errors=0;const sourceResults=[];
 // Read the active source list once per sync, instead of one D1 query per RSS source.
 const registryRows=await env.DB.prepare("SELECT id,feed_url,active FROM gomogie_news_sources").all();
 const activeSourceRows=new Map((registryRows.results||[]).map(row=>[row.id,row]));
 for(const feed of NEWS_FEEDS){
  const sourceRow=activeSourceRows.get(feed.id);if(!sourceRow)continue;
  const effectiveFeed={...feed,url:sourceRow.feed_url||feed.url};
  const lifecycleBefore=await env.DB.prepare("SELECT consecutive_failures,last_failure_at,last_failure_code,retired_at FROM gomogie_news_source_lifecycle WHERE source_id=?").bind(feed.id).first().catch(()=>null);
  const isInactiveRecovery=!Number(sourceRow.active)&&!!lifecycleBefore?.last_failure_at&&!lifecycleBefore?.retired_at&&["408","425","429","500","502","503","504","TIMEOUT","FETCH_ERROR"].includes(String(lifecycleBefore?.last_failure_code||""));
  if(!Number(sourceRow.active)&&!isInactiveRecovery)continue;
  const failuresBefore=Number(lifecycleBefore?.consecutive_failures||0),lastFailureAt=Date.parse(lifecycleBefore?.last_failure_at||"");
  const backoffMs=Math.min(4*60*60*1000,15*60*1000*Math.pow(2,Math.max(0,Math.min(4,failuresBefore-1))));
  if(["408","425","429","500","502","503","504","TIMEOUT","FETCH_ERROR"].includes(String(lifecycleBefore?.last_failure_code||""))&&Number.isFinite(lastFailureAt)&&Date.now()-lastFailureAt<backoffMs){sourceResults.push({id:feed.id,name:feed.name,status:"backoff",retryInMs:backoffMs-(Date.now()-lastFailureAt)});continue;}
  let httpStatus=0,feedItemCount=0,acceptedCount=0,upsertChanges=0;
  try{
   const feedHeaders={headers:{accept:"application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9","user-agent":"GomoGieContentDiscovery/1.0 (+https://hellogomogie.com/)"}};
   let res=await fetch(effectiveFeed.url,{...feedHeaders,signal:AbortSignal.timeout(12000)});
   httpStatus=res.status;
   // One bounded retry for transient rate limiting or upstream service outages.
   if([429,503].includes(res.status)){
    const retryAfter=res.headers.get("retry-after")||"";
    const retrySeconds=Number(retryAfter);
    const retryDate=Date.parse(retryAfter);
    const requestedDelay=Number.isFinite(retrySeconds)&&retryAfter.trim()!==""?retrySeconds*1000:(Number.isFinite(retryDate)?retryDate-Date.now():1000);
    const delay=Math.max(250,Math.min(3000,requestedDelay));
    await new Promise(resolve=>setTimeout(resolve,delay));
    res=await fetch(effectiveFeed.url,{...feedHeaders,signal:AbortSignal.timeout(12000)});
    httpStatus=res.status;
   }
   httpStatus=res.status;
   if(!res.ok)throw new Error("Feed HTTP "+res.status);
   const xml=(await res.text()).slice(0,1500000),atom=/<feed\b/i.test(xml);
   const blocks=atom?[...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map(x=>x[1]):[...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(x=>x[1]);
   feedItemCount=blocks.length;
   if(!feedItemCount)throw new Error("Feed returned HTTP 200 but no RSS/Atom entries");
   for(const block of blocks.slice(0,40)){
    const title=newsTag(block,"title").slice(0,240),videoId=newsTag(block,"yt:videoId");
    const atomHref=block.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1]||block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1]||"";
    const link=(newsTag(block,"link")||atomHref).replace(/&amp;/gi,"&").trim();
    const guid=newsTag(block,"guid")||newsTag(block,"id")||videoId,url=videoId?"https://www.youtube.com/watch?v="+encodeURIComponent(videoId):link;
    if(!title||!url||!/^https?:\/\//i.test(url))continue;
    const canonical=new URL(url);["utm_source","utm_medium","utm_campaign","utm_content","utm_term","fbclid","gclid"].forEach(k=>canonical.searchParams.delete(k));canonical.hash="";
    const raw=newsTag(block,"content:encoded")||newsTag(block,"media:description")||newsTag(block,"description")||newsTag(block,"summary")||"";
    const body=decodeNewsXml(raw).slice(0,6000),summary=body.slice(0,700);
    const image=newsImageFromRss(block,canonical.href)||block.match(/<media:thumbnail\b[^>]*url=["']([^"']+)["']/i)?.[1]||"";
    const dateRaw=newsTag(block,"pubDate")||newsTag(block,"published")||newsTag(block,"updated")||newsTag(block,"dc:date");
    const parsed=Date.parse(dateRaw),published=Number.isFinite(parsed)?new Date(parsed).toISOString():now;
    if(Date.now()-Date.parse(published)>(effectiveFeed.contentType==="video"||effectiveFeed.contentType==="documentary"?7:3)*24*3600000)continue;
    acceptedCount++;
    const kind=effectiveFeed.contentType||"article",embed=videoId?"https://www.youtube-nocookie.com/embed/"+encodeURIComponent(videoId):"";
    const category=feed.id==="aphd-video"?"documentary":(effectiveFeed.category||newsCategory(title,summary));
    const result=await env.DB.prepare("INSERT OR IGNORE INTO gomogie_news_items (id,source_id,external_id,title,summary,body_text,image_url,canonical_url,category,region_code,published_at,fetched_at,status,content_type,embed_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'published',?,?)").bind(uuid(),feed.id,guid||canonical.href,title,summary,body,image?new URL(image,canonical).href:"",canonical.href,category,newsRegion(title,summary),published,now,kind,embed).run();
    const changes=Number(result.meta?.changes||0);inserted+=changes;upsertChanges+=changes;checked++;
   }
   await env.DB.prepare("UPDATE gomogie_news_sources SET active=1,last_checked_at=?,last_error=NULL WHERE id=?").bind(now,feed.id).run();
   await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,updated_at) VALUES (?,0,?) ON CONFLICT(source_id) DO UPDATE SET consecutive_failures=0,last_failure_at=NULL,last_failure_code=NULL,last_failure_message=NULL,updated_at=excluded.updated_at").bind(feed.id,now).run();
   await env.DB.prepare("INSERT INTO gomogie_news_source_runs (source_id,last_attempt_at,last_success_at,last_http_status,feed_item_count,accepted_count,upsert_changes,last_error) VALUES (?,?,?,?,?,?,?,NULL) ON CONFLICT(source_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_success_at=excluded.last_success_at,last_http_status=excluded.last_http_status,feed_item_count=excluded.feed_item_count,accepted_count=excluded.accepted_count,upsert_changes=excluded.upsert_changes,last_error=NULL").bind(feed.id,now,now,httpStatus,feedItemCount,acceptedCount,upsertChanges).run();
   sourceResults.push({id:feed.id,name:feed.name,status:isInactiveRecovery?"auto_reactivated":"ok",httpStatus,feedItemCount,acceptedCount,upsertChanges});
  }catch(error){errors++;const message=String(error.message||error).slice(0,300);const failureCode=httpStatus>=400?String(httpStatus):httpStatus>=200&&httpStatus<300?"INVALID_FEED":(/timeout|abort/i.test(message)?"TIMEOUT":"FETCH_ERROR");await env.DB.prepare("UPDATE gomogie_news_sources SET last_checked_at=?,last_error=? WHERE id=?").bind(now,message,feed.id).run().catch(()=>{});await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,last_failure_at,last_failure_code,last_failure_message,updated_at) VALUES (?,1,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET consecutive_failures=CASE WHEN gomogie_news_source_lifecycle.last_failure_code=excluded.last_failure_code THEN gomogie_news_source_lifecycle.consecutive_failures+1 ELSE 1 END,last_failure_at=excluded.last_failure_at,last_failure_code=excluded.last_failure_code,last_failure_message=excluded.last_failure_message,updated_at=excluded.updated_at").bind(feed.id,now,failureCode,message,now).run().catch(()=>{});const lifecycle=await env.DB.prepare("SELECT consecutive_failures FROM gomogie_news_source_lifecycle WHERE source_id=?").bind(feed.id).first().catch(()=>null);const failureCount=Number(lifecycle?.consecutive_failures||0),permanentFailure=[400,401,403,404,410,422].includes(httpStatus)||failureCode==="INVALID_FEED",replacementThreshold=permanentFailure?2:5;
   if(failureCount>=replacementThreshold){
    const replacement=permanentFailure?await discoverPulseFeedAlternativeAutomatically({name:feed.name,feed_url:effectiveFeed.url,contentType:feed.contentType}).catch(()=>null):null;
    if(replacement){
     await env.DB.prepare("UPDATE gomogie_news_sources SET feed_url=?,active=1,last_error=NULL WHERE id=?").bind(replacement.url,feed.id).run();
     await env.DB.prepare("UPDATE gomogie_news_source_lifecycle SET consecutive_failures=0,last_failure_at=NULL,last_failure_code=NULL,last_failure_message=NULL,retired_at=NULL,retirement_reason=NULL,updated_at=? WHERE source_id=?").bind(now,feed.id).run().catch(()=>{});
     await recordNewsSourceEvent(env,{sourceId:feed.id,sourceType:feed.contentType==="article"?"pulse":"watch",eventType:"replaced",previousFeedUrl:effectiveFeed.url,newFeedUrl:replacement.url,failureCode,reason:"Automatic same-domain replacement after repeated feed failures",createdAt:now});
     sourceResults.push({id:feed.id,name:feed.name,status:"auto_replaced",feedUrl:replacement.url,relevanceScore:replacement.score,sourceType:feed.contentType==="article"?"pulse":"watch"});
    }else{
     const globalFallback=await findGlobalPulseFallback(feed,effectiveFeed.url,activeSourceRows).catch(()=>null);
     if(globalFallback){
      await env.DB.prepare("UPDATE gomogie_news_sources SET active=0,last_error=? WHERE id=?").bind("Replaced by verified "+feed.contentType+" source "+globalFallback.name,feed.id).run();
      if(!globalFallback.alreadyActive){
       await env.DB.prepare("UPDATE gomogie_news_sources SET active=1,last_error=NULL WHERE id=?").bind(globalFallback.id).run();
       await recordNewsSourceEvent(env,{sourceId:globalFallback.id,sourceType:feed.contentType==="article"?"pulse":"watch",eventType:"activated",previousFeedUrl:globalFallback.url,newFeedUrl:globalFallback.url,failureCode:null,reason:"Activated as verified fallback for "+feed.name+" ("+feed.id+")",createdAt:now});
      }
      await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,updated_at) VALUES (?,0,?) ON CONFLICT(source_id) DO UPDATE SET consecutive_failures=0,last_failure_at=NULL,last_failure_code=NULL,last_failure_message=NULL,retired_at=NULL,retirement_reason=NULL,updated_at=excluded.updated_at").bind(globalFallback.id,now).run().catch(()=>{});
      const reason="Verified "+feed.contentType+" fallback "+(globalFallback.alreadyActive?"already active: ":"activated: ")+globalFallback.name+" ("+globalFallback.id+")";
      await env.DB.prepare("UPDATE gomogie_news_source_lifecycle SET retired_at=?,retirement_reason=?,updated_at=? WHERE source_id=?").bind(now,reason,now,feed.id).run().catch(()=>{});
      await recordNewsSourceEvent(env,{sourceId:feed.id,sourceType:feed.contentType==="article"?"pulse":"watch",eventType:"replaced",previousFeedUrl:effectiveFeed.url,newFeedUrl:globalFallback.url,failureCode,reason,createdAt:now});
      sourceResults.push({id:feed.id,name:feed.name,status:globalFallback.alreadyActive?"fallback_covered":"global_fallback_activated",replacement:globalFallback.name,sourceType:feed.contentType==="article"?"pulse":"watch"});
     }else if(permanentFailure){
      await env.DB.prepare("UPDATE gomogie_news_sources SET active=0 WHERE id=?").bind(feed.id).run();
      await recordNewsSourceEvent(env,{sourceId:feed.id,sourceType:feed.contentType==="article"?"pulse":"watch",eventType:"failed",previousFeedUrl:effectiveFeed.url,failureCode,reason:"No verified compatible replacement was available",createdAt:now});
      sourceResults.push({id:feed.id,name:feed.name,status:"failed_no_verified_replacement",sourceType:feed.contentType==="article"?"pulse":"watch",failureCode});
     }else{
      sourceResults.push({id:feed.id,name:feed.name,status:"degraded_retrying",sourceType:feed.contentType==="article"?"pulse":"watch",failureCode,consecutiveFailures:failureCount});
     }
    }
   }await env.DB.prepare("INSERT INTO gomogie_news_source_runs (source_id,last_attempt_at,last_http_status,feed_item_count,accepted_count,upsert_changes,last_error) VALUES (?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_http_status=excluded.last_http_status,feed_item_count=excluded.feed_item_count,accepted_count=excluded.accepted_count,upsert_changes=excluded.upsert_changes,last_error=excluded.last_error").bind(feed.id,now,httpStatus,feedItemCount,acceptedCount,upsertChanges,message).run().catch(diagnosticError=>console.error("Unable to persist source diagnostics",feed.id,diagnosticError));sourceResults.push({id:feed.id,name:feed.name,status:"error",httpStatus,feedItemCount,acceptedCount,error:message})}
 }
 await env.DB.prepare("UPDATE gomogie_news_items SET status='archived' WHERE status='published' AND content_type='article' AND julianday(published_at)<julianday('now','-72 hours')").run();
 // Keep archived Pulse articles; source retirement or replacement must never erase historical Archive records.
 return{inserted,checked,errors,sources:sourceResults,at:now};
}

async function hydrateRecentNewsImages(env,limit=12){
 const rows=await env.DB.prepare("SELECT id,canonical_url FROM gomogie_news_items WHERE status='published' AND (image_url IS NULL OR image_url='') AND julianday(published_at)>=julianday('now','-72 hours') ORDER BY published_at DESC LIMIT ?").bind(limit).all();
 const items=rows.results||[];let updated=0;
 for(let i=0;i<items.length;i+=4){
  await Promise.all(items.slice(i,i+4).map(async item=>{
   const image=await fetchNewsOgImage(item.canonical_url);
   if(image){const result=await env.DB.prepare("UPDATE gomogie_news_items SET image_url=? WHERE id=? AND (image_url IS NULL OR image_url='')").bind(image,item.id).run();updated+=Number(result.meta?.changes||0)}
  }));
 }
 return{checked:items.length,updated};
}

async function oauthSha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function oauthRandom(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
function oauthCookie(request, name) {
  const cookies = (request.headers.get("Cookie") || "").split(";");
  const prefix = name + "=";
  const item = cookies.map(value => value.trim()).find(value => value.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : "";
}
function oauthFrontend(env) {
  return "https://hellogomogie.com/";
}
function oauthRedirect(env, values = {}) {
  const target = new URL(oauthFrontend(env));
  for (const [key, value] of Object.entries(values)) {
    if (value) target.searchParams.set(key, String(value));
  }
  return new Response(null, { status: 302, headers: { location: target.toString(), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
async function verifyGoogleIdToken(idToken, clientId, expectedNonce) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw new Error("google_token_invalid");
  const header = JSON.parse(decoder.decode(fromB64url(parts[0])));
  const claims = JSON.parse(decoder.decode(fromB64url(parts[1])));
  if (header.alg !== "RS256" || !header.kid) throw new Error("google_token_invalid");
  const jwksResponse = await fetch("https://www.googleapis.com/oauth2/v3/certs", { headers: { accept: "application/json" }, cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!jwksResponse.ok) throw new Error("google_keys_unavailable");
  const jwks = await jwksResponse.json();
  const jwk = (jwks.keys || []).find(key => key.kid === header.kid && key.use === "sig" && key.alg === "RS256");
  if (!jwk) throw new Error("google_signing_key_not_found");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(parts[2]), encoder.encode(parts[0] + "." + parts[1]));
  const now = Math.floor(Date.now() / 1000);
  const audienceOk = claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId));
  if (!valid || !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) ||
      !audienceOk || !Number.isFinite(claims.exp) || claims.exp <= now ||
      claims.nonce !== expectedNonce || claims.email_verified !== true ||
      !text(claims.sub, 255) || !text(claims.email, 254)) throw new Error("google_identity_verification_failed");
  return { id: claims.sub, email: claims.email.trim().toLowerCase(), name: String(claims.name || claims.given_name || "GomoGie member").slice(0, 60), avatarUrl: oauthSafeAvatarUrl(claims.picture) };
}
async function oauthUsername(env, displayName) {
  const base = String(displayName || "member").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 16) || "member";
  for (let attempt = 0; attempt < 8; attempt++) {
    const suffix = attempt === 0 ? "" : "_" + oauthRandom(3).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
    const candidate = (base.slice(0, 24 - suffix.length) + suffix).slice(0, 24);
    if (candidate.length < 3) continue;
    const exists = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(candidate).first();
    if (!exists) return candidate;
  }
  throw new Error("oauth_username_unavailable");
}
function oauthSafeAvatarUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const trustedHost = host === "facebook.com" || host.endsWith(".facebook.com") ||
      host === "fbcdn.net" || host.endsWith(".fbcdn.net") ||
      host === "fbsbx.com" || host.endsWith(".fbsbx.com") ||
      host === "googleusercontent.com" || host.endsWith(".googleusercontent.com");
    return parsed.protocol === "https:" && trustedHost ? parsed.toString() : "";
  } catch { return ""; }
}
async function oauthResolveUser(env, provider, identity) {
  const linked = await env.DB.prepare(
    "SELECT u.id,u.email,u.username,u.status,u.session_version FROM gomogie_oauth_identities i JOIN users u ON u.id=i.user_id WHERE i.provider=? AND i.provider_user_id=?"
  ).bind(provider, identity.id).first();
  if (linked) {
    if (linked.status !== "active") throw new Error("account_unavailable");
    const avatarUrl = oauthSafeAvatarUrl(identity.avatarUrl);
    if (avatarUrl) await env.DB.prepare(
      "UPDATE profiles SET avatar_url=?,updated_at=? WHERE user_id=? AND (avatar_url IS NULL OR avatar_url='')"
    ).bind(avatarUrl, new Date().toISOString(), linked.id).run();
    return linked;
  }
  const existing = await env.DB.prepare("SELECT id,email,username,status,session_version FROM users WHERE email=? COLLATE NOCASE")
    .bind(identity.email).first();
  if (existing) {
    if (provider !== "google") throw new Error("account_link_required");
    if (existing.status !== "active") throw new Error("account_unavailable");
    const now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO gomogie_oauth_identities(provider,provider_user_id,user_id,email,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .bind(provider, identity.id, existing.id, identity.email, now, now).run();
    const avatarUrl = oauthSafeAvatarUrl(identity.avatarUrl);
    if (avatarUrl) await env.DB.prepare(
      "UPDATE profiles SET avatar_url=?,updated_at=? WHERE user_id=? AND (avatar_url IS NULL OR avatar_url='')"
    ).bind(avatarUrl, now, existing.id).run();
    return existing;
  }
  if (env.ALLOW_REGISTRATION !== "true") throw new Error("registration_closed");
  const username = await oauthUsername(env, identity.name);
  const id = uuid();
  const now = new Date().toISOString();
  const randomPassword = oauthRandom(48);
  const hash = await passwordHash(randomPassword);
  const admin = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind("GomoGie").first();
  try {
    const statements = [
      env.DB.prepare("INSERT INTO users (id,email,username,password_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
        .bind(id, identity.email, username, hash, "active", now, now),
      env.DB.prepare("INSERT INTO profiles (user_id,display_name,bio,avatar_url,created_at,updated_at) VALUES (?,?,?,?,?,?)")
        .bind(id, String(identity.name || "GomoGie member").slice(0, 60), "", oauthSafeAvatarUrl(identity.avatarUrl) || null, now, now),
      env.DB.prepare("INSERT INTO gomogie_oauth_identities(provider,provider_user_id,user_id,email,created_at,updated_at) VALUES(?,?,?,?,?,?)")
        .bind(provider, identity.id, id, identity.email, now, now)
    ];
    if (admin && admin.id !== id) statements.push(
      env.DB.prepare("INSERT INTO follows (follower_id,following_id,status,created_at) VALUES (?,?, 'accepted', ?) ON CONFLICT(follower_id,following_id) DO UPDATE SET status='accepted'")
        .bind(id, admin.id, now)
    );
    await env.DB.batch(statements);
  } catch (error) {
    const raced = await env.DB.prepare(
      "SELECT u.id,u.email,u.username,u.status,u.session_version FROM gomogie_oauth_identities i JOIN users u ON u.id=i.user_id WHERE i.provider=? AND i.provider_user_id=?"
    ).bind(provider, identity.id).first();
    if (raced && raced.status === "active") return raced;
    throw new Error("oauth_account_creation_failed");
  }
  return { id, email: identity.email, username, status: "active", session_version: 0 };
}
async function handleOAuthRoute(request, env, url, method, path) {
  const match = path.match(/^\/v1\/auth\/oauth\/(google|facebook)\/(start|callback)$/);
  if (match && method === "GET" && match[2] === "start") {
    // Keep OAuth state cookies and provider callbacks on the same canonical host.
    if (url.origin !== OAUTH_CALLBACK_ORIGIN) {
      return Response.redirect(new URL(url.pathname + url.search, OAUTH_CALLBACK_ORIGIN).toString(), 302);
    }
    const provider = match[1];
    const clientId = provider === "google" ? env.GOOGLE_CLIENT_ID : env.FACEBOOK_APP_ID;
    const clientSecret = provider === "google" ? env.GOOGLE_CLIENT_SECRET : env.FACEBOOK_APP_SECRET;
    if (!clientId) return oauthRedirect(env, { oauth_error: provider + "_not_configured" });
    const state = oauthRandom(32), nonce = oauthRandom(24), verifier = oauthRandom(48);
    const stateHash = await oauthSha256(state);
    const now = new Date().toISOString();
    await env.DB.prepare("DELETE FROM gomogie_oauth_states WHERE expires_at < ?").bind(now).run();
    await env.DB.prepare("INSERT INTO gomogie_oauth_states(state_hash,provider,code_verifier,nonce,expires_at,created_at) VALUES(?,?,?,?,?,?)")
      .bind(stateHash, provider, verifier, nonce, new Date(Date.now() + 10 * 60 * 1000).toISOString(), now).run();
    const callback = new URL("/v1/auth/oauth/" + provider + "/callback", OAUTH_CALLBACK_ORIGIN).toString();
    const authorize = provider === "google"
      ? new URL("https://accounts.google.com/o/oauth2/v2/auth")
      : new URL("https://www.facebook.com/v23.0/dialog/oauth");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("redirect_uri", callback);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("state", state);
    if (provider === "google") {
      authorize.searchParams.set("scope", "openid email profile");
      authorize.searchParams.set("nonce", nonce);
      authorize.searchParams.set("code_challenge", b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)))));
      authorize.searchParams.set("code_challenge_method", "S256");
      authorize.searchParams.set("prompt", "select_account");
    } else {
      authorize.searchParams.set("scope", "email,public_profile");
    }
    return new Response(null, { status: 302, headers: {
      location: authorize.toString(), "cache-control": "no-store", "referrer-policy": "no-referrer",
      "set-cookie": "gg_oauth_" + provider + "=" + encodeURIComponent(state) + "; Max-Age=600; Path=/v1/auth/oauth/" + provider + "/callback; Secure; HttpOnly; SameSite=Lax"
    }});
  }
  if (match && method === "GET" && match[2] === "callback") {
    const provider = match[1];
    const clientId = provider === "google" ? env.GOOGLE_CLIENT_ID : env.FACEBOOK_APP_ID;
    const clientSecret = provider === "google" ? env.GOOGLE_CLIENT_SECRET : env.FACEBOOK_APP_SECRET;
    if (!clientId) return oauthRedirect(env, { oauth_error: provider + "_not_configured" });
    const cookieName = "gg_oauth_" + provider;
    const cookieState = oauthCookie(request, cookieName);
    const state = url.searchParams.get("state") || "";
    const clearCookie = cookieName + "=; Max-Age=0; Path=/v1/auth/oauth/" + provider + "/callback; Secure; HttpOnly; SameSite=Lax";
    const fail = code => {
      const response = oauthRedirect(env, { oauth_error: code });
      response.headers.set("set-cookie", clearCookie);
      return response;
    };
    if (!state || !cookieState || state !== cookieState || !url.searchParams.get("code")) return fail("oauth_state_invalid");
    const stateHash = await oauthSha256(state);
    const saved = await env.DB.prepare("SELECT provider,code_verifier,nonce,expires_at FROM gomogie_oauth_states WHERE state_hash=?")
      .bind(stateHash).first();
    await env.DB.prepare("DELETE FROM gomogie_oauth_states WHERE state_hash=?").bind(stateHash).run();
    if (!saved || saved.provider !== provider || saved.expires_at <= new Date().toISOString()) return fail("oauth_state_expired");
    try {
      if (!clientSecret) throw new Error(provider + "_secret_not_configured");
      const callback = new URL("/v1/auth/oauth/" + provider + "/callback", OAUTH_CALLBACK_ORIGIN).toString();
      let identity;
      if (provider === "google") {
        const body = new URLSearchParams({
          code: url.searchParams.get("code"), client_id: clientId,
          client_secret: clientSecret, redirect_uri: callback,
          grant_type: "authorization_code", code_verifier: saved.code_verifier
        });
        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body
        });
        const tokens = await tokenResponse.json();
        if (!tokenResponse.ok || !tokens.id_token) throw new Error("google_token_exchange_failed");
        identity = await verifyGoogleIdToken(tokens.id_token, env.GOOGLE_CLIENT_ID, saved.nonce);
      } else {
        const tokenUrl = new URL("https://graph.facebook.com/v23.0/oauth/access_token");
        tokenUrl.searchParams.set("client_id", clientId);
        tokenUrl.searchParams.set("client_secret", clientSecret);
        tokenUrl.searchParams.set("redirect_uri", callback);
        tokenUrl.searchParams.set("code", url.searchParams.get("code"));
        const tokenResponse = await fetch(tokenUrl.toString(), { headers: { accept: "application/json" } });
        const tokens = await tokenResponse.json();
        if (!tokenResponse.ok || !tokens.access_token) throw new Error("facebook_token_exchange_failed");
        const profileUrl = new URL("https://graph.facebook.com/v23.0/me");
        profileUrl.searchParams.set("fields", "id,name,email,picture.type(large)");
        
        const profileResponse = await fetch(profileUrl.toString(), { headers: { accept: "application/json", authorization: "Bearer " + tokens.access_token } });
        const profile = await profileResponse.json();
        if (!profileResponse.ok || !text(profile.id, 255)) throw new Error("facebook_profile_unavailable");
        if (!text(profile.email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) throw new Error("facebook_email_required");
        identity = { id: profile.id, email: profile.email.trim().toLowerCase(), name: String(profile.name || "GomoGie member").slice(0, 60), avatarUrl: oauthSafeAvatarUrl(profile.picture?.data?.url) };
      }
      const user = await oauthResolveUser(env, provider, identity);
      const handoff = oauthRandom(32);
      const now = new Date().toISOString();
      await env.DB.prepare("INSERT INTO gomogie_oauth_handoffs(code_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
        .bind(await oauthSha256(handoff), user.id, new Date(Date.now() + 2 * 60 * 1000).toISOString(), now).run();
      const response = oauthRedirect(env, { oauth_code: handoff });
      response.headers.set("set-cookie", clearCookie);
      return response;
    } catch (error) {
      const reason = String(error?.message || "");
      const allowed = ["account_unavailable","account_link_required","registration_closed","facebook_email_required","facebook_secret_not_configured","google_secret_not_configured"];
      return fail(allowed.includes(reason) ? reason : "oauth_verification_failed");
    }
  }
  if (path === "/v1/auth/oauth/exchange" && method === "POST") {
    const input = await readJson(request, 4096);
    if (!text(input?.code, 128)) return json({ error: "oauth_code_invalid" }, 400);
    const hash = await oauthSha256(input.code);
    const now = new Date().toISOString();
    const handoff = await env.DB.prepare("SELECT user_id,expires_at FROM gomogie_oauth_handoffs WHERE code_hash=?")
      .bind(hash).first();
    await env.DB.prepare("DELETE FROM gomogie_oauth_handoffs WHERE code_hash=?").bind(hash).run();
    if (!handoff || handoff.expires_at <= now) return json({ error: "oauth_code_expired", message: "Log masuk tamat tempoh. Cuba sekali lagi." }, 401);
    const user = await env.DB.prepare("SELECT id,email,username,status,session_version FROM users WHERE id=?").bind(handoff.user_id).first();
    if (!user || user.status !== "active") return json({ error: "account_unavailable" }, 403);
    return json({ user: { id: user.id, email: user.email, username: user.username },
      accessToken: await signToken(user, env, 2592000), tokenType: "Bearer", expiresIn: 2592000 });
  }
  return null;
}


function socialShareHtml({title,description,image,imageType,video,target,shareUrl,kind}) {
  const clean = value => String(value || "").replace(/<[^>]*>/g," ").replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim();
  const esc = value => clean(value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const safeTitle=esc(clean(title).slice(0,180)||"GomoGie — Connect. Share. Discover.");
  const safeDescription=esc(clean(description).slice(0,320)||"Discover and connect on GomoGie.");
  let safeImage="";
  try { const parsed=new URL(String(image||"")); if(["https:","http:"].includes(parsed.protocol))safeImage=parsed.href; } catch {}
  let safeVideo="";
  try { const parsed=new URL(String(video||"")); if(["https:","http:"].includes(parsed.protocol))safeVideo=parsed.href; } catch {}
  const safeImageType=["image/jpeg","image/png","image/webp","image/gif"].includes(String(imageType||"").toLowerCase())?String(imageType).toLowerCase():"";
  const imageMeta=safeImage?'<meta property="og:image" content="'+safeImage+'"><meta property="og:image:secure_url" content="'+safeImage+'">'+(safeImageType?'<meta property="og:image:type" content="'+safeImageType+'">':"")+'<meta property="og:image:alt" content="'+safeTitle+'"><meta name="twitter:image" content="'+safeImage+'"><meta name="twitter:image:alt" content="'+safeTitle+'">':"";
  const videoMeta=safeVideo?'<meta property="og:video" content="'+safeVideo+'"><meta property="og:video:secure_url" content="'+safeVideo+'"><meta property="og:video:type" content="video/mp4">':"";
  const twitterCard=safeImage?"summary_large_image":"summary";
  const imageMarkup=safeImage?'<img class="preview-image" src="'+safeImage+'" alt="'+safeTitle+'" loading="eager">':safeVideo?'<video class="preview-video" src="'+safeVideo+'" controls playsinline preload="metadata"></video>':'<div class="preview-no-image"><span>GomoGie</span><strong>'+safeTitle+'</strong><p>'+safeDescription+'</p></div>';
  const safeTarget=String(target||"https://hellogomogie.com/");
  const safeShareUrl=esc(shareUrl||safeTarget);
  const safeKind=esc(kind||"GomoGie");
  const bodyTitle=esc(clean(title).slice(0,180)||"Open this on GomoGie");
  const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f4f8f7"><meta name="robots" content="index,follow,max-image-preview:large"><meta name="description" content="${safeDescription}"><link rel="canonical" href="${safeShareUrl}"><meta property="og:type" content="${safeVideo&&!safeImage?"video.other":"website"}"><meta property="og:site_name" content="GomoGie"><meta property="og:title" content="${safeTitle}"><meta property="og:description" content="${safeDescription}"><meta property="og:url" content="${safeShareUrl}">${imageMeta}${videoMeta}<meta name="twitter:card" content="${twitterCard}"><meta name="twitter:title" content="${safeTitle}"><meta name="twitter:description" content="${safeDescription}"><title>${safeTitle}</title><style>
:root{color-scheme:light;--ink:#142b35;--muted:#657781;--teal:#079e8c;--line:#e3ecea;--paper:#fff}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;padding:clamp(22px,5vw,64px) 18px;background:radial-gradient(ellipse at 50% 0%,#e2f3ef 0,transparent 48%),linear-gradient(145deg,#f7faf9 0%,#edf3f2 100%);color:var(--ink);font:16px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center}
.shell{width:min(100%,760px);margin:auto}
.topbar{display:flex;align-items:center;justify-content:space-between;margin:0 4px 18px;padding:0 2px}
.wordmark{display:flex;align-items:center;min-width:0}
.brand-logo{display:block;width:clamp(132px,22vw,174px);height:auto;max-height:38px;object-fit:contain;object-position:left center}
.top-note{color:#6c7d84;font-size:12px;font-weight:700;letter-spacing:.11em;text-transform:uppercase}
.card{overflow:hidden;border:1px solid #dce8e6;border-radius:26px;background:var(--paper);box-shadow:0 24px 70px #193b3512,0 3px 12px #193b3508}
.card-inner{padding:clamp(20px,4.2vw,38px)}
.eyebrow{display:flex;align-items:center;gap:9px;margin-bottom:20px;color:var(--teal);font-size:12px;font-weight:850;letter-spacing:.13em;text-transform:uppercase}
.eyebrow:before{content:"";width:20px;height:2px;border-radius:2px;background:var(--teal)}
.preview-image,.preview-video{display:block;width:100%;aspect-ratio:1200/630;max-height:390px;object-fit:contain;border-radius:18px;background:#edf2f2;box-shadow:0 8px 24px #142b3512}
.preview-no-image{display:grid;gap:10px;align-content:center;min-height:170px;padding:28px;border:1px solid #dce8e6;border-radius:18px;background:linear-gradient(145deg,#f7faf9,#e9f4f2);color:var(--ink)}.preview-no-image span{color:var(--teal);font-size:12px;font-weight:850;letter-spacing:.14em;text-transform:uppercase}.preview-no-image strong{font-size:clamp(22px,4vw,32px);line-height:1.2;overflow-wrap:anywhere}.preview-no-image p{margin:0;color:var(--muted);overflow-wrap:anywhere}.copy{padding-top:25px}
h1{max-width:650px;margin:0;color:var(--ink);font-size:clamp(27px,4.5vw,43px);line-height:1.13;font-weight:820;letter-spacing:-.045em;overflow-wrap:anywhere}
.description{max-width:620px;margin:15px 0 0;color:#5b6e77;font-size:clamp(15px,2vw,18px);line-height:1.65;overflow-wrap:anywhere}
.actions{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-top:28px;padding-top:22px;border-top:1px solid #edf1f0}
.action-note{color:#819098;font-size:13px}
.cta{display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:52px;padding:0 23px;border-radius:14px;background:linear-gradient(135deg,#102a36,#193d49);color:#fff;text-decoration:none;font-size:15px;font-weight:780;box-shadow:0 8px 20px #142b3524;transition:transform .18s ease,box-shadow .18s ease}
.cta:hover{transform:translateY(-2px);box-shadow:0 12px 26px #142b3530}
.cta span{font-size:19px;line-height:1}
.footer{display:flex;justify-content:center;gap:8px;margin:17px 0 0;color:#87969b;font-size:12px}
.footer strong{color:#60747b;font-weight:750}
@media(max-width:520px){body{padding:24px 14px}.topbar{margin:0 4px 14px}.top-note{font-size:10px}.card{border-radius:22px}.card-inner{padding:18px}.eyebrow{margin-bottom:15px;font-size:11px}.preview-image,.preview-video{aspect-ratio:1200/630;border-radius:14px}.copy{padding-top:21px}h1{font-size:clamp(26px,8vw,34px)}.description{margin-top:11px;font-size:15px}.actions{align-items:flex-start;flex-direction:column-reverse;gap:13px;margin-top:22px;padding-top:18px}.cta{width:100%;min-height:50px}.action-note{font-size:12px}}
@media(prefers-reduced-motion:reduce){.cta{transition:none}}
</style></head><body><div class="shell"><header class="topbar"><div class="wordmark"><img class="brand-logo" src="https://hellogomogie.com/assets/brand/GomoGie-wordmark-transparent.svg" alt="GomoGie" width="1663" height="291"></div><div class="top-note">Connect · Share · Discover</div></header><main class="card"><div class="card-inner"><div class="eyebrow">${safeKind} · Shared on GomoGie</div>${imageMarkup}<section class="copy"><h1>${bodyTitle}</h1><p class="description">${safeDescription}</p></section><div class="actions"><span class="action-note">Discover the conversation on GomoGie</span><a class="cta" href="${safeTarget}">Open in GomoGie <span aria-hidden="true">↗</span></a></div></div></main><footer class="footer"><strong>GomoGie</strong><span>·</span><span>Your all-in-one social &amp; content platform</span></footer></div><script>(()=>{const cta=document.querySelector(".cta");if(!cta)return;const crawler=/facebookexternalhit|facebot|whatsapp|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|pinterest|googlebot|bingbot|crawler|spider/i.test(navigator.userAgent||"");if(crawler)return;const target=cta.href;const timer=setTimeout(()=>window.location.assign(target),1100);cta.addEventListener("click",()=>clearTimeout(timer),{once:true})})();</script></body></html>`
  return new Response(html,{status:200,headers:{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=60, s-maxage=300","x-content-type-options":"nosniff","referrer-policy":"strict-origin-when-cross-origin","vary":"accept-encoding"}});
}
async function handleSocialShareMediaRoute(env,method,path) {
  if(method!=="GET"&&method!=="HEAD")return null;
  const match=path.match(/^\/share\/media\/([0-9a-f-]{36})$/i);
  if(!match)return null;
  if(!env.MEDIA_BUCKET||!env.IMAGES)return new Response("Media optimization unavailable.",{status:503,headers:{"cache-control":"no-store"}});
  const mediaId=match[1];
  const asset=await env.DB.prepare(
    "SELECT m.object_key,m.mime_type,m.size_bytes FROM gomogie_media_assets m " +
    "WHERE m.id=? AND m.status='ready' AND EXISTS (" +
    "SELECT 1 FROM gomogie_post_attachments a " +
    "JOIN posts p ON p.id=a.post_id JOIN users u ON u.id=p.user_id " +
    "WHERE a.media_id=m.id AND a.media_type='image' AND p.status='published' " +
    "AND p.visibility='public' AND u.status='active' " +
    "AND NOT EXISTS (SELECT 1 FROM community_posts cp JOIN communities c ON c.id=cp.community_id WHERE cp.post_id=p.id AND c.visibility<>'public')" +
    ")"
  ).bind(mediaId).first();
  if(!asset)return new Response("Media unavailable.",{status:404,headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
  const cacheKey=new Request("https://gomogie-share-image-cache.invalid/"+encodeURIComponent(mediaId)+"/whatsapp-1200x630-jpeg-q70");
  const cached=await caches.default.match(cacheKey);
  const headers={"content-type":"image/jpeg","cache-control":"public, max-age=31536000, immutable","content-disposition":"inline","cross-origin-resource-policy":"cross-origin","access-control-allow-origin":"*","x-content-type-options":"nosniff"};
  if(cached){
    if(method==="HEAD")return new Response(null,{status:cached.status,headers:cached.headers});
    return new Response(cached.body,{status:cached.status,headers:cached.headers});
  }
  if(method==="HEAD"){
    const object=await env.MEDIA_BUCKET.head(asset.object_key);
    if(!object)return new Response("Media unavailable.",{status:404,headers:{"cache-control":"no-store"}});
    return new Response(null,{status:200,headers});
  }
  const object=await env.MEDIA_BUCKET.get(asset.object_key);
  if(!object)return new Response("Media unavailable.",{status:404,headers:{"cache-control":"no-store"}});
  const optimized=await env.IMAGES.input(object.body)
    .transform({width:1200,height:630,fit:"scale-down"})
    .output({format:"image/jpeg",quality:70,anim:false});
  const response=optimized.response({headers});
  await caches.default.put(cacheKey,response.clone());
  return response;
}
function decodeShortSharePostId(value){
  const code=String(value||"");
  if(!/^[A-Za-z0-9_-]{22}$/.test(code))return "";
  try{
    const binary=atob(code.replace(/-/g,"+").replace(/_/g,"/")+"==");
    if(binary.length!==16)return "";
    const hex=Array.from(binary,character=>character.charCodeAt(0).toString(16).padStart(2,"0")).join("");
    return hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
  }catch{return ""}
}
function decodeShortSharePlaylistToken(value){
  const code=String(value||"");
  if(!/^[A-Za-z0-9_-]{24}$/.test(code))return "";
  try{
    const binary=atob(code.replace(/-/g,"+").replace(/_/g,"/"));
    if(binary.length!==18)return "";
    const hex=Array.from(binary,character=>character.charCodeAt(0).toString(16).padStart(2,"0")).join("");
    return "plshare-"+hex;
  }catch{return ""}
}
async function handleSocialShareRoute(url,env,method,path) {
  if(method!=="GET"&&method!=="HEAD")return null;
  const match=path.match(/^\/share\/(post|community|profile|marketplace|playlist)\/([a-zA-Z0-9_-]{1,80})\/?$/);
  if(!match)return null;
  const [,kind,rawId]=match,id=decodeURIComponent(rawId);
  const fallback=()=>new Response("This GomoGie link is unavailable.",{status:404,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
  let title="",description="",image="",imageType="",video="",target="https://hellogomogie.com/";
  if(kind==="community"){
    const row=await env.DB.prepare("SELECT c.name,c.slug,c.description,c.visibility,c.cover_image_url,(SELECT COUNT(*) FROM community_members cm WHERE cm.community_id=c.id AND cm.status='active') AS member_count FROM communities c WHERE c.slug=?").bind(id).first();
    if(!row||row.visibility!=="public")return fallback();
    title=row.name+" · GomoGie Community";
    description=(row.description||"Join this GomoGie community.")+" · "+Number(row.member_count||0).toLocaleString("en")+" members";
    image=row.cover_image_url||"";
    target="https://hellogomogie.com/?community="+encodeURIComponent(row.slug);
  }else if(kind==="post"){
    if(!/^[0-9a-f-]{36}$/i.test(id))return fallback();
    const row=await env.DB.prepare("SELECT p.id,p.content,p.visibility,p.updated_at,p.created_at,u.username,COALESCE(pr.display_name,u.username) AS display_name FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id WHERE p.id=? AND p.status='published' AND p.visibility='public' AND u.status='active'").bind(id).first();
    if(!row)return fallback();
    const linked=await env.DB.prepare("SELECT c.visibility FROM community_posts cp JOIN communities c ON c.id=cp.community_id WHERE cp.post_id=? LIMIT 1").bind(id).first();
    if(linked&&linked.visibility!=="public")return fallback();
    const media=await env.DB.prepare("SELECT a.media_id,m.mime_type FROM gomogie_post_attachments a JOIN gomogie_media_assets m ON m.id=a.media_id AND m.status='ready' WHERE a.post_id=? AND a.media_type='image' AND a.media_id IS NOT NULL ORDER BY a.position ASC LIMIT 1").bind(id).first();
    const videoAsset=media?null:await env.DB.prepare("SELECT a.video_id FROM gomogie_post_attachments a JOIN gomogie_video_assets v ON v.id=a.video_id AND v.status='ready' WHERE a.post_id=? AND a.media_type='video' AND a.video_id IS NOT NULL ORDER BY a.position ASC LIMIT 1").bind(id).first();
    title=(row.display_name||row.username)+" on GomoGie";
    description=String(row.content||"").slice(0,320)||"View this post on GomoGie.";
    const mediaVersion=encodeURIComponent(row.updated_at||row.created_at||row.id);
    if(media?.media_id){image="https://share.hellogomogie.com/share/media/"+encodeURIComponent(media.media_id);imageType=media.mime_type||"";}
    else if(videoAsset?.video_id)video=videoUrl(videoAsset.video_id)+"?v="+mediaVersion;
    target="https://hellogomogie.com/#post-"+encodeURIComponent(id);
  }else if(kind==="marketplace"){
    if(!/^[0-9a-f-]{36}$/i.test(id))return fallback();
    const row=await env.DB.prepare("SELECT l.id,l.title,l.description,l.listing_type,l.price_sen,l.image_url,l.location,l.condition,l.status,l.created_at,l.ends_at,u.username AS seller_username FROM gomogie_marketplace_listings l JOIN users u ON u.id=l.seller_id WHERE l.id=? AND l.status='active' AND u.status='active'").bind(id).first();
    if(!row)return fallback();
    const bids=await env.DB.prepare("SELECT COUNT(*) AS bid_count,MAX(amount_sen) AS highest_bid FROM gomogie_marketplace_bids WHERE listing_id=?").bind(id).first();
    const type=row.listing_type==="fixed"?"Buy Now":row.listing_type==="live"?"Live Auction":"Bidding";
    const amount=Number(row.listing_type==="fixed"?row.price_sen:(bids?.highest_bid||row.price_sen));
    title=String(row.title||"Marketplace item")+" · GomoGie Marketplace";
    description=[type,"RM"+(amount/100).toLocaleString("en-MY",{minimumFractionDigits:2,maximumFractionDigits:2}),row.listing_type==="fixed"?"Available now":Number(bids?.bid_count||0)+" bids",row.description||""].filter(Boolean).join(" · ").slice(0,320);
    try{const listingImage=new URL(String(row.image_url||""),url.origin);if(["https:","http:"].includes(listingImage.protocol))image=listingImage.href}catch{}
    target="https://hellogomogie.com/?marketplace="+encodeURIComponent(row.listing_type)+"&listing="+encodeURIComponent(row.id);
  }else if(kind==="playlist"){
    if(!/^plshare-[a-f0-9]{36}$/.test(id))return fallback();
    const row=await env.DB.prepare("SELECT pp.user_id,pp.playlist_id,pp.share_token,mp.playlists_json,mp.updated_at,u.username FROM music_playlist_privacy pp JOIN music_playlists mp ON mp.user_id=pp.user_id JOIN music_playlist_ownership po ON po.playlist_id=pp.playlist_id AND po.owner_user_id=pp.user_id AND po.ownership_status='verified' JOIN users u ON u.id=pp.user_id AND u.status='active' WHERE pp.visibility='public' AND pp.share_token=?").bind(id).first();
    if(!row)return fallback();
    let items=[];try{items=JSON.parse(row.playlists_json||"[]")}catch{}
    const playlist=Array.isArray(items)?items.find(item=>item?.id===row.playlist_id):null;
    if(!playlist||typeof playlist.name!=="string")return fallback();
    const tracks=Array.isArray(playlist.tracks)?playlist.tracks:[];
    const cover=tracks.find(track=>typeof track?.art==="string"&&track.art.trim())?.art||"";
    title=String(playlist.name||"Shared playlist").slice(0,100)+" · GomoGie Music";
    description=Number(tracks.length).toLocaleString("en")+" songs · by @"+String(row.username||"GomoGie member")+" · Listen on GomoGie.";
    image=cover;
    target="https://hellogomogie.com/?page=music&playlist="+encodeURIComponent(row.share_token);
  }else if(kind==="profile"){
    const row=await env.DB.prepare("SELECT u.username,COALESCE(p.display_name,u.username) AS display_name,p.bio,p.avatar_url,p.cover_url,p.is_private FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.username=? COLLATE NOCASE AND u.status='active'").bind(id).first();
    if(!row||Number(row.is_private||0))return fallback();
    title=(row.display_name||row.username)+" on GomoGie";
    description=row.bio||"View this public GomoGie profile.";
    image=row.cover_url||row.avatar_url||"";
    target="https://hellogomogie.com/#profile-"+encodeURIComponent(row.username);
  }
  const response=socialShareHtml({title,description,image,imageType,video,target,shareUrl:url.origin+url.pathname+url.search,kind});
  if(method==="HEAD")return new Response(null,{status:response.status,headers:response.headers});
  return response;
}

async function route(request, env) {
  const url = new URL(request.url);
  const method = request.method;
  const path = url.pathname;
  const socialShareMediaResponse = await handleSocialShareMediaRoute(env,method,path);
  if (socialShareMediaResponse) return socialShareMediaResponse;
  const shortPostMatch=path.match(/^\/r\/([A-Za-z0-9_-]{22})\/?$/);
  const shortPostId=shortPostMatch?decodeShortSharePostId(shortPostMatch[1]):"";
  const shortPlaylistMatch=path.match(/^\/p\/([A-Za-z0-9_-]{24})\/?$/);
  const shortPlaylistToken=shortPlaylistMatch?decodeShortSharePlaylistToken(shortPlaylistMatch[1]):"";
  const socialSharePath=shortPostId?"/share/post/"+shortPostId:shortPlaylistToken?"/share/playlist/"+shortPlaylistToken:path;
  const socialShareResponse = await handleSocialShareRoute(url,env,method,socialSharePath);
  if (socialShareResponse) return socialShareResponse;
  const oauthResponse = await handleOAuthRoute(request, env, url, method, path);
  if (oauthResponse) return oauthResponse;
  if (path === "/v1/music/playlists/realtime" && method === "GET") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "websocket_upgrade_required" }, 426);
    if (!corsHeaders(request, env)["access-control-allow-origin"]) return json({ error: "origin_not_allowed" }, 403);
    if (!env.MESSAGE_ROOMS) return json({ error: "realtime_unavailable" }, 503);
    const roomId = env.MESSAGE_ROOMS.idFromName("public-music-playlists");
    const headers = new Headers(request.headers);
    headers.set("x-gomogie-user-id", "public-listener");
    headers.set("x-gomogie-conversation-id", "public-music-playlists");
    return env.MESSAGE_ROOMS.get(roomId).fetch(new Request(new URL("/music", request.url), request, { headers }));
  }


  const listenTogetherSocketMatch=path.match(/^\/v1\/music\/listen-together\/realtime\/([0-9a-f-]{36})$/i);
  if(listenTogetherSocketMatch&&method==="GET"){
    if(request.headers.get("Upgrade")?.toLowerCase()!=="websocket")return json({error:"websocket_upgrade_required"},426);
    if(!corsHeaders(request,env)["access-control-allow-origin"])return json({error:"origin_not_allowed"},403);
    if(!env.MESSAGE_ROOMS)return json({error:"realtime_unavailable"},503);
    const roomId=listenTogetherSocketMatch[1],ticket=url.searchParams.get("ticket")||"",now=new Date().toISOString();
    if(!text(ticket,160))return json({error:"realtime_ticket_invalid"},401);
    const ticketRow=await env.DB.prepare("DELETE FROM gomogie_music_listen_tickets WHERE token_hash=? AND room_id=? AND expires_at>? RETURNING user_id,role").bind(await oauthSha256(ticket),roomId,now).first();
    if(!ticketRow)return json({error:"realtime_ticket_expired_or_used"},401);
    const room=await env.DB.prepare("SELECT host_user_id,status,expires_at FROM gomogie_music_listen_rooms WHERE room_id=?").bind(roomId).first();
    if(!room||room.status!=="active"||room.expires_at<=now)return json({error:"room_ended"},410);
    const isHost=room.host_user_id===ticketRow.user_id;
    if((isHost&&ticketRow.role!=="host")||(!isHost&&ticketRow.role!=="listener"))return json({error:"listen_together_role_invalid"},403);
    if(!isHost){
      const friend=await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(room.host_user_id,ticketRow.user_id,ticketRow.user_id,room.host_user_id).first();
      if(!friend)return json({error:"listen_together_friends_only"},403);
    }
    const headers=new Headers(request.headers);
    headers.set("x-gomogie-room-id",roomId);headers.set("x-gomogie-user-id",ticketRow.user_id);headers.set("x-gomogie-host-user-id",room.host_user_id);headers.set("x-gomogie-room-role",ticketRow.role);
    return env.MESSAGE_ROOMS.get(env.MESSAGE_ROOMS.idFromName("listen-together-"+roomId)).fetch(new Request(new URL("/listen-together",request.url),{method:"GET",headers}));
  }

  const conferenceSocketMatch=path.match(/^\/v1\/realtime\/conferences\/([0-9a-f-]+)$/i);
  if(conferenceSocketMatch&&method==="GET"){
    if(request.headers.get("Upgrade")?.toLowerCase()!=="websocket")return json({error:"websocket_upgrade_required"},426);
    if(!corsHeaders(request,env)["access-control-allow-origin"])return json({error:"origin_not_allowed"},403);
    const ticket=url.searchParams.get("ticket")||"";if(!text(ticket,160))return json({error:"realtime_ticket_invalid"},401);
    const conferenceId=conferenceSocketMatch[1],now=new Date().toISOString();
    const row=await env.DB.prepare("DELETE FROM gomogie_conference_tickets WHERE token_hash=? AND conference_id=? AND expires_at>? RETURNING user_id").bind(await oauthSha256(ticket),conferenceId,now).first();
    if(!row)return json({error:"realtime_ticket_expired_or_used"},401);
    const participant=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,row.user_id).first();
    const guest=participant?null:await env.DB.prepare("SELECT status FROM gomogie_conference_guests WHERE conference_id=? AND guest_id=?").bind(conferenceId,row.user_id).first();
    const session=await env.DB.prepare("SELECT status,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if((!participant||!["invited","joined"].includes(participant.status))&&guest?.status!=="joined"||session?.status!=="active"||session.expires_at<=now)return json({error:"conference_forbidden"},403);
    if(!env.MESSAGE_ROOMS)return json({error:"realtime_unavailable"},503);
    const roomKey="conference-"+conferenceId,headers=new Headers(request.headers),requestId=crypto.randomUUID();
    headers.set("x-gomogie-user-id",row.user_id);headers.set("x-gomogie-conversation-id",roomKey);headers.set("x-gomogie-conference-id",conferenceId);headers.set("x-gomogie-request-id",requestId);
    try{const response=await env.MESSAGE_ROOMS.get(env.MESSAGE_ROOMS.idFromName(roomKey)).fetch(new Request(new URL("/conference",request.url),{method:request.method,headers}));
      console.info("Conference WebSocket handshake",JSON.stringify({requestId,conferenceId,origin:request.headers.get("Origin")||null,status:response.status,upgraded:!!response.webSocket}));
      return response;
    }catch(error){console.error("Conference WebSocket handshake failed",JSON.stringify({requestId,conferenceId,origin:request.headers.get("Origin")||null,error:String(error?.message||error)}));throw error}
  }

  const realtimeSocketMatch = path.match(/^\/v1\/realtime\/conversations\/([0-9a-f-]+)$/i);
  if (realtimeSocketMatch && method === "GET") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "websocket_upgrade_required" }, 426);
    if (!corsHeaders(request, env)["access-control-allow-origin"]) return json({ error: "origin_not_allowed" }, 403);
    const ticket = url.searchParams.get("ticket") || "";
    if (!text(ticket, 160)) return json({ error: "realtime_ticket_invalid" }, 401);
    const ticketHash = await oauthSha256(ticket);
    const ticketRow = await env.DB.prepare(
      "DELETE FROM gomogie_realtime_tickets WHERE token_hash=? AND conversation_id=? AND expires_at>? RETURNING user_id"
    ).bind(ticketHash, realtimeSocketMatch[1], new Date().toISOString()).first();
    if (!ticketRow) return json({ error: "realtime_ticket_expired_or_used" }, 401);
    const membership = await env.DB.prepare(
      "SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?"
    ).bind(realtimeSocketMatch[1], ticketRow.user_id).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    if (!env.MESSAGE_ROOMS) return json({ error: "realtime_unavailable" }, 503);
    const roomId = env.MESSAGE_ROOMS.idFromName(realtimeSocketMatch[1]);
    const headers = new Headers(request.headers);
    headers.set("x-gomogie-user-id", ticketRow.user_id);
    headers.set("x-gomogie-conversation-id", realtimeSocketMatch[1]);
    return env.MESSAGE_ROOMS.get(roomId).fetch(new Request(request, { headers }));
  }

  if (path === "/v1/health" && method === "GET") {
    let database = "unavailable";
    let databaseReads = "unavailable";
    let mediaStorage = env.MEDIA_BUCKET ? "unavailable" : "not_configured";
    try {
      await env.DB.prepare("SELECT 1 AS ok").first();
      database = "available";
    } catch (error) {
      console.error("GomoGie health check: D1 connection unavailable", error);
    }
    try {
      await env.DB.prepare("SELECT id FROM users LIMIT 1").first();
      databaseReads = "available";
    } catch (error) {
      console.error("GomoGie health check: D1 read query unavailable", error);
    }
    if (env.MEDIA_BUCKET) {
      try {
        await env.MEDIA_BUCKET.list({ limit: 1 });
        mediaStorage = "available";
      } catch (error) {
        console.error("GomoGie health check: R2 unavailable", error);
      }
    }
    const connected = database === "available";
    const healthy = connected && databaseReads === "available" && mediaStorage === "available";
    return json({
      status: healthy ? "ok" : "degraded",
      checks: { database, databaseReads, mediaStorage },
      checkedAt: new Date().toISOString()
    }, connected ? 200 : 503);
  }

  if (path === "/v1/link-preview" && method === "GET") {
    const requested = url.searchParams.get("url") || "";
    const validateTarget = value => {
      let target; try { target = new URL(value); } catch { return null; }
      if (!["http:","https:"].includes(target.protocol) || target.username || target.password || (target.port && !["80","443"].includes(target.port))) return null;
      const host = target.hostname.toLowerCase().replace(/\.$/, "");
      if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test") ||
          /^(127\.|10\.|192\.168\.|169\.254\.|0\.|22[4-9]\.|23[0-9]\.)/.test(host) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) ||
          host === "::1" || host.startsWith("[fc") || host.startsWith("[fd") || host.startsWith("[fe80")) return null;
      target.hash = ""; return target;
    };
    let requestedHash="";
    try { requestedHash=new URL(requested).hash; } catch {}
    let target = validateTarget(requested);
    if (!target) return json({ error: "invalid_url" }, 400);
    // Resolve legacy GomoGie deep links to the same public-only metadata used by
    // external social crawlers. This also fixes link cards for older community URLs.
    const isShareHost=target.hostname.toLowerCase()==="share.hellogomogie.com";
    if (isShareHost || ["hellogomogie.com","www.hellogomogie.com"].includes(target.hostname.toLowerCase())) {
      let sharePath=isShareHost?target.pathname:"";
      const shortPostMatch=sharePath.match(/^\/r\/([A-Za-z0-9_-]{22})\/?$/);
      const shortPostId=shortPostMatch?decodeShortSharePostId(shortPostMatch[1]):"";
      const shortPlaylistMatch=sharePath.match(/^\/p\/([A-Za-z0-9_-]{24})\/?$/);
      const shortPlaylistToken=shortPlaylistMatch?decodeShortSharePlaylistToken(shortPlaylistMatch[1]):"";
      if(shortPostId)sharePath="/share/post/"+shortPostId;
      else if(shortPlaylistToken)sharePath="/share/playlist/"+shortPlaylistToken;
      const communitySlug=target.searchParams.get("community")||"";
      const musicPlaylistToken=target.searchParams.get("page")==="music"?(target.searchParams.get("playlist")||""):"";
      const postMatch=requestedHash.match(/^#post-([0-9a-f-]{36})$/i);
      const profileMatch=requestedHash.match(/^#profile-([a-zA-Z0-9_]{3,24})$/);
      if (!sharePath && /^plshare-[a-f0-9]{36}$/.test(musicPlaylistToken)) sharePath="/share/playlist/"+encodeURIComponent(musicPlaylistToken);
      else if (!sharePath && /^[a-z0-9-]{1,80}$/i.test(communitySlug)) sharePath="/share/community/"+encodeURIComponent(communitySlug);
      else if (!sharePath && postMatch) sharePath="/share/post/"+encodeURIComponent(postMatch[1]);
      else if (!sharePath && profileMatch) sharePath="/share/profile/"+encodeURIComponent(profileMatch[1]);
      if(sharePath && /^\/share\/(post|community|profile|marketplace|playlist)\/[a-zA-Z0-9_-]{1,80}\/?$/.test(sharePath)){
        const previewUrl=new URL("https://share.hellogomogie.com"+sharePath);
        const preview=await handleSocialShareRoute(previewUrl,env,"GET",sharePath);
        if(!preview||!preview.ok)return json({error:"preview_unavailable"},404);
        const markup=await preview.text();
        const meta=key=>{
          const tag=(markup.match(/<meta\b[^>]*>/gi)||[]).find(value=>{
            const name=value.match(/\b(?:property|name)=["']([^"']+)["']/i)?.[1];
            return name?.toLowerCase()===key.toLowerCase();
          });
          return tag?.match(/\bcontent=["']([^"']*)["']/i)?.[1]||"";
        };
        const decodeMeta=value=>String(value||"").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">");
        return json({url:requested,hostname:target.hostname,title:decodeMeta(meta("og:title")).slice(0,180),description:decodeMeta(meta("og:description")).slice(0,300),image:decodeMeta(meta("og:image"))},200,{"cache-control":"no-store"});
      }
    }
    const cacheKey = new Request("https://gomogie-link-preview-cache-v3.invalid/" + encodeURIComponent(target.href));
    const cached = await caches.default.match(cacheKey);
    if (cached) return new Response(cached.body, { status: cached.status, headers: cached.headers });
    let response = null;
    for (let hop = 0; hop < 4; hop++) {
      try { response = await fetch(target.href, { redirect: "manual", headers: { accept: "text/html,application/xhtml+xml;q=0.9", "user-agent": "GomoGieLinkPreview/1.0" }, signal: AbortSignal.timeout(5000) }); }
      catch { return json({ error: "preview_unavailable" }, 502); }
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || hop === 3) return json({ error: "too_many_redirects" }, 502);
        target = validateTarget(new URL(location, target).href);
        if (!target) return json({ error: "invalid_redirect" }, 400);
        continue;
      }
      break;
    }
    const type = response?.headers.get("content-type") || "";
    if (!response?.ok || !/text\/(html|xhtml)/i.test(type)) return json({ error: "not_html" }, 415);
    const reader = response.body?.getReader();
    if (!reader) return json({ error: "empty_response" }, 502);
    const chunks = []; let total = 0;
    while (true) { const part = await reader.read(); if (part.done) break; total += part.value.byteLength; if (total > 524288) { await reader.cancel(); return json({ error: "page_too_large" }, 413); } chunks.push(part.value); }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const source = decoder.decode(bytes);
    const decode = value => String(value || "").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).trim();
    const getMeta = key => {
      const tags = source.match(/<meta\b[^>]*>/gi) || [];
      for (const tag of tags) {
        const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1];
        const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
        if (name?.toLowerCase() === key.toLowerCase() && content) return decode(content).slice(0,2000);
      }
      return "";
    };
    const title = getMeta("og:title") || getMeta("twitter:title") || decode(source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    const description = getMeta("og:description") || getMeta("description") || getMeta("twitter:description");
    let image = getMeta("og:image") || getMeta("twitter:image");
    if (image) { try { image = new URL(image, target).href; if (!/^https?:\/\//i.test(image)) image = ""; } catch { image = ""; } }
    const result = { url: target.href, hostname: target.hostname, title: title.slice(0,180), description: description.slice(0,300), image };
    const output = json(result, 200, { "cache-control": "public, max-age=3600" });
    await caches.default.put(cacheKey, output.clone());
    return output;
  }

  if (path === "/health/live" && method === "GET") {
    return json({ status: "ok", service: "gomogie-api", runtime: "cloudflare-workers" });
  }
  if (path === "/v1/news/status" && method === "GET") {
    try {
      const [sources, counts, bySource, runDiagnostics] = await Promise.all([
        env.DB.prepare("SELECT id,name,active,last_checked_at,last_error FROM gomogie_news_sources ORDER BY name,id").all(),
        env.DB.prepare("SELECT status,content_type,COUNT(*) AS total FROM gomogie_news_items GROUP BY status,content_type").all(),
        env.DB.prepare("SELECT s.id,s.name,COUNT(CASE WHEN n.status='published' THEN 1 END) AS published_count,MAX(n.published_at) AS latest_published_at,(SELECT title FROM gomogie_news_items x WHERE x.source_id=s.id AND x.status='published' ORDER BY x.published_at DESC LIMIT 1) AS latest_title FROM gomogie_news_sources s LEFT JOIN gomogie_news_items n ON n.source_id=s.id GROUP BY s.id,s.name ORDER BY published_count DESC,s.name").all(),
        env.DB.prepare("SELECT source_id,last_attempt_at,last_success_at,last_http_status,feed_item_count,accepted_count,upsert_changes,last_error FROM gomogie_news_source_runs").all()
      ]);
      const sourceState = new Map((bySource.results || []).map(row => [row.id, row]));
      const runState = new Map((runDiagnostics.results || []).map(row => [row.source_id, row]));
      return json({
        checkedAt: new Date().toISOString(),
        schedule: "*/15 * * * *",
        sources: (sources.results || []).map(row => {
          const stats = sourceState.get(row.id) || {};
          const run=runState.get(row.id)||{};
          return { id: row.id, name: row.name, active: Boolean(row.active), lastCheckedAt: row.last_checked_at, lastError: row.last_error, lastAttemptAt:run.last_attempt_at||null,lastSuccessAt:run.last_success_at||null,lastHttpStatus:run.last_http_status??null,feedItemCount:Number(run.feed_item_count||0),acceptedCount:Number(run.accepted_count||0),upsertChanges:Number(run.upsert_changes||0),runError:run.last_error||null,publishedCount: Number(stats.published_count || 0), latestPublishedAt: stats.latest_published_at || null, latestTitle: stats.latest_title || null };
        }),
        counts: counts.results || []
      });
    } catch (error) {
      return json({ error: "news_status_unavailable", message: String(error.message || error).slice(0, 240) }, 503);
    }
  }

  if (path === "/health/ready" && method === "GET") {
    try {
      await env.DB.prepare("SELECT 1 AS ready").first();
      return json({ status: "ready", database: "connected" });
    } catch {
      return json({ status: "not_ready", database: "unavailable" }, 503);
    }
  }

  if (path === "/v1/auth/register" && method === "POST") {
    if (env.ALLOW_REGISTRATION !== "true") {
      return json({ error: "registration_closed", message: "Pendaftaran awam belum dibuka." }, 403);
    }
    const input = await readJson(request);
    if (!input || !text(input.email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ||
        !text(input.username, 24) || !/^[a-zA-Z0-9_]{3,24}$/.test(input.username.trim()) ||
        typeof input.password !== "string" || input.password.length < 9 || input.password.length > 128 ||
        !text(input.displayName, 60)) {
      return json({ error: "validation_error", message: "Email, username, kata laluan (9–128 aksara) dan nama paparan diperlukan." }, 400);
    }
    const email = input.email.trim().toLowerCase();
    const username = input.username.trim().toLowerCase();
    const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ? OR username = ?").bind(email, username).first();
    if (exists) return json({ error: "account_exists", message: "Email atau username telah digunakan." }, 409);

    const admin = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind("GomoGie").first();
    const id = uuid();
    const now = new Date().toISOString();
    const hash = await passwordHash(input.password);
    try {
      const registrationStatements = [
        env.DB.prepare("INSERT INTO users (id,email,username,password_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
          .bind(id, email, username, hash, "active", now, now),
        env.DB.prepare("INSERT INTO profiles (user_id,display_name,bio,created_at,updated_at) VALUES (?,?,?,?,?)")
          .bind(id, input.displayName.trim(), "", now, now)
      ];
      if (admin && admin.id !== id) registrationStatements.push(
        env.DB.prepare("INSERT INTO follows (follower_id,following_id,status,created_at) VALUES (?,?, 'accepted', ?) ON CONFLICT(follower_id,following_id) DO UPDATE SET status='accepted'")
          .bind(id, admin.id, now)
      );
      await env.DB.batch(registrationStatements);
    } catch (error) {
      return json({ error: "registration_failed", message: "Pendaftaran gagal. Semak email dan username." }, 409);
    }
    const user = { id, email, username };
    return json({ user, profile: { user_id: id, display_name: input.displayName.trim(), bio: "" }, accessToken: await signToken(user, env, 2592000), tokenType: "Bearer", expiresIn: 2592000 }, 201);
  }

  if (path === "/v1/auth/login" && method === "POST") {
    const input = await readJson(request);
    if (!input || !text(input.login, 254) || typeof input.password !== "string" || input.password.length > 128) {
      return json({ error: "validation_error" }, 400);
    }
    const user = await env.DB.prepare("SELECT id,email,username,password_hash,status,session_version FROM users WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE")
      .bind(input.login.trim(), input.login.trim()).first();
    if (!user || user.status === "deleted" || !(await passwordVerify(input.password, user.password_hash))) {
      return json({ error: "invalid_credentials", message: "Maklumat log masuk tidak tepat." }, 401);
    }
    let accountRestored = false;
    if (user.status === "deactivated" || user.status === "pending_deletion") {
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET status='active',updated_at=? WHERE id=?").bind(new Date().toISOString(), user.id),
        env.DB.prepare("UPDATE gomogie_account_deletion_requests SET status='cancelled' WHERE user_id=? AND status='pending'").bind(user.id)
      ]);
      accountRestored = true;
    } else if (user.status !== "active") {
      return json({ error: "account_unavailable", message: "Akaun ini tidak tersedia." }, 403);
    }
    // Keep the designated admin relationship authoritative for every active account.
    // This also repairs legacy accounts that were reactivated or previously unfollowed.
    const admin = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind("GomoGie").first();
    if (admin && admin.id !== user.id) {
      await env.DB.prepare("INSERT INTO follows (follower_id,following_id,status,created_at) VALUES (?,?, 'accepted', ?) ON CONFLICT(follower_id,following_id) DO UPDATE SET status='accepted'")
        .bind(user.id, admin.id, new Date().toISOString()).run();
    }
    return json({ user: { id: user.id, email: user.email, username: user.username }, accessToken: await signToken(user, env, 2592000), tokenType: "Bearer", expiresIn: 2592000, accountRestored });
  }

  const publicCommentsRead = method === "GET" && /^\/v1\/posts\/[0-9a-f-]+\/comments$/i.test(path);
  const publicPostRead = method === "GET" && /^\/v1\/posts\/[0-9a-f-]+$/i.test(path);
  const publicMarketplaceListRead = method === "GET" && path === "/v1/marketplace" && url.searchParams.get("mine") !== "1";
  const publicMarketplaceDetailRead = method === "GET" && /^\/v1\/marketplace\/[0-9a-f-]+$/i.test(path);
  const publicCommunityRead = method === "GET" && (path === "/v1/communities" || /^\/v1\/communities\/[a-z0-9-]+(?:\/(posts|rules|events))?$/i.test(path));
  const optionalCommentsAuth = publicCommentsRead && !!request.headers.get("Authorization");
  const publicMediaRead = method === "GET" && /^\/v1\/media\/[0-9a-f-]+$/i.test(path);
  const publicVideoRead = method === "GET" && /^\/v1\/videos\/[0-9a-f-]+$/i.test(path);
  const followingFeedRequest = path === "/v1/feed" && url.searchParams.get("scope") === "following";
  const optionalFeedAuth = path === "/v1/feed" && !followingFeedRequest && !!request.headers.get("Authorization");
  const optionalNewsAuth = path === "/v1/news" && !!request.headers.get("Authorization");
  const optionalCommunityAuth = publicCommunityRead && !!request.headers.get("Authorization");
  const newsPreferencesRequest = path === "/v1/news/preferences";
  async function communityPostAccess(postId,userId){
    const linked=await env.DB.prepare("SELECT c.visibility,c.owner_id,cm.status membership_status FROM community_posts cp JOIN communities c ON c.id=cp.community_id LEFT JOIN community_members cm ON cm.community_id=c.id AND cm.user_id=? WHERE cp.post_id=? LIMIT 1").bind(userId||"",postId).first();
    if(!linked)return null;
    return linked.visibility==="public"||linked.owner_id===userId||linked.membership_status==="active";
  }
  const communityRequest = path === "/v1/communities" || path.startsWith("/v1/communities/");
  const publicRelationshipRead = method === "GET" && /^\/v1\/users\/[a-zA-Z0-9_]{3,24}\/(relationships|followers|following)$/.test(path);
  const publicProfileRead = method === "GET" && /^\/v1\/users\/[a-zA-Z0-9_]{3,24}\/(profile|mentions)$/.test(path);
  const optionalProfileAuth = publicProfileRead && !!request.headers.get("Authorization");
  const musicPlaylistVisibilityRequest = method === "PATCH" && /^\/v1\/music\/playlists\/[a-zA-Z0-9_-]{1,80}\/visibility$/.test(path);
  const musicPlaylistRegistrationRequest = method === "POST" && path === "/v1/music/playlists/register";
  const globalSearchRequest = method === "GET" && path === "/v1/search";
  const optionalMarketplaceAuth = (publicMarketplaceListRead || publicMarketplaceDetailRead) && !!request.headers.get("Authorization");
  const optionalPostAuth = publicPostRead && !!request.headers.get("Authorization");
  // Public GET routes may inspect a supplied session for personalised fields, but an expired/invalid optional token must never turn public content into a login wall.
  const optionalAuthRequest = optionalProfileAuth || optionalCommentsAuth || optionalMarketplaceAuth || optionalPostAuth || optionalFeedAuth || optionalNewsAuth || optionalCommunityAuth;
  const listenTogetherRealtimeRequest=/^\/v1\/music\/listen-together\/realtime\/[0-9a-f-]{36}$/i.test(path)&&method==="GET";
  const conferenceGuestJoinMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/guest-join$/i);
  const conferenceGuestScopedMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/(guest-session|guest-realtime-ticket|guest-turn-credentials|guest-messages|guest-leave)$/i);
  const needsAuth = globalSearchRequest || (!listenTogetherRealtimeRequest && !publicRelationshipRead && !publicProfileRead && !publicPostRead && !publicCommunityRead && !publicMarketplaceListRead && !publicMarketplaceDetailRead && (communityRequest || musicPlaylistVisibilityRequest || musicPlaylistRegistrationRequest || newsPreferencesRequest || followingFeedRequest || path === "/v1/auth/me" || (path === "/v1/auth/remember" && method === "POST") || ((path.startsWith("/v1/posts") && !publicCommentsRead) || path.startsWith("/v1/saved") || path.startsWith("/v1/marketplace")) || (path.startsWith("/v1/media") && !publicMediaRead) || (path.startsWith("/v1/videos") && !publicVideoRead) || path.startsWith("/v1/stories") || path.startsWith("/v1/developer/") || path.startsWith("/v1/analytics/") || path.startsWith("/v1/users/") || path.startsWith("/v1/account/") || path.startsWith("/v1/notifications") || (path.startsWith("/v1/push/") && !(path === "/v1/push/public-key" && method === "GET")) || path.startsWith("/v1/conversations") || (path.startsWith("/v1/conferences")&&!conferenceGuestJoinMatch&&!conferenceGuestScopedMatch) || path === "/v1/realtime/turn-credentials" || path.startsWith("/v1/message-files") || path === "/v1/music/playlists" || path.startsWith("/v1/music/listen-together/") || path === "/v1/friends" || path === "/v1/friend-requests" || path.startsWith("/v1/friend-requests/") || path === "/v1/message-requests"));
  const authDiagnostic = {};
  const auth = needsAuth || optionalAuthRequest ? await authenticate(request, env, authDiagnostic) : null;
  if (needsAuth && !auth) {
    const unavailable = authDiagnostic.reason === "jwt_secret_unavailable" || authDiagnostic.reason === "auth_service_unavailable";
    return json({
      error: unavailable ? "auth_service_unavailable" : "unauthorized",
      code: authDiagnostic.reason || "authentication_failed",
      message: unavailable
        ? "Sign-in verification is temporarily unavailable. Your saved session has been preserved; please retry."
        : "Your session could not be verified. Please sign in again."
    }, unavailable ? 503 : 401);
  }
  const conferenceRealtimeDiagnosticsMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/realtime-diagnostics$/i);
  if(conferenceRealtimeDiagnosticsMatch&&method==="POST"&&auth){
    const conferenceId=conferenceRealtimeDiagnosticsMatch[1],input=await readJson(request,2048),ticket=typeof input?.ticket==="string"?input.ticket:"",now=new Date().toISOString();
    const ticketRow=text(ticket,160)?await env.DB.prepare("SELECT user_id,expires_at FROM gomogie_conference_tickets WHERE token_hash=? AND conference_id=? AND expires_at>?").bind(await oauthSha256(ticket),conferenceId,now).first():null;
    const participant=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,auth.sub).first();
    const session=await env.DB.prepare("SELECT status,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    const origin=request.headers.get("Origin")||"";
    return json({origin:origin||null,originAllowed:!!corsHeaders(request,env)["access-control-allow-origin"],messageRoomsAvailable:!!env.MESSAGE_ROOMS,ticketValid:!!ticketRow&&ticketRow.user_id===auth.sub,participantStatus:participant?.status||"missing",sessionStatus:session?.status||"missing",sessionActive:!!session&&session.status==="active"&&session.expires_at>now,ticketExpiresAt:ticketRow?.expires_at||null});
  }

  const listenTogetherRoomMatch=path.match(/^\/v1\/music\/listen-together\/rooms(?:\/([0-9a-f-]{36}|current))?(?:\/(join|ticket|end|invitations))?$/i);
  if(listenTogetherRoomMatch){
    if(!auth)return json({error:"unauthorized"},401);
    const roomId=listenTogetherRoomMatch[1]||"",action=listenTogetherRoomMatch[2]||"";
    if(roomId==="current"){
      if(method!=="GET"||action)return json({error:"method_not_allowed"},405);
      const now=new Date().toISOString();
      const active=await env.DB.prepare("SELECT * FROM gomogie_music_listen_rooms WHERE host_user_id=? AND status='active' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(auth.sub,now).first();
      if(!active)return json({room:null,role:null});
      let tracks=[];try{tracks=JSON.parse(active.tracks_json||"[]")}catch{}
      const token=oauthRandom(32),ticketExpiresAt=new Date(Date.now()+5*60*1000).toISOString();
      await env.DB.prepare("INSERT INTO gomogie_music_listen_tickets (token_hash,room_id,user_id,role,expires_at,created_at) VALUES (?,?,?,'host',?,?)").bind(await oauthSha256(token),active.room_id,auth.sub,ticketExpiresAt,now).run();
      return json({room:{id:active.room_id,hostUserId:active.host_user_id,playlistId:active.playlist_id,playlistName:active.playlist_name,tracks,currentTrackId:active.current_track_id,currentTrackIndex:active.current_track_index,playbackState:active.playback_state,positionSeconds:active.position_seconds,serverUpdatedAt:active.server_updated_at,revision:active.revision,status:active.status,expiresAt:active.expires_at},role:"host",ticket:token});
    }
    if(method==="POST"&&!roomId&&!action){
      const input=await readJson(request,4096),requestedPlaylistId=typeof input?.playlistId==="string"?input.playlistId.trim():"",shareToken=typeof input?.shareToken==="string"?input.shareToken.trim():"";
      if(shareToken&&!/^plshare-[a-f0-9]{36}$/.test(shareToken))return json({error:"invalid_playlist_share",message:"This public playlist link is invalid."},400);
      if(!shareToken&&!/^[a-zA-Z0-9_-]{1,80}$/.test(requestedPlaylistId))return json({error:"playlist_required",message:"Choose a saved playlist to start Listen Together."},400);
      let playlistId=requestedPlaylistId,playlist=null;
      if(shareToken){
        const shared=await env.DB.prepare("SELECT pp.user_id,pp.playlist_id,mp.playlists_json FROM music_playlist_privacy pp JOIN music_playlists mp ON mp.user_id=pp.user_id JOIN music_playlist_ownership po ON po.playlist_id=pp.playlist_id AND po.owner_user_id=pp.user_id AND po.ownership_status='verified' WHERE pp.visibility='public' AND pp.share_token=?").bind(shareToken).first();
        if(!shared)return json({error:"public_playlist_unavailable",message:"This playlist is no longer Public or is unavailable."},403);
        playlistId=shared.playlist_id;
        let sharedPlaylists=[];try{sharedPlaylists=JSON.parse(shared.playlists_json||"[]")}catch{}
        playlist=Array.isArray(sharedPlaylists)?sharedPlaylists.find(item=>item?.id===playlistId):null;
      }else{
        const ownership=await env.DB.prepare("SELECT 1 AS ok FROM music_playlist_ownership po JOIN music_playlist_privacy pp ON pp.playlist_id=po.playlist_id AND pp.user_id=po.owner_user_id WHERE po.playlist_id=? AND po.owner_user_id=? AND po.ownership_status='verified'").bind(playlistId,auth.sub).first();
        if(!ownership)return json({error:"playlist_owner_mismatch"},403);
        const stored=await env.DB.prepare("SELECT playlists_json FROM music_playlists WHERE user_id=?").bind(auth.sub).first();
        let playlists=[];try{playlists=JSON.parse(stored?.playlists_json||"[]")}catch{}
        playlist=Array.isArray(playlists)?playlists.find(item=>item?.id===playlistId):null;
      }
      const activeRoom=await env.DB.prepare("SELECT room_id FROM gomogie_music_listen_rooms WHERE host_user_id=? AND status='active' AND expires_at>? LIMIT 1").bind(auth.sub,new Date().toISOString()).first();
      if(activeRoom)return json({error:"listen_together_room_already_active",message:"End your current Listen Together room before starting another."},409);
      if(!playlist||!Array.isArray(playlist.tracks)||!playlist.tracks.length)return json({error:"playlist_empty",message:"This playlist has no playable tracks."},400);
      const tracks=playlist.tracks.slice(0,100).map(track=>({id:String(track.id||"").slice(0,200),title:String(track.title||"").slice(0,200),artist:String(track.artist||"").slice(0,160),stream:typeof track.stream==="string"?track.stream:"",videoId:typeof track.videoId==="string"?track.videoId:"",art:typeof track.art==="string"?track.art:"",source:typeof track.source==="string"?track.source:"",license:typeof track.license==="string"?track.license:"",duration:Number.isFinite(Number(track.duration))?Math.max(0,Math.min(86400,Number(track.duration))):0,mediaType:track.mediaType==="video"?"video":"audio"})).filter(track=>track.id&&track.title);
      if(!tracks.length)return json({error:"playlist_unplayable"},400);
      const requestedTrackId=typeof input.currentTrackId==="string"?input.currentTrackId:"";
      const foundIndex=tracks.findIndex(track=>track.id===requestedTrackId),currentTrackIndex=foundIndex>=0?foundIndex:0;
      const roomId=uuid(),now=new Date().toISOString(),nowMs=Date.now(),expiresAt=new Date(nowMs+6*60*60*1000).toISOString();
      const playbackState=input.playbackState==="playing"?"playing":"paused";
      const requestedPosition=Number(input.positionSeconds);
      const positionSeconds=Number.isFinite(requestedPosition)?Math.max(0,Math.min(tracks[currentTrackIndex].duration||86400,requestedPosition)):0;
      const token=oauthRandom(32),ticketExpiry=new Date(nowMs+5*60*1000).toISOString();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO gomogie_music_listen_rooms (room_id,host_user_id,playlist_id,playlist_name,tracks_json,current_track_id,current_track_index,playback_state,position_seconds,server_updated_at,revision,status,created_at,updated_at,expires_at,ended_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,'active',?,?,?,NULL)").bind(roomId,auth.sub,playlistId,String(playlist.name||"Music playlist").slice(0,60),JSON.stringify(tracks),tracks[currentTrackIndex].id,currentTrackIndex,playbackState,positionSeconds,nowMs,now,now,expiresAt),
        env.DB.prepare("INSERT INTO gomogie_music_listen_tickets (token_hash,room_id,user_id,role,expires_at,created_at) VALUES (?,?,?,'host',?,?)").bind(await oauthSha256(token),roomId,auth.sub,ticketExpiry,now)
      ]);
      return json({created:true,room:{id:roomId,hostUserId:auth.sub,playlistId,playlistName:String(playlist.name||"Music playlist").slice(0,60),tracks,currentTrackId:tracks[currentTrackIndex].id,currentTrackIndex,playbackState,positionSeconds,serverUpdatedAt:nowMs,revision:1,status:"active",expiresAt},ticket:token,websocketUrl:"/v1/music/listen-together/realtime/"+roomId+"?ticket="+encodeURIComponent(token)},201);
    }
    if(!roomId)return json({error:"room_not_found"},404);
    if(action==="invitations"&&method==="GET"){
      const room=await env.DB.prepare("SELECT room_id,host_user_id,status,expires_at FROM gomogie_music_listen_rooms WHERE room_id=?").bind(roomId).first();
      if(!room)return json({error:"room_not_found"},404);
      if(room.host_user_id!==auth.sub)return json({error:"listen_together_host_only",message:"Only the room host can view sent invitations."},403);
      if(room.status!=="active"||room.expires_at<=new Date().toISOString())return json({error:"room_ended"},410);
      const rows=await env.DB.prepare("SELECT n.recipient_id AS userId,u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl,MAX(n.created_at) AS invitedAt FROM notifications n JOIN users u ON u.id=n.recipient_id LEFT JOIN profiles p ON p.user_id=u.id WHERE n.actor_id=? AND n.entity_id=? AND n.type='listen_together_invite' GROUP BY n.recipient_id,u.username,p.display_name,p.avatar_url ORDER BY invitedAt DESC LIMIT 50").bind(auth.sub,roomId).all();
      return json({items:rows.results||[],roomId});
    }
    if(action==="invitations"&&method==="POST"){
      const room=await env.DB.prepare("SELECT room_id,host_user_id,playlist_name,status,expires_at FROM gomogie_music_listen_rooms WHERE room_id=?").bind(roomId).first();
      if(!room)return json({error:"room_not_found"},404);
      if(room.host_user_id!==auth.sub)return json({error:"listen_together_host_only",message:"Only the room host can invite Friends."},403);
      if(room.status!=="active"||room.expires_at<=new Date().toISOString())return json({error:"room_ended"},410);
      const input=await readJson(request,8192),requested=Array.isArray(input?.userIds)?input.userIds:[];
      const userIds=[...new Set(requested.filter(id=>typeof id==="string"&&id.length<=80&&id!==auth.sub))].slice(0,50);
      if(!userIds.length)return json({error:"invitees_required",message:"Select at least one Friend to invite."},400);
      const placeholders=userIds.map(()=>"?").join(",");
      const friends=await env.DB.prepare("SELECT u.id,u.username,COALESCE(p.display_name,u.username) AS display_name FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.status='active' AND u.id IN ("+placeholders+") AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=u.id) OR (fr.requester_id=u.id AND fr.recipient_id=?)))").bind(...userIds,auth.sub,auth.sub).all();
      const invitees=friends.results||[];
      if(!invitees.length)return json({error:"no_eligible_friends",message:"Only your accepted Friends can receive this invitation."},403);
      const now=new Date().toISOString(),sent=[];
      for(const person of invitees){
        const notificationId=uuid();
        const inserted=await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) SELECT ?,?,?, 'listen_together_invite',?,0,? WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE recipient_id=? AND actor_id=? AND type='listen_together_invite' AND entity_id=? AND created_at>?)").bind(notificationId,person.id,auth.sub,roomId,now,person.id,auth.sub,roomId,new Date(Date.now()-10*60*1000).toISOString()).run();
        if(Number(inserted.meta?.changes||0)>0){
          try{await notifyPushDevices(env,person.id,{id:notificationId,type:"listen_together_invite",actorId:auth.sub,entityId:roomId,preview:"Join "+String(room.playlist_name||"a shared playlist").slice(0,60)+" on GomoGie Music.",ttl:21600,urgency:"high",url:"https://hellogomogie.com/?gomogieNotification=listen_together_invite&entity="+encodeURIComponent(roomId)})}
          catch(error){console.warn("Listen Together invitation push deferred",person.id,error?.name||"push_failed")}
          sent.push({userId:person.id,username:person.username,displayName:person.display_name});
        }
      }
      return json({sent,skipped:invitees.length-sent.length,roomId,message:sent.length?"Invitations sent.":"These Friends have already received an invitation recently."},200);
    }
    const room=await env.DB.prepare("SELECT * FROM gomogie_music_listen_rooms WHERE room_id=?").bind(roomId).first();
    if(!room)return json({error:"room_not_found"},404);
    if(action==="end"&&method==="POST"){
      if(room.host_user_id!==auth.sub)return json({error:"listen_together_host_only"},403);
      if(room.status==="active"){
        const now=new Date().toISOString();
        await env.DB.prepare("UPDATE gomogie_music_listen_rooms SET status='ended',ended_at=?,updated_at=? WHERE room_id=? AND host_user_id=? AND status='active'").bind(now,now,roomId,auth.sub).run();
        if(env.MESSAGE_ROOMS){try{await env.MESSAGE_ROOMS.get(env.MESSAGE_ROOMS.idFromName("listen-together-"+roomId)).fetch(new Request("https://room.internal/listen-together/end",{method:"POST",headers:{"x-gomogie-room-id":roomId}}))}catch(error){console.warn("Listen Together room close broadcast failed",roomId,error?.name||"unknown")}}
      }
      return json({ended:true,roomId});
    }
    const isHost=room.host_user_id===auth.sub;
    const friendship=isHost?{ok:1}:await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(room.host_user_id,auth.sub,auth.sub,room.host_user_id).first();
    if(!friendship)return json({error:"listen_together_friends_only",message:"Only accepted Friends of the host can join this room."},403);
    if(room.status!=="active"||room.expires_at<=new Date().toISOString())return json({error:"room_ended"},410);
    if(method==="GET"&&!action){
      let tracks=[];try{tracks=JSON.parse(room.tracks_json||"[]")}catch{}
      const host=await env.DB.prepare("SELECT u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(room.host_user_id).first();
      return json({room:{id:room.room_id,hostUserId:room.host_user_id,host:host?{username:host.username,displayName:host.displayName,avatarUrl:host.avatarUrl||""}:null,playlistId:room.playlist_id,playlistName:room.playlist_name,tracks,currentTrackId:room.current_track_id,currentTrackIndex:room.current_track_index,playbackState:room.playback_state,positionSeconds:room.position_seconds,serverUpdatedAt:room.server_updated_at,revision:room.revision,status:room.status,expiresAt:room.expires_at},role:isHost?"host":"listener",onlineCount:0});
    }
    if((action==="join"||action==="ticket")&&method==="POST"){
      const token=oauthRandom(32),now=new Date().toISOString(),expiresAt=new Date(Date.now()+5*60*1000).toISOString();
      await env.DB.prepare("INSERT INTO gomogie_music_listen_tickets (token_hash,room_id,user_id,role,expires_at,created_at) VALUES (?,?,?,?,?,?)").bind(await oauthSha256(token),roomId,auth.sub,isHost?"host":"listener",expiresAt,now).run();
      return json({ticket:token,role:isHost?"host":"listener",websocketUrl:"/v1/music/listen-together/realtime/"+roomId+"?ticket="+encodeURIComponent(token)});
    }
    return json({error:"method_not_allowed"},405);
  }

  const conferenceGuestInviteMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/guest-invite$/i);
  if(auth&&conferenceGuestInviteMatch&&method==="POST"){
    const conferenceId=conferenceGuestInviteMatch[1],now=new Date().toISOString();
    const session=await env.DB.prepare("SELECT initiator_id,status,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if(!session||session.status!=="active"||session.expires_at<=now)return json({error:"conference_not_found"},404);
    if(session.initiator_id!==auth.sub)return json({error:"conference_invite_forbidden"},403);
    const token=oauthRandom(32),inviteId=uuid(),expiresAt=session.expires_at;
    await env.DB.prepare("INSERT INTO gomogie_conference_guest_invites (invite_id,conference_id,token_hash,created_by,created_at,expires_at,max_uses,use_count) VALUES (?,?,?,?,?,?,5,0)").bind(inviteId,conferenceId,await oauthSha256(token),auth.sub,now,expiresAt).run();
    return json({invite:{inviteId,expiresAt,maxUses:5},guestUrl:"https://hellogomogie.com/conference.html?meeting="+encodeURIComponent(conferenceId)+"&guest="+encodeURIComponent(token)},201);
  }
  if(conferenceGuestJoinMatch&&method==="POST"){
    const conferenceId=conferenceGuestJoinMatch[1],input=await readJson(request,2048),token=typeof input?.inviteToken==="string"?input.inviteToken:"",displayName=typeof input?.displayName==="string"?input.displayName.trim().replace(/\s+/g," "):"";
    if(!text(token,160)||!displayName||displayName.length>48||/[<>\u0000-\u001f]/.test(displayName))return json({error:"invalid_guest_join"},400);
    const now=new Date().toISOString(),inviteHash=await oauthSha256(token);
    const invite=await env.DB.prepare("SELECT invite_id,expires_at,max_uses,use_count FROM gomogie_conference_guest_invites WHERE conference_id=? AND token_hash=? AND revoked_at IS NULL AND expires_at>?").bind(conferenceId,inviteHash,now).first();
    const session=await env.DB.prepare("SELECT status,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if(!invite||!session||session.status!=="active"||session.expires_at<=now)return json({error:"guest_invite_invalid_or_expired"},404);
    const count=await env.DB.prepare("SELECT (SELECT COUNT(*) FROM gomogie_group_call_participants WHERE call_id=? AND status IN ('invited','joined'))+(SELECT COUNT(*) FROM gomogie_conference_guests WHERE conference_id=? AND status='joined') AS count").bind(conferenceId,conferenceId).first();
    if(Number(count?.count||0)>=6)return json({error:"conference_participant_limit",maxParticipants:6},409);
    if(Number(invite.use_count||0)>=Number(invite.max_uses||0))return json({error:"guest_invite_limit_reached"},409);
    const guestId="guest-"+uuid(),sessionToken=oauthRandom(32),sessionHash=await oauthSha256(sessionToken);
    const results=await env.DB.batch([
      env.DB.prepare("UPDATE gomogie_conference_guest_invites SET use_count=use_count+1 WHERE invite_id=? AND revoked_at IS NULL AND expires_at>? AND use_count<max_uses").bind(invite.invite_id,now),
      env.DB.prepare("INSERT INTO gomogie_conference_guests (guest_id,conference_id,invite_id,display_name,session_token_hash,status,joined_at,left_at,last_seen_at) SELECT ?,?,?,?,?, 'joined',?,NULL,? WHERE (SELECT COUNT(*) FROM gomogie_group_call_participants WHERE call_id=? AND status IN ('invited','joined'))+(SELECT COUNT(*) FROM gomogie_conference_guests WHERE conference_id=? AND status='joined')<6").bind(guestId,conferenceId,invite.invite_id,displayName,sessionHash,now,now,conferenceId,conferenceId)
    ]);
    if(!Number(results?.[0]?.meta?.changes||0)||!Number(results?.[1]?.meta?.changes||0))return json({error:"conference_participant_limit_or_invite_exhausted"},409);
    return json({joined:true,conferenceId,guest:{guestId,displayName,status:"joined"},sessionToken,expiresAt:session.expires_at},201);
  }
  if(conferenceGuestScopedMatch){
    const conferenceId=conferenceGuestScopedMatch[1],action=conferenceGuestScopedMatch[2],bearer=(request.headers.get("Authorization")||"").match(/^Bearer\s+(.+)$/i)?.[1]||"";
    const guest=text(bearer,160)?await env.DB.prepare("SELECT guest_id AS guestId,display_name AS displayName,status,expires_at FROM gomogie_conference_guests g JOIN gomogie_conference_sessions s ON s.conference_id=g.conference_id WHERE g.conference_id=? AND g.session_token_hash=? AND g.status='joined' AND s.status='active' AND s.expires_at>?").bind(conferenceId,await oauthSha256(bearer),new Date().toISOString()).first():null;
    if(!guest)return json({error:"guest_session_invalid_or_expired"},401);
    const now=new Date().toISOString();
    await env.DB.prepare("UPDATE gomogie_conference_guests SET last_seen_at=? WHERE guest_id=?").bind(now,guest.guestId).run();
    if(action==="guest-session"&&method==="GET"){
      const session=await env.DB.prepare("SELECT conference_id AS conferenceId,initiator_id AS initiatorId,media_type AS mediaType,status,expires_at AS expiresAt FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
      const accounts=await env.DB.prepare("SELECT p.user_id AS userId,p.status,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM gomogie_group_call_participants p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=u.id WHERE p.call_id=? AND p.status IN ('invited','joined')").bind(conferenceId).all();
      const guests=await env.DB.prepare("SELECT guest_id AS userId,display_name AS displayName,'Guest' AS username,NULL AS avatarUrl,status FROM gomogie_conference_guests WHERE conference_id=? AND status='joined'").bind(conferenceId).all();
      return json({session,guest:{userId:guest.guestId,displayName:guest.displayName,status:guest.status},participants:[...(accounts.results||[]),...(guests.results||[])]});
    }
    if(action==="guest-leave"&&method==="POST"){
      await env.DB.prepare("UPDATE gomogie_conference_guests SET status='left',left_at=? WHERE guest_id=? AND conference_id=? AND status='joined'").bind(now,guest.guestId,conferenceId).run();
      const room=env.MESSAGE_ROOMS?.get(env.MESSAGE_ROOMS.idFromName("conference-"+conferenceId));
      if(room)await room.fetch(new Request("https://room.internal/broadcast",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"group.call.leave",conversationId:"conference-"+conferenceId,conferenceId,userId:guest.guestId})}));
      return json({updated:true,status:"left"});
    }
    if(action==="guest-realtime-ticket"&&method==="POST"){
      const ticket=oauthRandom(32),expiresAt=new Date(Date.now()+60000).toISOString();
      await env.DB.prepare("INSERT INTO gomogie_conference_tickets (token_hash,conference_id,user_id,expires_at,created_at) VALUES (?,?,?,?,?)").bind(await oauthSha256(ticket),conferenceId,guest.guestId,expiresAt,now).run();
      return json({ticket,expiresAt,expiresIn:60},201);
    }
    if(action==="guest-turn-credentials"&&method==="POST"){
      const turnKeyId=env.REALTIME_TURN_TOKEN_ID||"",turnApiToken=env.REALTIME_TURN_TOKEN_SECRET||"";
      if(!turnKeyId||!turnApiToken)return json({error:"turn_not_configured"},503);
      try{
        const response=await fetch("https://rtc.live.cloudflare.com/v1/turn/keys/"+encodeURIComponent(turnKeyId)+"/credentials/generate-ice-servers",{method:"POST",headers:{authorization:"Bearer "+turnApiToken,"content-type":"application/json"},body:JSON.stringify({ttl:14400}),signal:AbortSignal.timeout(8000)});
        if(!response.ok)return json({error:"turn_credentials_unavailable"},503);
        const payload=await response.json(),iceServers=Array.isArray(payload?.iceServers)?payload.iceServers.filter(server=>server&&server.urls&&server.username&&server.credential):[];
        if(!iceServers.some(server=>(Array.isArray(server.urls)?server.urls:[server.urls]).some(value=>typeof value==="string"&&/^turns?:/i.test(value))))return json({error:"turn_response_invalid"},502);
        return json({iceServers,expiresIn:14400});
      }catch{return json({error:"turn_credentials_unavailable"},503)}
    }
    if(action==="guest-messages"&&(method==="GET"||method==="POST")){
      if(method==="GET"){
        const rows=await env.DB.prepare("SELECT m.message_id AS messageId,m.guest_id AS senderId,m.body,m.created_at AS createdAt,g.display_name AS displayName,'Guest' AS username,NULL AS avatarUrl FROM gomogie_conference_guest_messages m JOIN gomogie_conference_guests g ON g.guest_id=m.guest_id WHERE m.conference_id=? UNION ALL SELECT m.message_id AS messageId,m.sender_id AS senderId,m.body,m.created_at AS createdAt,COALESCE(p.display_name,u.username) AS displayName,u.username,p.avatar_url AS avatarUrl FROM gomogie_conference_messages m JOIN users u ON u.id=m.sender_id LEFT JOIN profiles p ON p.user_id=u.id WHERE m.conference_id=? ORDER BY createdAt ASC LIMIT 100").bind(conferenceId,conferenceId).all();
        return json({items:rows.results||[]});
      }
      const input=await readJson(request,8192),body=typeof input?.body==="string"?input.body.trim():"";
      if(!body||body.length>4000)return json({error:"invalid_conference_message"},400);
      const messageId=uuid(),createdAt=now;
      await env.DB.prepare("INSERT INTO gomogie_conference_guest_messages (message_id,conference_id,guest_id,body,created_at) VALUES (?,?,?,?,?)").bind(messageId,conferenceId,guest.guestId,body,createdAt).run();
      const room=env.MESSAGE_ROOMS?.get(env.MESSAGE_ROOMS.idFromName("conference-"+conferenceId));
      if(room)await room.fetch(new Request("https://room.internal/broadcast",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"conference.chat.message",conversationId:"conference-"+conferenceId,conferenceId,messageId,senderId:guest.guestId,body,createdAt,displayName:guest.displayName})}));
      return json({message:{messageId,conferenceId,senderId:guest.guestId,body,createdAt,displayName:guest.displayName,username:"Guest"},delivered:true},201);
    }
  }

  const viewerId=auth?.sub||"";
  if (path === "/v1/realtime/turn-credentials" && method === "POST" && auth) {
    const turnKeyId = env.REALTIME_TURN_TOKEN_ID || "";
    const turnApiToken = env.REALTIME_TURN_TOKEN_SECRET || "";
    if (!turnKeyId || !turnApiToken) return json({ error: "turn_not_configured" }, 503);
    try {
      const response = await fetch("https://rtc.live.cloudflare.com/v1/turn/keys/" + encodeURIComponent(turnKeyId) + "/credentials/generate-ice-servers", {
        method: "POST",
        headers: { authorization: "Bearer " + turnApiToken, "content-type": "application/json" },
        body: JSON.stringify({ ttl: 14400 }),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return json({ error: "turn_credentials_unavailable" }, 503);
      const payload = await response.json();
      const iceServers = Array.isArray(payload?.iceServers) ? payload.iceServers.map(server => {
        if (!server || (typeof server.urls !== "string" && !Array.isArray(server.urls)) ||
            (server.username && typeof server.username !== "string") ||
            (server.credential && typeof server.credential !== "string")) return null;
        const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
          .filter(value => typeof value === "string" && !/:53(?:\?|$)/.test(value));
        if (!urls.length) return null;
        return { urls, ...(server.username ? { username: server.username } : {}), ...(server.credential ? { credential: server.credential } : {}) };
      }).filter(Boolean) : [];
      // TURN is the required relay capability; STUN is optional. Accept both
      // TURN and secure TURNS URLs, case-insensitively, from Cloudflare's ICE response.
      const hasTurn = iceServers.some(server => (Array.isArray(server.urls) ? server.urls : [server.urls]).some(value => typeof value === "string" && /^turns?:/i.test(value)));
      if (!hasTurn) return json({ error: "turn_response_invalid" }, 502);
      return json({ iceServers, expiresIn: 14400 });
    } catch (error) {
      console.warn("Cloudflare TURN credentials request failed", error?.name || "unknown");
      return json({ error: "turn_credentials_unavailable" }, 503);
    }
  }

  const conferenceStandaloneCreate=path==="/v1/conferences/instant"&&method==="POST";
  const conferenceMessagesMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/messages$/i);
  if(auth&&conferenceStandaloneCreate){
    const input=await readJson(request,2048),mediaType=input?.mediaType==="audio"?"audio":"video";
    const conferenceId=uuid(),sourceCallId="standalone-"+uuid(),roomKey="conference-"+conferenceId;
    const now=new Date().toISOString(),expiresAt=new Date(Date.now()+86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO gomogie_conference_sessions (conference_id,source_call_id,source_conversation_id,initiator_id,media_type,status,started_at,expires_at,ended_at) VALUES (?,?,?,?,?,'active',?,?,NULL)").bind(conferenceId,sourceCallId,"conference:"+conferenceId,auth.sub,mediaType,now,expiresAt),
      env.DB.prepare("INSERT INTO gomogie_group_calls (call_id,conversation_id,initiator_id,media_type,status,started_at,expires_at,ended_at) VALUES (?,?,?,?,'active',?,?,NULL)").bind(conferenceId,roomKey,auth.sub,mediaType,now,expiresAt),
      env.DB.prepare("INSERT INTO gomogie_group_call_participants (call_id,user_id,status,invited_at,joined_at,left_at) VALUES (?,?,'joined',?,?,NULL)").bind(conferenceId,auth.sub,now,now)
    ]);
    const host=await env.DB.prepare("SELECT u.id AS userId,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles pr ON pr.user_id=u.id WHERE u.id=?").bind(auth.sub).first();
    return json({created:true,conferenceId,meetingUrl:"https://hellogomogie.com/conference.html?meeting="+encodeURIComponent(conferenceId),mediaType,initiatorId:auth.sub,participants:host?[{...host,status:"joined"}]:[]},201);
  }
  if(auth&&conferenceMessagesMatch&&(method==="GET"||method==="POST")){
    const conferenceId=conferenceMessagesMatch[1],roomKey="conference-"+conferenceId;
    const session=await env.DB.prepare("SELECT status FROM gomogie_conference_sessions WHERE conference_id=? AND expires_at>?").bind(conferenceId,new Date().toISOString()).first();
    const participant=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,auth.sub).first();
    if(!session||session.status!=="active"||session.expires_at<=new Date().toISOString())return json({error:"conference_not_found"},404);
    if(!participant||participant.status!=="joined")return json({error:"conference_forbidden"},403);
    if(method==="GET"){
      const rows=await env.DB.prepare("SELECT m.message_id AS messageId,m.sender_id AS senderId,m.body,m.created_at AS createdAt,u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM gomogie_conference_messages m JOIN users u ON u.id=m.sender_id LEFT JOIN profiles p ON p.user_id=u.id WHERE m.conference_id=? UNION ALL SELECT m.message_id AS messageId,m.guest_id AS senderId,m.body,m.created_at AS createdAt,'Guest' AS username,g.display_name AS displayName,NULL AS avatarUrl FROM gomogie_conference_guest_messages m JOIN gomogie_conference_guests g ON g.guest_id=m.guest_id WHERE m.conference_id=? ORDER BY createdAt DESC LIMIT 100").bind(conferenceId,conferenceId).all();
      return json({items:(rows.results||[]).reverse()});
    }
    const input=await readJson(request,8192),body=typeof input?.body==="string"?input.body.trim():"";
    if(!body||body.length>4000)return json({error:"invalid_conference_message"},400);
    const messageId=uuid(),createdAt=new Date().toISOString();
    await env.DB.prepare("INSERT INTO gomogie_conference_messages (message_id,conference_id,sender_id,body,created_at) VALUES (?,?,?,?,?)").bind(messageId,conferenceId,auth.sub,body,createdAt).run();
    const sender=await env.DB.prepare("SELECT u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(auth.sub).first();
    let delivered=0;
    if(env.MESSAGE_ROOMS){
      const room=env.MESSAGE_ROOMS.get(env.MESSAGE_ROOMS.idFromName(roomKey));
      const response=await room.fetch(new Request("https://room.internal/broadcast",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"conference.chat.message",conversationId:roomKey,conferenceId,messageId,senderId:auth.sub,body,createdAt,displayName:sender?.displayName||sender?.username||"Participant"})}));
      if(response.ok){const result=await response.json().catch(()=>({}));delivered=Number(result.delivered||0)}
    }
    return json({message:{messageId,conferenceId,senderId:auth.sub,body,createdAt,...(sender||{})},delivered},201);
  }

  const conferenceCreate=path==="/v1/conferences"&&method==="POST";
  const conferencePending=path==="/v1/conferences/active"&&method==="GET";
  const conferenceMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)$/i);
  const conferenceInviteMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/participants$/i);
  const conferenceTicketMatch=path.match(/^\/v1\/conferences\/([0-9a-f-]+)\/realtime-ticket$/i);
  if(auth&&conferenceCreate){
    const input=await readJson(request,4096),sourceCallId=typeof input?.sourceCallId==="string"&&/^[a-z0-9-]{16,64}$/i.test(input.sourceCallId)?input.sourceCallId:"";
    if(!sourceCallId)return json({error:"source_call_required"},400);
    const source=await env.DB.prepare("SELECT call_id,conversation_id,caller_id,callee_id,media_type,status FROM gomogie_call_events WHERE call_id=?").bind(sourceCallId).first();
    if(!source||source.status!=="answered"||![source.caller_id,source.callee_id].includes(auth.sub))return json({error:"active_personal_call_required"},409);
    const existing=await env.DB.prepare("SELECT conference_id FROM gomogie_conference_sessions WHERE source_call_id=? AND status='active'").bind(sourceCallId).first();
    if(existing)return json({error:"conference_already_created",conferenceId:existing.conference_id},409);
    const conferenceId=uuid(),roomKey="conference-"+conferenceId,now=new Date().toISOString(),expiresAt=new Date(Date.now()+86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO gomogie_conference_sessions (conference_id,source_call_id,source_conversation_id,initiator_id,media_type,status,started_at,expires_at,ended_at) VALUES (?,?,?,?,?,'active',?,?,NULL)").bind(conferenceId,sourceCallId,source.conversation_id,auth.sub,source.media_type,now,expiresAt),
      env.DB.prepare("INSERT INTO gomogie_group_calls (call_id,conversation_id,initiator_id,media_type,status,started_at,expires_at,ended_at) VALUES (?,?,?,?,'active',?,?,NULL)").bind(conferenceId,roomKey,auth.sub,source.media_type,now,expiresAt),
      env.DB.prepare("INSERT INTO gomogie_group_call_participants (call_id,user_id,status,invited_at,joined_at,left_at) VALUES (?,?,'joined',?,?,NULL)").bind(conferenceId,source.caller_id,now,now),
      env.DB.prepare("INSERT INTO gomogie_group_call_participants (call_id,user_id,status,invited_at,joined_at,left_at) VALUES (?,?,'joined',?,?,NULL)").bind(conferenceId,source.callee_id,now,now)
    ]);
    try{await broadcastConversationEvent(env,source.conversation_id,{type:"conference.started",conferenceId,sourceCallId,mediaType:source.media_type,initiatorId:auth.sub})}catch(error){console.warn("Conference transition event deferred",conferenceId,error)}
    const rows=await env.DB.prepare("SELECT p.user_id AS userId,p.status,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM gomogie_group_call_participants p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=u.id WHERE p.call_id=? ORDER BY p.invited_at ASC").bind(conferenceId).all();
    return json({created:true,conferenceId,mediaType:source.media_type,initiatorId:auth.sub,participants:rows.results||[]},201);
  }
  if(auth&&conferencePending){
    const now=new Date().toISOString();
    const row=await env.DB.prepare("SELECT s.conference_id AS conferenceId,s.media_type AS mediaType,s.initiator_id AS initiatorId,s.started_at AS startedAt,s.expires_at AS expiresAt,s.source_conversation_id AS sourceConversationId,p.status AS participantStatus FROM gomogie_conference_sessions s JOIN gomogie_group_call_participants p ON p.call_id=s.conference_id WHERE p.user_id=? AND p.status IN ('invited','joined') AND s.status='active' AND s.expires_at>? ORDER BY s.started_at DESC LIMIT 1").bind(auth.sub,now).first();
    if(!row)return json({invitation:null});
    const host=await env.DB.prepare("SELECT username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles pr ON pr.user_id=u.id WHERE u.id=?").bind(row.initiatorId).first();
    return json({invitation:{...row,host:host||null}});
  }
  if(auth&&conferenceInviteMatch&&method==="POST"){
    const conferenceId=conferenceInviteMatch[1],session=await env.DB.prepare("SELECT initiator_id,status,media_type,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if(!session||session.status!=="active"||session.expires_at<=new Date().toISOString())return json({error:"conference_not_found"},404)
    if(session.initiator_id!==auth.sub)return json({error:"conference_invite_forbidden"},403);
    const host=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,auth.sub).first();
    if(host?.status!=="joined")return json({error:"conference_participant_inactive"},403);
    const input=await readJson(request,4096),userIds=Array.isArray(input?.userIds)?[...new Set(input.userIds.filter(v=>typeof v==="string"&&v.length<=64))]:[];
    if(!userIds.length||userIds.length>5)return json({error:"invalid_conference_participants"},400);
    const count=await env.DB.prepare("SELECT COUNT(*) AS count FROM gomogie_group_call_participants WHERE call_id=? AND status IN ('invited','joined')").bind(conferenceId).first();
    if(Number(count?.count||0)+userIds.length>6)return json({error:"conference_participant_limit",maxParticipants:6},409);
    const slots=userIds.map(()=>"?").join(",");
    const found=await env.DB.prepare("SELECT u.id,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles pr ON pr.user_id=u.id WHERE u.status='active' AND u.id IN ("+slots+")").bind(...userIds).all();
    const people=found.results||[];if(people.length!==userIds.length)return json({error:"conference_user_not_found"},404);
    const now=new Date().toISOString(),added=[];
    for(const person of people){
      if(person.id===auth.sub)return json({error:"cannot_invite_self"},400);
      const exists=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,person.id).first();
      if(exists)return json({error:"conference_user_already_invited",username:person.username},409);
      const friend=await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(auth.sub,person.id,person.id,auth.sub).first();
      if(!friend)return json({error:"conference_invites_require_friends",username:person.username},403);
    }
    for(const person of people){
      let dm=await env.DB.prepare("SELECT c.id FROM conversations c JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=? JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=? WHERE c.type='direct' AND (SELECT COUNT(*) FROM conversation_members x WHERE x.conversation_id=c.id)=2 LIMIT 1").bind(auth.sub,person.id).first();
      if(!dm){const dmId=uuid();await env.DB.batch([
        env.DB.prepare("INSERT INTO conversations (id,type,title,created_by,created_at) VALUES (?,'direct',NULL,?,?)").bind(dmId,auth.sub,now),
        env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)").bind(dmId,auth.sub,now,now),
        env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,NULL)").bind(dmId,person.id,now)
      ]);dm={id:dmId};}
      await env.DB.prepare("INSERT INTO gomogie_group_call_participants (call_id,user_id,status,invited_at,joined_at,left_at) VALUES (?,?,'invited',?,NULL,NULL)").bind(conferenceId,person.id,now).run();
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),person.id,auth.sub,"conference_invite",conferenceId,now).run()}catch(error){console.warn("Conference inbox notification deferred",person.id,error)}
      try{await notifyPushDevices(env,person.id,{id:"conference-"+conferenceId+"-"+person.id,type:"conference_invite",actorId:auth.sub,mediaType:session.media_type,groupCallId:conferenceId,preview:"You have been invited to a GomoGie Conference",ttl:86400,urgency:"normal",url:"https://hellogomogie.com/conference.html?meeting="+encodeURIComponent(conferenceId)})}catch(error){console.warn("Conference push deferred",person.id,error)}
      added.push({userId:person.id,username:person.username,displayName:person.displayName,avatarUrl:person.avatarUrl,status:"invited"});
    }
    return json({added,conferenceId});
  }
  if(auth&&conferenceMatch&&(method==="GET"||method==="PATCH")){
    const conferenceId=conferenceMatch[1],now=new Date().toISOString();
    const session=await env.DB.prepare("SELECT conference_id AS callId,conference_id AS conferenceId,source_call_id AS sourceCallId,initiator_id AS initiatorId,media_type AS mediaType,status,started_at AS startedAt,expires_at AS expiresAt FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if(!session||session.status!=="active"||session.expiresAt<=now)return json({error:"conference_not_found"},404);
    const mine=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,auth.sub).first();
    if(!mine)return json({error:"conference_forbidden"},403);
    if(method==="GET"){const rows=await env.DB.prepare("SELECT p.user_id AS userId,p.status,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM gomogie_group_call_participants p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=u.id WHERE p.call_id=? ORDER BY p.invited_at ASC").bind(conferenceId).all();const guests=await env.DB.prepare("SELECT guest_id AS userId,'joined' AS status,'Guest' AS username,display_name AS displayName,NULL AS avatarUrl FROM gomogie_conference_guests WHERE conference_id=? AND status='joined' ORDER BY joined_at ASC").bind(conferenceId).all();return json({session,participants:[...(rows.results||[]),...(guests.results||[])]})}
    const input=await readJson(request,4096),action=["accept","decline","leave","end"].includes(input?.action)?input.action:"";
    if(!action)return json({error:"invalid_conference_action"},400);
    if(action==="end"){
      if(session.initiatorId!==auth.sub)return json({error:"conference_end_forbidden"},403);
      await env.DB.batch([
        env.DB.prepare("UPDATE gomogie_conference_sessions SET status='ended',ended_at=? WHERE conference_id=? AND status='active'").bind(now,conferenceId),
        env.DB.prepare("UPDATE gomogie_group_calls SET status='ended',ended_at=? WHERE call_id=? AND status='active'").bind(now,conferenceId),
        env.DB.prepare("UPDATE gomogie_group_call_participants SET status=CASE WHEN status='invited' THEN 'missed' ELSE 'ended' END,left_at=? WHERE call_id=? AND status IN ('invited','joined')").bind(now,conferenceId)
      ]);
      try{if(env.MESSAGE_ROOMS){const room=env.MESSAGE_ROOMS.get(env.MESSAGE_ROOMS.idFromName("conference-"+conferenceId));await room.fetch(new Request("https://message-room/conference/end",{method:"POST",headers:{"content-type":"application/json","x-gomogie-conference-id":conferenceId},body:JSON.stringify({conferenceId,endedBy:auth.sub})}))}}
      catch(error){console.warn("Conference termination realtime close deferred",conferenceId,error)}
      return json({updated:true,status:"ended"});
    }
    if(action==="accept"){
      if(mine.status!=="invited"||session.expiresAt<=now)return json({error:"conference_invitation_expired"},409);
      const changed=await env.DB.prepare("UPDATE gomogie_group_call_participants SET status='joined',joined_at=?,left_at=NULL WHERE call_id=? AND user_id=? AND status='invited' AND EXISTS (SELECT 1 FROM gomogie_conference_sessions WHERE conference_id=? AND status='active' AND expires_at>?)").bind(now,conferenceId,auth.sub,conferenceId,now).run();
      if(!Number(changed.meta?.changes||0))return json({error:"conference_invitation_expired"},409);
      return json({updated:true,status:"joined"});
    }
    if(!["invited","joined"].includes(mine.status))return json({error:"conference_participant_inactive"},409);
    const next=action==="decline"?"declined":"left";
    await env.DB.prepare("UPDATE gomogie_group_call_participants SET status=?,left_at=? WHERE call_id=? AND user_id=? AND status IN ('invited','joined')").bind(next,now,conferenceId,auth.sub).run();
    const joined=await env.DB.prepare("SELECT COUNT(*) AS count FROM gomogie_group_call_participants WHERE call_id=? AND status='joined'").bind(conferenceId).first();
    if(Number(joined?.count||0)===0){
      await env.DB.batch([
        env.DB.prepare("UPDATE gomogie_conference_sessions SET status='ended',ended_at=? WHERE conference_id=?").bind(now,conferenceId),
        env.DB.prepare("UPDATE gomogie_group_calls SET status='ended',ended_at=? WHERE call_id=?").bind(now,conferenceId)
      ]);
      try{await broadcastConversationEvent(env,"conference-"+conferenceId,{type:"group.call.end",callId:conferenceId,userId:auth.sub,conferenceId})}
      catch(error){console.warn("Last participant conference termination broadcast deferred",conferenceId,error)}
    }
    return json({updated:true,status:next});
  }
  if(auth&&conferenceTicketMatch&&method==="POST"){
    const conferenceId=conferenceTicketMatch[1],now=new Date().toISOString();
    const participant=await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(conferenceId,auth.sub).first();
    const session=await env.DB.prepare("SELECT status,expires_at FROM gomogie_conference_sessions WHERE conference_id=?").bind(conferenceId).first();
    if(!participant||!["invited","joined"].includes(participant.status)||session?.status!=="active"||session.expires_at<=now)return json({error:"conference_forbidden"},403);
    const ticket=oauthRandom(32),expiresAt=new Date(Date.now()+60000).toISOString();
    await env.DB.prepare("INSERT INTO gomogie_conference_tickets (token_hash,conference_id,user_id,expires_at,created_at) VALUES (?,?,?,?,?)").bind(await oauthSha256(ticket),conferenceId,auth.sub,expiresAt,now).run();
    return json({ticket,expiresAt,expiresIn:60},201);
  }

  const groupCallMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/group-call$/i);
  if (groupCallMatch && auth) {
    const conversationId = groupCallMatch[1];
    const requestId = crypto.randomUUID();
    let stage = "membership";
    try {
    const membership = await env.DB.prepare("SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId, auth.sub).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    const cleanupNow = new Date().toISOString();
    stage = "expired_call_lookup";
    const expiredUnanswered = await env.DB.prepare(
      "SELECT call_id,initiator_id FROM gomogie_group_calls gc WHERE gc.conversation_id=? AND gc.status='active' AND gc.expires_at<=? AND NOT EXISTS (SELECT 1 FROM gomogie_group_call_participants p WHERE p.call_id=gc.call_id AND p.user_id<>gc.initiator_id AND p.status='joined')"
    ).bind(conversationId, cleanupNow).all();
    const expiredCalls = expiredUnanswered.results || [];
    if (expiredCalls.length) {
      const expiredIds = expiredCalls.map(call => call.call_id);
      const placeholders = expiredIds.map(() => "?").join(",");
      stage = "expired_call_cleanup";
      await env.DB.batch([
        env.DB.prepare("UPDATE gomogie_group_calls SET status='ended',ended_at=? WHERE call_id IN (" + placeholders + ") AND status='active' AND expires_at<=? AND NOT EXISTS (SELECT 1 FROM gomogie_group_call_participants p WHERE p.call_id=gomogie_group_calls.call_id AND p.user_id<>gomogie_group_calls.initiator_id AND p.status='joined')").bind(cleanupNow, ...expiredIds, cleanupNow),
        env.DB.prepare("UPDATE gomogie_group_call_participants SET status=CASE WHEN status='invited' THEN 'missed' WHEN status='joined' THEN 'ended' ELSE status END,left_at=COALESCE(left_at,?) WHERE call_id IN (SELECT call_id FROM gomogie_group_calls WHERE conversation_id=? AND status='ended' AND ended_at=?) AND status IN ('invited','joined')").bind(cleanupNow, conversationId, cleanupNow),
        env.DB.prepare("DELETE FROM notifications WHERE type='call' AND entity_id=? AND actor_id IN (SELECT initiator_id FROM gomogie_group_calls WHERE conversation_id=? AND status='ended' AND ended_at=?)").bind(conversationId, conversationId, cleanupNow)
      ]);
    }
    if (method === "POST") {
      stage = "read_create_request";
      const input = await readJson(request);
      const callId = typeof input?.callId === "string" && /^[a-z0-9-]{16,64}$/i.test(input.callId) ? input.callId : "";
      const mediaType = ["audio", "video"].includes(input?.mediaType) ? input.mediaType : "";
      if (!callId || !mediaType) return json({ error: "invalid_group_call" }, 400);
      stage = "load_conversation";
      const conversation = await env.DB.prepare("SELECT type,title FROM conversations WHERE id=?").bind(conversationId).first();
      if (!conversation || conversation.type !== "group") return json({ error: "group_conversation_required" }, 400);
      stage = "load_participants";
      const members = await env.DB.prepare(
        "SELECT cm.user_id AS userId,u.username,p.display_name AS displayName,p.avatar_url AS avatarUrl FROM conversation_members cm JOIN users u ON u.id=cm.user_id AND u.status='active' LEFT JOIN profiles p ON p.user_id=cm.user_id WHERE cm.conversation_id=? ORDER BY cm.joined_at ASC"
      ).bind(conversationId).all();
      const participants = members.results || [];
      if (participants.length < 3) return json({ error: "group_call_requires_three_members" }, 400);
      if (participants.length > 6) return json({ error: "group_call_limit", maxParticipants: 6 }, 409);
      const now = new Date().toISOString();
      stage = "check_active_call";
      const existing = await env.DB.prepare("SELECT call_id FROM gomogie_group_calls WHERE conversation_id=? AND status='active' LIMIT 1").bind(conversationId).first();
      if (existing) return json({ error: "group_call_already_active", callId: existing.call_id }, 409);
      const expiresAt = new Date(Date.now() + 45000).toISOString();
      try {
stage = "create_call_and_participants";
  await env.DB.batch([
          env.DB.prepare("INSERT INTO gomogie_group_calls (call_id,conversation_id,initiator_id,media_type,status,started_at,expires_at,ended_at) VALUES (?,?,?,?,'active',?,?,NULL)").bind(callId, conversationId, auth.sub, mediaType, now, expiresAt),
          ...participants.map(member => env.DB.prepare("INSERT INTO gomogie_group_call_participants (call_id,user_id,status,invited_at,joined_at,left_at) VALUES (?,?,?,?,?,NULL)").bind(callId, member.userId, member.userId === auth.sub ? "joined" : "invited", now, member.userId === auth.sub ? now : null))
      ]);
      } catch (error) {
        const active = await env.DB.prepare("SELECT call_id FROM gomogie_group_calls WHERE conversation_id=? AND status='active' LIMIT 1").bind(conversationId).first();
        if (active) return json({ error: "group_call_already_active", callId: active.call_id }, 409);
        throw error;
      }
      await Promise.all(participants.filter(member => member.userId !== auth.sub).map(async member => {
        try {
          const notificationId = uuid();
          await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(notificationId, member.userId, auth.sub, "call", conversationId, now).run();
        } catch (error) {
          console.warn("Group call in-app notification deferred", { callId, recipientId: member.userId, error });
        }
        try { await notifyPushDevices(env, member.userId, { id: "group-call-" + callId + "-" + member.userId, type: "call", actorId: auth.sub, mediaType, groupCallId: callId, preview: conversation.title || "Group call", ttl: 45, urgency: "high", url: "./?gomogieNotification=call&entity=" + encodeURIComponent(conversationId) + "&gomogieCallId=" + encodeURIComponent(input.callId) }); }
        catch (error) { console.warn("Group call push notification deferred", member.userId, error); }
      }));
      return json({ created: true, callId, conversationId, mediaType, expiresAt, participants }, 201);
    }
    if (method === "GET") {
      stage = "load_active_session";
      const now = new Date().toISOString();
      const session = await env.DB.prepare(
        "SELECT gc.call_id AS callId,gc.initiator_id AS initiatorId,gc.media_type AS mediaType,gc.started_at AS startedAt,gc.expires_at AS expiresAt FROM gomogie_group_calls gc JOIN gomogie_group_call_participants mine ON mine.call_id=gc.call_id WHERE gc.conversation_id=? AND mine.user_id=? AND gc.status='active' AND (mine.status='joined' OR (mine.status='invited' AND gc.expires_at>?)) ORDER BY gc.started_at DESC LIMIT 1"
      ).bind(conversationId, auth.sub, now).first();
      if (!session) return json({ session: null });
      stage = "load_session_participants";
      const rows = await env.DB.prepare(
        "SELECT p.user_id AS userId,p.status,u.username,COALESCE(pr.display_name,u.username) AS displayName,pr.avatar_url AS avatarUrl FROM gomogie_group_call_participants p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id WHERE p.call_id=? ORDER BY p.invited_at ASC"
      ).bind(session.callId).all();
      return json({ session, participants: rows.results || [] });
    }
    if (method === "PATCH") {
      const input = await readJson(request);
      const action = ["accept", "decline", "leave", "end"].includes(input?.action) ? input.action : "";
      const callId = typeof input?.callId === "string" && /^[a-z0-9-]{16,64}$/i.test(input.callId) ? input.callId : "";
      if (!action || !callId) return json({ error: "invalid_group_call_action" }, 400);
      stage = "load_call";
      const call = await env.DB.prepare("SELECT call_id,initiator_id,media_type,status,expires_at FROM gomogie_group_calls WHERE call_id=? AND conversation_id=?").bind(callId, conversationId).first();
      if (!call || call.status !== "active") return json({ error: "group_call_not_found" }, 404);
      stage = "load_call_participant";
      const participant = await env.DB.prepare("SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?").bind(callId, auth.sub).first();
      if (!participant) return json({ error: "group_call_forbidden" }, 403);
      const now = new Date().toISOString();
      if (action === "end") {
        if (call.initiator_id !== auth.sub) return json({ error: "group_call_end_forbidden" }, 403);
        await env.DB.batch([
          env.DB.prepare("UPDATE gomogie_group_calls SET status='ended',ended_at=? WHERE call_id=? AND status='active'").bind(now, callId),
          env.DB.prepare("UPDATE gomogie_group_call_participants SET status=CASE WHEN status='invited' THEN 'missed' ELSE 'ended' END,left_at=? WHERE call_id=? AND status IN ('invited','joined')").bind(now, callId),
          env.DB.prepare("DELETE FROM notifications WHERE actor_id=? AND type='call' AND entity_id=?").bind(auth.sub, conversationId)
        ]);
        try{await broadcastConversationEvent(env,conversationId,{type:"group.call.end",callId,userId:auth.sub})}
        catch(error){console.warn("Group call termination broadcast deferred",callId,error)}
        return json({ updated: true, status: "ended" });
      }
      if (action === "accept") {
        if (!["invited", "joined"].includes(participant.status) || (participant.status === "invited" && call.expires_at <= now)) return json({ error: "group_call_invitation_expired" }, 409);
        if (participant.status === "invited") {
          const accepted = await env.DB.prepare("UPDATE gomogie_group_call_participants SET status='joined',joined_at=?,left_at=NULL WHERE call_id=? AND user_id=? AND status='invited' AND EXISTS (SELECT 1 FROM gomogie_group_calls WHERE call_id=? AND status='active' AND expires_at>?)").bind(now, callId, auth.sub, callId, now).run();
          if (!Number(accepted.meta?.changes || 0)) return json({ error: "group_call_invitation_expired" }, 409);
          await env.DB.prepare("DELETE FROM notifications WHERE recipient_id=? AND actor_id=? AND type='call' AND entity_id=?").bind(auth.sub, call.initiator_id, conversationId).run();
        }
        return json({ updated: true, status: "joined" });
      }
      const nextStatus = action === "decline" ? "declined" : "left";
      await env.DB.prepare("UPDATE gomogie_group_call_participants SET status=?,left_at=? WHERE call_id=? AND user_id=? AND status IN ('invited','joined')").bind(nextStatus, now, callId, auth.sub).run();
      await env.DB.prepare("DELETE FROM notifications WHERE recipient_id=? AND actor_id=? AND type='call' AND entity_id=?").bind(auth.sub, call.initiator_id, conversationId).run();
      const active = await env.DB.prepare("SELECT COUNT(*) AS count FROM gomogie_group_call_participants WHERE call_id=? AND status='joined'").bind(callId).first();
      if (Number(active?.count || 0) === 0) {
        await env.DB.prepare("UPDATE gomogie_group_calls SET status='ended',ended_at=? WHERE call_id=? AND status='active'").bind(now, callId);
        try{await broadcastConversationEvent(env,conversationId,{type:"group.call.end",callId,userId:auth.sub})}
        catch(error){console.warn("Last participant group call termination broadcast deferred",callId,error)}
      }
      return json({ updated: true, status: nextStatus });
    }
    } catch (error) {
      console.error("GomoGie group call operation failed", { requestId, method, conversationId, stage, error });
      return json({ error: "group_call_internal_error", requestId }, 500);
    }
  }

  const callInvitationMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/call-invitation$/i);
  if (callInvitationMatch && auth) {
    const conversationId = callInvitationMatch[1];
    const membership = await env.DB.prepare(
      "SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?"
    ).bind(conversationId, auth.sub).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    if (method === "POST") {
      const input = await readJson(request);
      const callId = typeof input?.callId === "string" && /^[a-z0-9-]{16,64}$/i.test(input.callId);
      const mediaType = input?.mediaType === "video" ? "video" : input?.mediaType === "audio" ? "audio" : "";
      const sdp = typeof input?.sdp === "string" ? input.sdp : "";
      if (!callId || !mediaType || sdp.length > 12000 || !sdp.includes("v=0")) return json({ error: "invalid_call_invitation" }, 400);
      const createdAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 35000).toISOString();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM gomogie_call_invitations WHERE expires_at<=?").bind(createdAt),
        env.DB.prepare("INSERT OR REPLACE INTO gomogie_call_invitations (call_id,conversation_id,caller_id,media_type,offer_sdp,created_at,expires_at) VALUES (?,?,?,?,?,?,?)").bind(input.callId, conversationId, auth.sub, mediaType, sdp, createdAt, expiresAt)
      ]);
      const recipients = await env.DB.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>?").bind(conversationId, auth.sub).all();
      const calleeId = recipients.results?.[0]?.user_id || "";
      if (calleeId) await env.DB.prepare("INSERT OR REPLACE INTO gomogie_call_events (call_id,conversation_id,caller_id,callee_id,media_type,status,started_at,answered_at,ended_at,updated_at) VALUES (?,?,?,?,?,'ringing',?,NULL,NULL,?)").bind(input.callId,conversationId,auth.sub,calleeId,mediaType,createdAt,createdAt).run();
      await Promise.all((recipients.results || []).map(async row => {
        const notificationId=uuid();
        await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(notificationId,row.user_id,auth.sub,"call",conversationId,createdAt).run();
        await notifyPushDevices(env, row.user_id, {
          id: "call-" + input.callId,
          type: "call",
          callId: input.callId,
          actorId: auth.sub,
          mediaType,
          preview: "",
          ttl: 35,
          urgency: "high",
          url: "./?gomogieNotification=call&entity=" + encodeURIComponent(conversationId) + "&gomogieCallId=" + encodeURIComponent(input.callId)
        });
      }));
      return json({ created: true, expiresAt });
    }
    if (method === "GET") {
      const now = new Date().toISOString();
      const invitation = await env.DB.prepare(
        "SELECT ci.call_id AS callId,ci.caller_id AS callerId,ci.media_type AS mediaType,ci.offer_sdp AS sdp,ci.expires_at AS expiresAt FROM gomogie_call_invitations ci WHERE ci.conversation_id=? AND ci.caller_id<>? AND ci.expires_at>? AND EXISTS (SELECT 1 FROM gomogie_call_events ce WHERE ce.call_id=ci.call_id AND ce.conversation_id=ci.conversation_id AND ce.status='ringing') ORDER BY ci.created_at DESC LIMIT 1"
      ).bind(conversationId, auth.sub, now).first();
      return json({ invitation: invitation || null });
    }
    if (method === "DELETE") {
      const input = await readJson(request);
      const callId = typeof input?.callId === "string" ? input.callId : "";
      if (!callId) return json({ error: "call_id_required" }, 400);
      await env.DB.prepare("DELETE FROM gomogie_call_invitations WHERE conversation_id=? AND call_id=?").bind(conversationId, callId).run();
      return json({ deleted: true });
    }
  }
  const callEventMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/call-event$/i);
  if (callEventMatch && auth && method === "POST") {
    const conversationId = callEventMatch[1], input = await readJson(request);
    const callId = typeof input?.callId === "string" && /^[a-z0-9-]{16,64}$/i.test(input.callId) ? input.callId : "";
    const event = ["answered","declined","missed","ended"].includes(input?.event) ? input.event : "";
    if (!callId || !event) return json({ error:"invalid_call_event" },400);
    const call = await env.DB.prepare("SELECT call_id,caller_id,callee_id,status,media_type,started_at FROM gomogie_call_events WHERE call_id=? AND conversation_id=?").bind(callId,conversationId).first();
    if (!call) return json({ error:"call_not_found" },404);
    const isCaller=call.caller_id===auth.sub,isCallee=call.callee_id===auth.sub;
    if (!isCaller&&!isCallee) return json({ error:"conversation_not_found" },404);
    if ((event==="answered"||event==="declined")&&!isCallee) return json({ error:"call_event_forbidden" },403);
    if (event==="missed"&&call.status!=="ringing") return json({ updated:false,status:call.status });
    if (event==="ended"&&!["ringing","answered"].includes(call.status)) return json({ updated:false,status:call.status });
    const nextStatus=event==="answered"?"answered":event==="declined"?"declined":event==="missed"?"missed":"ended";
    const now=new Date().toISOString();
    const transition=event==="answered"
      ? await env.DB.prepare("UPDATE gomogie_call_events SET status='answered',answered_at=?,updated_at=? WHERE call_id=? AND status='ringing'").bind(now,now,callId).run()
      : event==="declined"
        ? await env.DB.prepare("UPDATE gomogie_call_events SET status='declined',ended_at=?,updated_at=? WHERE call_id=? AND status='ringing'").bind(now,now,callId).run()
        : event==="missed"
          ? await env.DB.prepare("UPDATE gomogie_call_events SET status='missed',ended_at=?,updated_at=? WHERE call_id=? AND status='ringing'").bind(now,now,callId).run()
          : await env.DB.prepare("UPDATE gomogie_call_events SET status='ended',ended_at=?,updated_at=? WHERE call_id=? AND status IN ('ringing','answered')").bind(now,now,callId).run();
    if (!Number(transition?.meta?.changes||0)) return json({ updated:false,status:call.status });
    let notificationId=null;
    if(event==="answered"){
      // The caller already sees the live call UI update; a second push saying
      // "Call answered" is redundant and can appear over the connected video.
      // Also clear the original incoming-call inbox item for the callee.
      await env.DB.prepare("DELETE FROM notifications WHERE recipient_id=? AND actor_id=? AND type='call' AND entity_id=? AND created_at>=?").bind(call.callee_id,call.caller_id,conversationId,call.started_at).run();
    }else{
      const recipientId=event==="missed"?call.callee_id:(auth.sub===call.caller_id?call.callee_id:call.caller_id);
      const notificationActorId=event==="missed"?call.caller_id:auth.sub;
      const type=event==="declined"?"call_declined":event==="missed"?"call_missed":"call_ended";
      notificationId=uuid();
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(notificationId,recipientId,notificationActorId,type,conversationId,now).run();
      await notifyPushDevices(env,recipientId,{id:notificationId,actorId:notificationActorId,type,mediaType:call.media_type,url:"./?gomogieNotification="+type+"&entity="+encodeURIComponent(conversationId)});
    }
    if(event!=="answered"){
      try{await broadcastConversationEvent(env,conversationId,{type:"call.end",callId,userId:auth.sub})}
      catch(error){console.warn("Messenger call termination broadcast deferred",callId,error)}
    }
    try{await broadcastConversationEvent(env,conversationId,{type:"call.history",callId,status:nextStatus})}catch(error){console.warn("Messenger call history broadcast deferred",callId,error)}
    return json({updated:true,status:nextStatus,notificationId});
  }
  const realtimeTicketMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/realtime-ticket$/i);
  if (realtimeTicketMatch && method === "POST" && auth) {
    const conversationId = realtimeTicketMatch[1];
    const membership = await env.DB.prepare(
      "SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?"
    ).bind(conversationId, auth.sub).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    const ticket = oauthRandom(32);
    const expiresAt = new Date(Date.now() + 60000).toISOString();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM gomogie_realtime_tickets WHERE expires_at<=? OR user_id=?").bind(new Date().toISOString(), auth.sub),
      env.DB.prepare("INSERT INTO gomogie_realtime_tickets (token_hash,user_id,conversation_id,expires_at,created_at) VALUES (?,?,?,?,?)").bind(await oauthSha256(ticket), auth.sub, conversationId, expiresAt, new Date().toISOString())
    ]);
    return json({ ticket, expiresAt, expiresIn: 60 }, 201);
  }

  const musicPlaylistVisibilityMatch = path.match(/^\/v1\/music\/playlists\/([a-zA-Z0-9_-]{1,80})\/visibility$/);
  if (musicPlaylistVisibilityMatch && method === "PATCH") {
    if (!auth) return json({error:"unauthorized"},401);
    const input = await readJson(request,4096);
    if (!input || !["public","private"].includes(input.visibility)) return json({error:"validation_error",message:"Visibility must be public or private."},400);
    const row = await env.DB.prepare("SELECT playlists_json FROM music_playlists WHERE user_id=?").bind(auth.sub).first();
    if (!row) return json({error:"playlist_not_found"},404);
    let items=[]; try { const parsed=JSON.parse(row.playlists_json||"[]"); if(Array.isArray(parsed))items=parsed; } catch {}
    const playlist=items.find(p=>p?.id===musicPlaylistVisibilityMatch[1]);
    if (!playlist) return json({error:"playlist_not_found"},404);
    const ownership=await env.DB.prepare("SELECT owner_user_id,ownership_status FROM music_playlist_ownership WHERE playlist_id=?").bind(playlist.id).first();
    if (!ownership || ownership.owner_user_id!==auth.sub || ownership.ownership_status!=="verified") return json({error:"playlist_owner_mismatch",message:"Only the verified original owner can change playlist privacy."},403);
    const shareToken=input.visibility==="public"
      ? (await env.DB.prepare("SELECT share_token FROM music_playlist_privacy WHERE user_id=? AND playlist_id=?").bind(auth.sub,playlist.id).first())?.share_token
        || "plshare-"+Array.from(crypto.getRandomValues(new Uint8Array(18))).map(x=>x.toString(16).padStart(2,"0")).join("")
      : "";
    const updatedAt=new Date().toISOString();
    await env.DB.prepare("INSERT INTO music_playlist_privacy (user_id,playlist_id,visibility,share_token,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id,playlist_id) DO UPDATE SET visibility=excluded.visibility,share_token=excluded.share_token,updated_at=excluded.updated_at")
      .bind(auth.sub,playlist.id,input.visibility,shareToken,updatedAt).run();
    try{await broadcastMusicPlaylistChange(env,auth.sub,"visibility")}catch(error){console.warn("Public playlist visibility broadcast failed:",error)}
    return json({saved:true,playlist:{id:playlist.id,visibility:input.visibility,shareToken},updatedAt});
  }
  if (path === "/v1/music/playlists/public" && method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT pp.user_id,pp.playlist_id,pp.share_token,mp.playlists_json,mp.updated_at,u.username FROM music_playlist_privacy pp JOIN music_playlists mp ON mp.user_id=pp.user_id JOIN music_playlist_ownership po ON po.playlist_id=pp.playlist_id AND po.owner_user_id=pp.user_id AND po.ownership_status='verified' LEFT JOIN users u ON u.id=pp.user_id WHERE pp.visibility='public' ORDER BY pp.updated_at DESC LIMIT 500"
    ).all();
    const items=[];
    for (const row of (rows.results || [])) {
      let playlists=[]; try { playlists=JSON.parse(row.playlists_json||"[]"); } catch {}
      const p=(Array.isArray(playlists)?playlists:[]).find(item=>item?.id===row.playlist_id);
      if (!p || typeof row.share_token!=="string" || !/^plshare-[a-f0-9]{36}$/.test(row.share_token)) continue;
      items.push({id:p.id,name:p.name,tracks:Array.isArray(p.tracks)?p.tracks:[],visibility:"public",shareToken:row.share_token,owner:{id:row.user_id,username:row.username||"member"},updatedAt:row.updated_at||null});
    }
    items.sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));
    return json({items:items.slice(0,100)});
  }
  const publicMusicPlaylistMatch = path.match(/^\/v1\/music\/playlists\/public\/([a-zA-Z0-9_-]{10,100})$/);
  if (publicMusicPlaylistMatch && method === "GET") {
    const row=await env.DB.prepare("SELECT pp.user_id,pp.playlist_id,pp.share_token,mp.playlists_json,mp.updated_at FROM music_playlist_privacy pp JOIN music_playlists mp ON mp.user_id=pp.user_id JOIN music_playlist_ownership po ON po.playlist_id=pp.playlist_id AND po.owner_user_id=pp.user_id AND po.ownership_status='verified' WHERE pp.visibility='public' AND pp.share_token=?").bind(publicMusicPlaylistMatch[1]).first();
    if(row){
      let items=[];try{items=JSON.parse(row.playlists_json||"[]")}catch{}
      const playlist=Array.isArray(items)?items.find(p=>p?.id===row.playlist_id):null;
      if(playlist)return json({playlist:{id:playlist.id,name:playlist.name,tracks:Array.isArray(playlist.tracks)?playlist.tracks:[],ownerId:row.user_id,cover:(playlist.tracks||[]).find(t=>t?.art)?.art||""},updatedAt:row.updated_at||null});
    }
    return json({error:"playlist_not_found"},404);
  }
  if (path === "/v1/music/playlists" && auth && method === "GET") {
    const row = await env.DB.prepare("SELECT playlists_json,updated_at FROM music_playlists WHERE user_id=?").bind(auth.sub).first();
    let items = [];
    try { const parsed = JSON.parse(row?.playlists_json || "[]"); if (Array.isArray(parsed)) items = parsed; } catch {}
    const ownershipRows=await env.DB.prepare("SELECT po.playlist_id FROM music_playlist_ownership po JOIN music_playlist_privacy pp ON pp.playlist_id=po.playlist_id AND pp.user_id=po.owner_user_id WHERE po.owner_user_id=? AND po.ownership_status='verified'").bind(auth.sub).all();
    const ownedIds=new Set((ownershipRows.results||[]).map(item=>item.playlist_id));
    const foreignPrivacyRows=await env.DB.prepare("SELECT DISTINCT playlist_id FROM music_playlist_privacy WHERE user_id<>?").bind(auth.sub).all();
    const foreignPrivacyIds=new Set((foreignPrivacyRows.results||[]).map(item=>item.playlist_id));
    items=items.filter(playlist=>ownedIds.has(playlist.id)&&!foreignPrivacyIds.has(playlist.id)).map(playlist=>({...playlist,ownerId:auth.sub}));
    const privacyRows=await env.DB.prepare("SELECT playlist_id,visibility,share_token FROM music_playlist_privacy WHERE user_id=?").bind(auth.sub).all();
    const privacyById=new Map((privacyRows.results||[]).map(item=>[item.playlist_id,item]));
    items=items.map(playlist=>{const privacy=privacyById.get(playlist.id);return {...playlist,visibility:privacy?.visibility==="public"?"public":"private",shareToken:privacy?.visibility==="public"?privacy.share_token:""};});
    // Older cloud-sync writes omitted videoId even though the stable track ID
    // retained it as "youtube:<11-character-id>". Restore it on read and
    // persist the repaired snapshot so existing cross-device playlists recover.
    let repaired = false;
    for (const playlist of items) for (const track of (Array.isArray(playlist?.tracks) ? playlist.tracks : [])) {
      if (track?.source === "YouTube" && !track.videoId && typeof track.id === "string") {
        const match = track.id.match(/^youtube:([a-zA-Z0-9_-]{11})$/);
        if (match) { track.videoId = match[1]; repaired = true; }
      }
    }
    if (repaired) {
      const updatedAt = new Date().toISOString();
      await env.DB.prepare("UPDATE music_playlists SET playlists_json=?,updated_at=? WHERE user_id=?").bind(JSON.stringify(items), updatedAt, auth.sub).run();
      return json({ ownerId: auth.sub, items, updatedAt, repaired: true });
    }
    return json({ ownerId: auth.sub, items, updatedAt: row?.updated_at || null });
  }

  if (path === "/v1/music/playlists/register" && method === "POST") {
    if (!auth) return json({error:"unauthorized"},401);
    const input=await readJson(request,4096);
    if (!input || typeof input.id!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id) || typeof input.name!=="string" || !input.name.trim() || input.name.trim().length>60) return json({error:"validation_error"},400);
    const existing=await env.DB.prepare("SELECT owner_user_id,ownership_status FROM music_playlist_ownership WHERE playlist_id=?").bind(input.id).first();
    if(existing) return json({error:"playlist_id_already_registered"},409);
    const now=new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO music_playlist_ownership (playlist_id,owner_user_id,ownership_status,created_at) VALUES (?,?, 'verified', ?)").bind(input.id,auth.sub,now),
      env.DB.prepare("INSERT INTO music_playlist_privacy (user_id,playlist_id,visibility,share_token,updated_at) VALUES (?,?, 'private','',?)").bind(auth.sub,input.id,now)
    ]);
    return json({registered:true,ownerId:auth.sub,visibility:"private"},201);
  }

  if (path === "/v1/music/playlists" && auth && method === "PUT") {
    const input = await readJson(request, 262144);
    if (!input || !Array.isArray(input.items) || input.items.length > 100) return json({ error: "validation_error", message: "Playlist data is invalid or too large." }, 400);
    let totalTracks = 0;
    const seenIds = new Set();
    const items = [];
    for (const playlist of input.items) {
      if (!playlist || typeof playlist.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(playlist.id) || typeof playlist.name !== "string" || !playlist.name.trim() || playlist.name.trim().length > 60 || !Array.isArray(playlist.tracks) || playlist.tracks.length > 100 || seenIds.has(playlist.id)) return json({ error: "validation_error", message: "A playlist contains invalid fields." }, 400);
      seenIds.add(playlist.id); totalTracks += playlist.tracks.length;
      if (totalTracks > 500) return json({ error: "playlist_limit_exceeded", message: "A maximum of 500 tracks can be saved across your playlists." }, 400);
      const tracks = []; const trackIds = new Set();
      for (const track of playlist.tracks) {
        if (!track || typeof track.id !== "string" || !track.id || track.id.length > 200 || typeof track.title !== "string" || !track.title.trim() || track.title.length > 200) return json({ error: "validation_error", message: "A playlist track contains invalid fields." }, 400);
        if (trackIds.has(track.id)) continue; trackIds.add(track.id);
        const safeUrl = value => { if (typeof value !== "string" || value.length > 2048) return ""; try { const parsed = new URL(value); return parsed.protocol === "https:" || parsed.protocol === "http:" ? value : ""; } catch { return ""; } };
        const videoId = typeof track.videoId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(track.videoId) ? track.videoId : (track.source === "YouTube" && typeof track.id === "string" ? (track.id.match(/^youtube:([a-zA-Z0-9_-]{11})$/)?.[1] || "") : "");
        tracks.push({ id: track.id, title: track.title.trim(), artist: typeof track.artist === "string" ? track.artist.slice(0,160) : "", stream: safeUrl(track.stream), videoId, art: safeUrl(track.art), source: typeof track.source === "string" ? track.source.slice(0,80) : "", license: typeof track.license === "string" ? track.license.slice(0,160) : "", duration: Number.isFinite(Number(track.duration)) ? Math.max(0,Math.min(86400,Number(track.duration))) : 0, mediaType: track.mediaType === "video" ? "video" : "audio" });
      }
      items.push({ id: playlist.id, name: playlist.name.trim(), tracks, visibility: playlist.visibility === "public" && typeof playlist.shareToken === "string" && /^plshare-[a-f0-9]{36}$/.test(playlist.shareToken) ? "public" : "private", shareToken: playlist.visibility === "public" && typeof playlist.shareToken === "string" && /^plshare-[a-f0-9]{36}$/.test(playlist.shareToken) ? playlist.shareToken : "" });
    }
    // Immutable server-side ownership prevents a client/cache from importing
    // another account's playlist by simply assigning its own ownerId.
    for (const playlist of items) {
      const ownership=await env.DB.prepare("SELECT po.owner_user_id,po.ownership_status,pp.user_id AS privacy_owner FROM music_playlist_ownership po LEFT JOIN music_playlist_privacy pp ON pp.playlist_id=po.playlist_id WHERE po.playlist_id=?").bind(playlist.id).first();
      if (!ownership || ownership.owner_user_id!==auth.sub || ownership.ownership_status!=="verified" || ownership.privacy_owner!==auth.sub) {
        return json({error:"playlist_owner_mismatch",message:"Playlist ownership and privacy records must both confirm the authenticated owner."},403);
      }
    }
    // Playlist visibility is intentionally excluded from this whole-document write.
    // The dedicated privacy table remains the sole source of truth.
    const contentItems=items.map(({visibility,shareToken,...playlist})=>({...playlist,visibility:"private",shareToken:""}));
    const updatedAt = new Date().toISOString();
    const publicRows=await env.DB.prepare("SELECT pp.playlist_id,mp.playlists_json FROM music_playlist_privacy pp LEFT JOIN music_playlists mp ON mp.user_id=pp.user_id WHERE pp.user_id=? AND pp.visibility='public'").bind(auth.sub).all();
    const previousPublic=new Map();
    for(const row of (publicRows.results||[])){
      let previous=[];try{previous=JSON.parse(row.playlists_json||"[]")}catch{}
      const oldPlaylist=Array.isArray(previous)?previous.find(item=>item?.id===row.playlist_id):null;
      previousPublic.set(row.playlist_id,new Set((Array.isArray(oldPlaylist?.tracks)?oldPlaylist.tracks:[]).map(track=>track?.id).filter(Boolean)));
    }
    await env.DB.prepare("INSERT INTO music_playlists (user_id,playlists_json,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET playlists_json=excluded.playlists_json,updated_at=excluded.updated_at").bind(auth.sub, JSON.stringify(contentItems), updatedAt).run();
    const hasNewPublicTrack=contentItems.some(playlist=>{
      const previousIds=previousPublic.get(playlist.id);
      return previousIds&&playlist.tracks.some(track=>!previousIds.has(track.id));
    });
    if(hasNewPublicTrack){try{await broadcastMusicPlaylistChange(env,auth.sub,"tracks")}catch(error){console.warn("Public playlist track-change broadcast failed:",error)}}
    return json({ saved: true, items, updatedAt });
  }
  if (path.startsWith("/v1/developer/")) {
    if (!auth) return json({ error: "unauthorized" }, 401);
    const admin = await env.DB.prepare("SELECT role FROM developer_admins WHERE user_id=?").bind(auth.sub).first();
    if (path === "/v1/developer/bootstrap" && method === "POST") {
      if (admin) return json({ error: "already_registered" }, 409);
      const existing = await env.DB.prepare("SELECT COUNT(*) AS total FROM developer_admins").first();
      const input = await readJson(request, 4096);
      if (Number(existing?.total || 0) !== 0 || !env.DEVELOPER_BOOTSTRAP_SECRET || typeof input?.secret !== "string" || input.secret.length < 24 || input.secret !== env.DEVELOPER_BOOTSTRAP_SECRET) return json({ error: "bootstrap_not_allowed" }, 403);
      const now = new Date().toISOString(), id = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO developer_admins(user_id,role,granted_by,created_at) VALUES(?,?,?,?)").bind(auth.sub,"super_admin",auth.sub,now),
        env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(id,auth.sub,"developer.bootstrap","account",auth.sub,JSON.stringify({role:"super_admin"}),now)
      ]);
      return json({ ok:true, role:"super_admin" },201);
    }
    if (!admin) return json({ error:"developer_access_required" },403);
    if (path === "/v1/developer/me" && method === "GET") return json({ role:admin.role, capabilities: admin.role==="super_admin" ? ["system","users","content","analytics","settings","admins","logs"] : admin.role==="admin" ? ["users","content","analytics","logs"] : admin.role==="moderator" ? ["content"] : admin.role==="support" ? ["users"] : ["analytics","logs"] });


    async function inspectPulseFeed(feedUrl,expectedContentType="article"){
      const target=new URL(feedUrl);
      if(!["http:","https:"].includes(target.protocol)||target.username||target.password)throw new Error("Unsupported feed URL");
      const response=await fetch(target.href,{headers:{accept:"application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9","user-agent":"GomoGieSourceMonitor/1.0"},signal:AbortSignal.timeout(6000),redirect:"follow"});
      if(!response.ok)return {ok:false,httpStatus:response.status,itemCount:0};
      const finalUrl=new URL(response.url||target.href);
      if(!["http:","https:"].includes(finalUrl.protocol))return {ok:false,httpStatus:response.status,itemCount:0};
      const xml=(await response.text()).slice(0,500000);
      const isFeed=/<rss\b|<feed\b|<rdf:RDF\b/i.test(xml);
      const itemCount=(xml.match(/<(?:item|entry)\b/gi)||[]).length;
      const isVideoFeed=/<yt:videoId\b|<media:group\b|<media:content\b/i.test(xml)||/youtube\.com\/feeds\/videos\.xml/i.test(finalUrl.href);
      const contentTypeMatches=expectedContentType==="article"?!isVideoFeed:isVideoFeed;
      const title=(xml.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i)?.[1]||"").replace(/<!\[CDATA\[|\]\]>/g,"").replace(/<[^>]*>/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim().slice(0,120);
      return {ok:isFeed&&itemCount>0&&contentTypeMatches,httpStatus:response.status,itemCount,title,feedUrl:finalUrl.href,contentType:expectedContentType};
    }
    async function discoverPulseFeedAlternatives(source){
      const current=new URL(source.feed_url),origin=current.origin;
      const candidates=new Set();
      try{
        const home=await fetch(origin+"/",{headers:{accept:"text/html,application/xhtml+xml;q=0.9","user-agent":"GomoGieSourceMonitor/1.0"},signal:AbortSignal.timeout(5000),redirect:"follow"});
        if(home.ok){
          const page=(await home.text()).slice(0,200000);
          for(const match of page.matchAll(/<link\b[^>]*>/gi)){
            const tag=match[0],rel=tag.match(/\brel=["']([^"']+)["']/i)?.[1]||"",type=tag.match(/\btype=["']([^"']+)["']/i)?.[1]||"",href=tag.match(/\bhref=["']([^"']+)["']/i)?.[1]||"";
            if(/alternate/i.test(rel)&&/(rss|atom|xml)/i.test(type)&&href){try{const u=new URL(href.replace(/&amp;/g,"&"),origin+"/");if(u.origin===origin)candidates.add(u.href)}catch{}}
          }
        }
      }catch{}
      for(const pathName of ["/feed/","/feed","/rss/","/rss.xml","/feed.xml","/atom.xml"])candidates.add(new URL(pathName,origin).href);
      candidates.delete(current.href);
      const ranked=[];
      for(const candidateUrl of [...candidates].slice(0,7)){
        try{
          const inspected=await inspectPulseFeed(candidateUrl,source.contentType||"article");
          if(!inspected.ok)continue;
          const tokens=source.name.toLowerCase().split(/[^a-z0-9]+/).filter(x=>x.length>2);
          const overlap=tokens.filter(token=>(inspected.title||"").toLowerCase().includes(token)).length;
          const relevanceScore=Math.min(100,65+Math.min(25,overlap*12)+(new URL(inspected.feedUrl).hostname===current.hostname?10:0));
          ranked.push({...inspected,relevanceScore,relevance:relevanceScore>=85?"High":relevanceScore>=70?"Likely":"Review"});
        }catch{}
      }
      return ranked.sort((a,b)=>b.relevanceScore-a.relevanceScore).slice(0,5);
    }
    const newsSourceActionMatch=path.match(/^\/v1\/developer\/news\/sources\/([^/]+)\/action$/);
    if(newsSourceActionMatch&&method==="POST"){
      if(!["super_admin","admin","moderator"].includes(admin.role))return json({error:"insufficient_permissions"},403);
      const sourceId=decodeURIComponent(newsSourceActionMatch[1]),input=await readJson(request,4096),action=String(input?.action||"");
      const source=await env.DB.prepare("SELECT id,name,feed_url,active FROM gomogie_news_sources WHERE id=?").bind(sourceId).first();
      if(!source)return json({error:"source_not_found"},404);
      const sourceMeta=NEWS_FEEDS.find(feed=>feed.id===sourceId);
      if(!sourceMeta)return json({error:"source_type_unknown"},422);
      const now=new Date().toISOString();let outcome={action,sourceId};
      if(action==="discover"){
        const candidates=await discoverPulseFeedAlternatives({...source,contentType:sourceMeta.contentType});
        outcome={...outcome,ok:true,candidateCount:candidates.length,candidates,message:candidates.length?"Verified same-domain RSS/Atom alternatives found. Choose one to replace the feed.":"No verified RSS/Atom alternative found on this domain. No source was changed."};
      }else if(action==="replace"){
        const candidateUrl=String(input?.feedUrl||"").trim();
        if(!candidateUrl||candidateUrl.length>2048)return json({error:"invalid_feed_url"},400);
        let candidateOrigin;
        try{candidateOrigin=new URL(candidateUrl).origin}catch{return json({error:"invalid_feed_url"},400)}
        if(candidateOrigin!==new URL(source.feed_url).origin)return json({error:"candidate_must_match_source_domain"},400);
        let inspected;
        try{inspected=await inspectPulseFeed(candidateUrl,sourceMeta.contentType)}catch(error){return json({error:"candidate_feed_invalid",message:String(error.message||error).slice(0,200)},400)}
        if(!inspected.ok)return json({error:"candidate_feed_not_valid",httpStatus:inspected.httpStatus,itemCount:inspected.itemCount},422);
        await env.DB.prepare("UPDATE gomogie_news_sources SET feed_url=?,active=1,last_error=NULL WHERE id=?").bind(inspected.feedUrl,sourceId).run();
        await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,retired_at,retirement_reason,updated_at) VALUES (?,0,NULL,NULL,?) ON CONFLICT(source_id) DO UPDATE SET consecutive_failures=0,last_failure_code=NULL,last_failure_message=NULL,retired_at=NULL,retirement_reason=NULL,updated_at=excluded.updated_at").bind(sourceId,now).run();
        outcome={...outcome,ok:true,feedUrl:inspected.feedUrl,itemCount:inspected.itemCount,message:"Verified alternative feed saved and source reactivated. Historical articles are preserved."};
      }else if(action==="test"){
        try{
          const inspected=await inspectPulseFeed(source.feed_url,sourceMeta.contentType);
          outcome={...outcome,ok:inspected.ok,httpStatus:inspected.httpStatus,itemCount:inspected.itemCount||0,feedUrl:inspected.feedUrl||source.feed_url,message:!inspected.httpStatus?"No HTTP response":!inspected.ok?"Response is not a valid RSS/Atom feed with entries":"Feed is reachable and contains valid RSS/Atom entries"};
        }catch(error){outcome={...outcome,ok:false,httpStatus:0,itemCount:0,message:String(error.message||error).slice(0,240)}}
      }else if(action==="deactivate"){
        await env.DB.prepare("UPDATE gomogie_news_sources SET active=0 WHERE id=?").bind(sourceId).run();
        outcome={...outcome,ok:true,message:"Source deactivated. Historical articles are preserved."};
      }else if(action==="activate"){
        const inspected=await inspectPulseFeed(source.feed_url,sourceMeta.contentType);
        if(!inspected.ok)return json({error:"source_feed_not_valid",httpStatus:inspected.httpStatus,itemCount:inspected.itemCount||0,message:"Source remains inactive until a valid RSS/Atom feed with entries is verified."},422);
        await env.DB.prepare("UPDATE gomogie_news_sources SET active=1,last_error=NULL WHERE id=?").bind(sourceId).run();
        await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,retired_at,retirement_reason,updated_at) VALUES (?,0,NULL,NULL,?) ON CONFLICT(source_id) DO UPDATE SET consecutive_failures=0,last_failure_at=NULL,last_failure_code=NULL,last_failure_message=NULL,retired_at=NULL,retirement_reason=NULL,updated_at=excluded.updated_at").bind(sourceId,now).run();
        outcome={...outcome,ok:true,feedUrl:inspected.feedUrl,itemCount:inspected.itemCount,message:"Source activated after successful RSS/Atom verification."};
      }else if(action==="retire"){
        await env.DB.prepare("UPDATE gomogie_news_sources SET active=0 WHERE id=?").bind(sourceId).run();
        await env.DB.prepare("INSERT INTO gomogie_news_source_lifecycle (source_id,consecutive_failures,retired_at,retirement_reason,updated_at) VALUES (?,0,?,?,?) ON CONFLICT(source_id) DO UPDATE SET retired_at=excluded.retired_at,retirement_reason=excluded.retirement_reason,updated_at=excluded.updated_at").bind(sourceId,now,String(input?.reason||"Retired by developer").slice(0,240),now).run();
        outcome={...outcome,ok:true,message:"Source retired from ingestion. Historical articles remain available."};
      }else return json({error:"unsupported_source_action"},400);
      if(["replace","retire","activate","deactivate"].includes(action)){
        const eventType=action==="replace"?"replaced":action==="retire"?"retired":action==="activate"?"activated":"deactivated";
        await recordNewsSourceEvent(env,{sourceId,sourceType:sourceMeta.contentType==="article"?"pulse":"watch",eventType,actorUserId:auth.sub,actorType:"admin",previousFeedUrl:source.feed_url,newFeedUrl:action==="replace"?(outcome.feedUrl||null):action==="retire"||action==="deactivate"?null:source.feed_url,reason:outcome.message||"Source action from Developer Console",createdAt:now});
      }
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer."+((NEWS_FEEDS.find(feed=>feed.id===sourceId)?.contentType||"article")==="article"?"pulse":"watch")+"_source."+action,((NEWS_FEEDS.find(feed=>feed.id===sourceId)?.contentType||"article")==="article"?"pulse":"watch")+"_source",sourceId,JSON.stringify(outcome),now).run().catch(()=>{});
      return json(outcome);
    }
    if (path === "/v1/developer/news/sources" && method === "GET") {
      if (!["super_admin","admin","moderator"].includes(admin.role)) return json({error:"insufficient_permissions"},403);
      try {
        const [sources,bySource,runDiagnostics,sourceEvents] = await Promise.all([
          env.DB.prepare("SELECT s.id,s.name,s.feed_url,s.active,s.last_checked_at,s.last_error,COALESCE(l.consecutive_failures,0) AS consecutive_failures,l.last_failure_at,l.last_failure_code,l.last_failure_message,l.retired_at,l.retirement_reason FROM gomogie_news_sources s LEFT JOIN gomogie_news_source_lifecycle l ON l.source_id=s.id ORDER BY s.name,s.id").all(),
          env.DB.prepare("SELECT s.id,COUNT(CASE WHEN n.status IN ('published','archived') THEN 1 END) AS published_count,MAX(n.published_at) AS latest_published_at,COUNT(CASE WHEN n.published_at>=datetime('now','-30 days') AND n.status IN ('published','archived') THEN 1 END) AS recent_30d_count,(SELECT title FROM gomogie_news_items x WHERE x.source_id=s.id ORDER BY x.published_at DESC LIMIT 1) AS latest_title FROM gomogie_news_sources s LEFT JOIN gomogie_news_items n ON n.source_id=s.id GROUP BY s.id").all(),
          env.DB.prepare("SELECT source_id,last_attempt_at,last_success_at,last_http_status,feed_item_count,accepted_count,upsert_changes,last_error FROM gomogie_news_source_runs").all(),
          env.DB.prepare("SELECT source_id,event_type,actor_type,previous_feed_url,new_feed_url,failure_code,reason,created_at FROM gomogie_news_source_events ORDER BY created_at DESC LIMIT 300").all()
        ]);
        const statsBySource = new Map((bySource.results || []).map(row => [row.id,row]));
        const runsBySource = new Map((runDiagnostics.results || []).map(row => [row.source_id,row]));
        const eventsBySource = new Map();
        for(const event of sourceEvents.results||[])if(!eventsBySource.has(event.source_id))eventsBySource.set(event.source_id,event);
        return json({checkedAt:new Date().toISOString(),schedule:"*/15 * * * *",sources:(sources.results || []).map(row=>{
          const stats=statsBySource.get(row.id)||{},run=runsBySource.get(row.id)||{},event=eventsBySource.get(row.id)||null;
          const latestPublishedAt=stats.latest_published_at||null;const daysSinceArticle=latestPublishedAt?Math.max(0,Math.floor((Date.now()-new Date(latestPublishedAt).getTime())/86400000)):null;const recentArticleCount=Number(stats.recent_30d_count||0);const consecutiveFailures=Number(row.consecutive_failures||0);const stale=Boolean(row.active&&(!latestPublishedAt||daysSinceArticle>=30));const noArticles=Boolean(!latestPublishedAt);const healthScore=Math.max(0,Math.min(100,(recentArticleCount>=10?100:recentArticleCount>=4?85:recentArticleCount>=1?65:0)-(consecutiveFailures*12)-(stale?25:0)));const replacementPending=event?.event_type==="replaced"&&Boolean(row.active)&&(!run.last_success_at||Date.parse(run.last_success_at)<Date.parse(event.created_at));const recommendation=event?.event_type==="replaced"&&!row.active?"Replaced: preserve archive; compatible replacement is active":replacementPending?"Replacement pending first successful ingestion":Boolean(row.retired_at)?"Retired: preserve archive; source is excluded from ingestion":!row.active&&consecutiveFailures>0?"Failed: inactive after repeated failures; verify a replacement before reactivation":!row.active?"Inactive: manually deactivated":consecutiveFailures>=3?"Repeated feed failures: retry or find a verified replacement":stale?"Stale: no items in the last 30 days; review relevance and replace if needed":recentArticleCount===0?"No recent items: monitor and compare with alternatives":"Healthy: continue monitoring";const registryFeed=NEWS_FEEDS.find(feed=>feed.id===row.id);const sourceType=registryFeed?.contentType==="article"?"pulse":registryFeed?"watch":"unknown";return {id:row.id,name:row.name,sourceType,contentType:registryFeed?.contentType||"unknown",language:registryFeed?.language||null,feedUrl:row.feed_url,active:Boolean(row.active),consecutiveFailures,healthScore,recentArticleCount,lastFailureAt:row.last_failure_at||null,lastFailureCode:row.last_failure_code||null,lastFailureMessage:row.last_failure_message||null,retiredAt:row.retired_at||null,retirementReason:row.retirement_reason||null,lastCheckedAt:row.last_checked_at||null,lastError:row.last_error||null,lastAttemptAt:run.last_attempt_at||null,lastSuccessAt:run.last_success_at||null,lastHttpStatus:run.last_http_status??null,feedItemCount:Number(run.feed_item_count||0),acceptedCount:Number(run.accepted_count||0),upsertChanges:Number(run.upsert_changes||0),runError:run.last_error||null,publishedCount:Number(stats.published_count||0),latestPublishedAt,latestTitle:stats.latest_title||null,daysSinceArticle,stale,noArticles,recommendation,lastEvent:event?{eventType:event.event_type,actorType:event.actor_type,previousFeedUrl:event.previous_feed_url||null,newFeedUrl:event.new_feed_url||null,failureCode:event.failure_code||null,reason:event.reason||null,createdAt:event.created_at}:null};
        })});
      } catch(error) {
        return json({error:"developer_news_sources_unavailable",message:String(error.message||error).slice(0,240)},503);
      }
    }
    if (path === "/v1/developer/overview" && method === "GET") {
      const [users,activeUsers,posts,news,admins] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS total FROM users").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE status='active'").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM posts").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM gomogie_news_items").first(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM developer_admins").first()
      ]);
      const recentActivity=["super_admin","admin","analyst"].includes(admin.role)
        ? (await env.DB.prepare("SELECT id,action,target_type,target_id,details_json,created_at FROM developer_audit_logs ORDER BY created_at DESC LIMIT 20").all()).results||[]
        : [];
      return json({ metrics:{users:Number(users?.total||0),activeUsers:Number(activeUsers?.total||0),posts:Number(posts?.total||0),news:Number(news?.total||0),administrators:Number(admins?.total||0)},recentActivity,checkedAt:new Date().toISOString() });
    }
    if (path === "/v1/developer/settings" && method === "GET") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      const origins=(env.ALLOWED_ORIGINS||"").split(",").map(value=>value.trim()).filter(Boolean);
      const autoPosting=await getAdminAutoPostSettings(env);
      autoPosting.history=(await env.DB.prepare("SELECT action,details_json,created_at FROM developer_audit_logs WHERE action LIKE 'developer.auto_post.%' ORDER BY created_at DESC LIMIT 10").all()).results||[];
      return json({settings:{environment:env.APP_ENV||"unknown",publicRegistrationEnabled:env.ALLOW_REGISTRATION==="true",allowedOrigins:origins,mediaStorageConfigured:Boolean(env.MEDIA_BUCKET),databaseConfigured:Boolean(env.DB),developerBootstrapConfigured:Boolean(env.DEVELOPER_BOOTSTRAP_SECRET),scheduledJobsDeclared:true,scheduledJobsRuntimeVerified:false,autoPosting},checkedAt:new Date().toISOString()});
    }
    if (path === "/v1/developer/settings" && method === "PATCH") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      const input=await readJson(request,4096),patch=input?.autoPosting;
      if(!patch||typeof patch!=="object"||Array.isArray(patch))return json({error:"validation_error"},400);
      const current=await getAdminAutoPostSettings(env);
      const enabled=patch.enabled===undefined?current.enabled:patch.enabled;
      const intervalMinutes=patch.intervalMinutes===undefined?current.intervalMinutes:Number(patch.intervalMinutes);
      const maxPosts=patch.maxPosts===undefined?current.maxPosts:Number(patch.maxPosts);
      const sectionMode=patch.sectionMode===undefined?current.sectionMode:patch.sectionMode;
      if(typeof enabled!=="boolean"||![15,30,60,180,360,720,1440].includes(intervalMinutes)||![1,2].includes(maxPosts)||!["pulse","watch","both"].includes(sectionMode))return json({error:"validation_error",message:"Choose a supported frequency, post limit and content section."},400);
      const now=Date.now(),updatedAt=new Date(now).toISOString();
      await env.DB.prepare("UPDATE gomogie_admin_auto_post_settings SET enabled=?,interval_minutes=?,max_posts=?,section_mode=?,next_run_at_ms=?,updated_at=? WHERE id=1").bind(enabled?1:0,intervalMinutes,maxPosts,sectionMode,enabled?now+intervalMinutes*60000:null,updatedAt).run();
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.auto_post.settings_updated","admin_auto_post","1",JSON.stringify({enabled,intervalMinutes,maxPosts,sectionMode}),updatedAt).run();
      return json({saved:true,autoPosting:await getAdminAutoPostSettings(env)});
    }
    if (path === "/v1/developer/auto-post/publish-now" && method === "POST") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      try{const result=await runAdminAutoPost(env,{manual:true});await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.auto_post.manual_publish","admin_auto_post","1",JSON.stringify(result),new Date().toISOString()).run();return json({ok:true,result})}
      catch(error){console.error("Manual admin auto-post failed:",error);return json({error:"auto_post_failed",message:"Unable to publish the scheduled discovery posts. Please try again."},500)}
    }
    if (path === "/v1/developer/system" && method === "GET") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      const checks = { database:"unavailable", mediaStorage:"unavailable" };
      try { await env.DB.prepare("SELECT 1 AS ready").first(); checks.database="available"; } catch {}
      try { if (env.MEDIA_BUCKET) { await env.MEDIA_BUCKET.list({limit:1}); checks.mediaStorage="available"; } } catch {}
      return json({checks,checkedAt:new Date().toISOString(),environment:env.APP_ENV||"unknown"});
    }
    if (path === "/v1/developer/users" && method === "GET") {
      if (!["super_admin","admin","support"].includes(admin.role)) return json({error:"insufficient_permissions"},403);
      const q=(url.searchParams.get("q")||"").trim().slice(0,80);
      const status=(url.searchParams.get("status")||"").trim();
      const limit=Math.max(1,Math.min(50,Number(url.searchParams.get("limit")||25)||25));
      const offset=Math.max(0,Math.min(10000,Number(url.searchParams.get("offset")||0)||0));
      const validStatuses=["active","deactivated","pending_deletion","suspended"];
      if(status&&!validStatuses.includes(status))return json({error:"validation_error",message:"Status filter tidak sah."},400);
      const rows=await env.DB.prepare(
        "SELECT u.id,u.username,u.status,u.created_at,p.display_name,p.avatar_url,"+
        "(SELECT COUNT(*) FROM posts po WHERE po.user_id=u.id AND po.status='published') post_count,"+
        "EXISTS(SELECT 1 FROM developer_admins da WHERE da.user_id=u.id) is_developer "+
        "FROM users u LEFT JOIN profiles p ON p.user_id=u.id "+
        "WHERE (?='' OR u.username LIKE '%'||?||'%' OR p.display_name LIKE '%'||?||'%') "+
        "AND (?='' OR u.status=?) ORDER BY u.created_at DESC LIMIT ? OFFSET ?"
      ).bind(q,q,q,status,status,limit,offset).all();
      const total=await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM users u LEFT JOIN profiles p ON p.user_id=u.id "+
        "WHERE (?='' OR u.username LIKE '%'||?||'%' OR p.display_name LIKE '%'||?||'%') AND (?='' OR u.status=?)"
      ).bind(q,q,q,status,status).first();
      return json({items:(rows.results||[]).map(u=>({...u,is_developer:Boolean(u.is_developer),post_count:Number(u.post_count||0)})),total:Number(total?.total||0),limit,offset});
    }
    const userUsernameMatch=path.match(/^\/v1\/developer\/users\/([0-9a-f-]+)\/username$/i);
    if(userUsernameMatch&&method==="PATCH"){
      if(admin.role!=="super_admin")return json({error:"insufficient_permissions"},403);
      let targetId;try{targetId=decodeURIComponent(userUsernameMatch[1])}catch{return json({error:"validation_error"},400)}
      const input=await readJson(request,4096);
      const username=typeof input?.username==="string"?input.username.trim():"";
      if(!/^[A-Za-z0-9_]{3,24}$/.test(username))return json({error:"validation_error",message:"Username must be 3–24 characters and use only letters, numbers or underscores."},400);
      const target=await env.DB.prepare("SELECT id,username FROM users WHERE id=?").bind(targetId).first();
      if(!target)return json({error:"user_not_found"},404);
      if(target.username===username)return json({ok:true,unchanged:true,userId:targetId,username,previousUsername:target.username});
      const duplicate=await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?").bind(username,targetId).first();
      if(duplicate)return json({error:"username_taken",message:"That username is already in use."},409);
      const now=new Date().toISOString();
      try{
        await env.DB.batch([
          env.DB.prepare("UPDATE users SET username=?,updated_at=? WHERE id=?").bind(username,now,targetId),
          env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.user.username_changed","account",targetId,JSON.stringify({from:target.username,to:username}),now)
        ]);
      }catch(error){
        if(/unique constraint|constraint failed/i.test(String(error?.message||error)))return json({error:"username_taken",message:"That username is already in use."},409);
        throw error;
      }
      return json({ok:true,userId:targetId,username,previousUsername:target.username,updatedAt:now});
    }
    const userStatusMatch=path.match(/^\/v1\/developer\/users\/([0-9a-f-]+)\/status$/i);
    if(userStatusMatch&&method==="PATCH"){
      if(!["super_admin","admin"].includes(admin.role))return json({error:"insufficient_permissions"},403);
      let targetId;try{targetId=decodeURIComponent(userStatusMatch[1])}catch{return json({error:"validation_error"},400)}
      if(targetId===auth.sub)return json({error:"self_status_change_blocked",message:"Anda tidak boleh mengubah status akaun sendiri melalui Developer Console."},409);
      const input=await readJson(request,4096),status=input?.status;
      if(!["active","deactivated"].includes(status))return json({error:"validation_error",message:"Status akaun hanya boleh Active atau Deactivated."},400);
      const target=await env.DB.prepare("SELECT u.id,u.status,da.role developer_role FROM users u LEFT JOIN developer_admins da ON da.user_id=u.id WHERE u.id=?").bind(targetId).first();
      if(!target)return json({error:"user_not_found"},404);
      if(target.status==="pending_deletion")return json({error:"deletion_in_progress",message:"Akaun dalam tempoh pemadaman 30 hari tidak boleh diubah melalui tindakan ini."},409);
      if(target.developer_role&&admin.role!=="super_admin")return json({error:"owner_required",message:"Hanya Owner boleh mengubah status akaun Developer."},403);
      const now=new Date().toISOString();
      const result=await env.DB.prepare("UPDATE users SET status=?,session_version=session_version+1,updated_at=? WHERE id=? AND status IN ('active','deactivated')").bind(status,now,targetId).run();
      if(!Number(result?.meta?.changes||0))return json({error:"status_update_not_applied"},409);
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.user.status_changed","account",targetId,JSON.stringify({from:target.status,to:status}),now).run();
      return json({ok:true,userId:targetId,status});
    }
    if (path === "/v1/developer/reports" && method === "GET") {
      if (!["super_admin","admin","moderator"].includes(admin.role)) return json({error:"insufficient_permissions"},403);
      const status=(url.searchParams.get("status")||"open").trim();
      if(!["open","reviewed","dismissed","actioned","all"].includes(status))return json({error:"validation_error"},400);
      const rows=await env.DB.prepare(
        "SELECT r.id,r.community_id,r.reporter_id,r.target_type,r.target_id,r.reason,r.status,r.created_at,r.reviewed_at,"+
        "c.name community_name,u.username reporter_username "+
        "FROM community_reports r JOIN communities c ON c.id=r.community_id JOIN users u ON u.id=r.reporter_id "+
        "WHERE (?='all' OR r.status=?) ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 100"
      ).bind(status,status).all();
      return json({items:rows.results||[]});
    }
    const reportMatch=path.match(/^\/v1\/developer\/reports\/([0-9a-f-]+)$/i);
    if(reportMatch&&method==="PATCH"){
      if(!["super_admin","admin","moderator"].includes(admin.role))return json({error:"insufficient_permissions"},403);
      const input=await readJson(request,4096),status=input?.status;
      if(!["reviewed","dismissed","actioned"].includes(status))return json({error:"validation_error",message:"Status laporan tidak sah."},400);
      const id=reportMatch[1],now=new Date().toISOString();
      const target=await env.DB.prepare("SELECT id,status FROM community_reports WHERE id=?").bind(id).first();
      if(!target)return json({error:"report_not_found"},404);
      await env.DB.prepare("UPDATE community_reports SET status=?,reviewed_by=?,reviewed_at=? WHERE id=?").bind(status,auth.sub,now,id).run();
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.report."+status,"community_report",id,JSON.stringify({from:target.status,to:status}),now).run();
      return json({ok:true,id,status,reviewedAt:now});
    }
    if (path === "/v1/developer/analytics" && method === "GET") {
      if (!["super_admin","admin","analyst"].includes(admin.role)) return json({error:"insufficient_permissions"},403);
      const [users,posts,communities,openReports,trendUsers,trendPosts]=await Promise.all([
        env.DB.prepare("SELECT COUNT(*) total FROM users").first(),
        env.DB.prepare("SELECT COUNT(*) total FROM posts WHERE status='published'").first(),
        env.DB.prepare("SELECT COUNT(*) total FROM communities").first(),
        env.DB.prepare("SELECT COUNT(*) total FROM community_reports WHERE status='open'").first(),
        env.DB.prepare("SELECT date(created_at) day,COUNT(*) total FROM users WHERE created_at>=datetime('now','-13 days') GROUP BY date(created_at) ORDER BY day").all(),
        env.DB.prepare("SELECT date(created_at) day,COUNT(*) total FROM posts WHERE created_at>=datetime('now','-13 days') GROUP BY date(created_at) ORDER BY day").all()
      ]);
      return json({totals:{users:Number(users?.total||0),publishedPosts:Number(posts?.total||0),communities:Number(communities?.total||0),openReports:Number(openReports?.total||0)},daily:{users:trendUsers.results||[],posts:trendPosts.results||[]},checkedAt:new Date().toISOString()});
    }
    if (path === "/v1/developer/audit" && method === "GET") {
      if (!["super_admin","admin","analyst"].includes(admin.role)) return json({error:"insufficient_permissions"},403);
      const q=(url.searchParams.get("q")||"").trim().slice(0,100);
      const action=(url.searchParams.get("action")||"").trim().slice(0,80);
      const actorRole=(url.searchParams.get("role")||"").trim();
      const targetType=(url.searchParams.get("targetType")||"").trim().slice(0,60);
      const from=(url.searchParams.get("from")||"").trim();
      const to=(url.searchParams.get("to")||"").trim();
      const validDate=value=>{if(!value)return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const parsed=new Date(value+"T00:00:00Z");return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value};
      if(!validDate(from)||!validDate(to)||from&&to&&from>to||actorRole&&!["super_admin","admin","moderator","support","analyst","none"].includes(actorRole))return json({error:"validation_error",message:"Choose a valid date range and administrator role."},400);
      const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")||50)||50));
      const offset=Math.max(0,Math.min(10000,Number(url.searchParams.get("offset")||0)||0));
      const clauses=["(?='' OR a.action LIKE '%'||?||'%' OR a.target_type LIKE '%'||?||'%' OR a.target_id LIKE '%'||?||'%' OR a.actor_user_id LIKE '%'||?||'%' OR u.username LIKE '%'||?||'%')","(?='' OR a.action LIKE '%'||?||'%')","(?='' OR a.target_type=?)","(?='' OR date(a.created_at)>=date(?))","(?='' OR date(a.created_at)<=date(?))","(?=' ' OR ?=' ' OR (?='none' AND da.role IS NULL) OR da.role=?)"];
      const where="WHERE "+clauses.join(" AND ");
      const binds=[q,q,q,q,q,q,action,action,targetType,targetType,from,from,to,to,actorRole||" ",actorRole||" ",actorRole||" ",actorRole||" "];
      const join=" FROM developer_audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN developer_admins da ON da.user_id=a.actor_user_id ";
      const rows=await env.DB.prepare("SELECT a.id,a.actor_user_id,COALESCE(u.username,'Unknown account') AS actor_username,da.role AS actor_role,a.action,a.target_type,a.target_id,a.details_json,a.created_at"+join+where+" ORDER BY a.created_at DESC,a.id DESC LIMIT ? OFFSET ?").bind(...binds,limit,offset).all();
      const total=await env.DB.prepare("SELECT COUNT(*) AS total"+join+where).bind(...binds).first();
      const today=await env.DB.prepare("SELECT COUNT(*) AS total,COUNT(DISTINCT actor_user_id) AS actors,COUNT(CASE WHEN action LIKE '%.failed%' OR action LIKE '%.denied%' OR action LIKE '%.blocked%' OR action LIKE '%.rejected%' THEN 1 END) AS failed,COUNT(CASE WHEN action LIKE 'developer.admin.%' OR action LIKE '%status_changed%' OR action LIKE '%username%' OR action LIKE '%revok%' OR action LIKE '%grant%' OR action LIKE '%settings_updated%' OR action LIKE '%manual_publish%' THEN 1 END) AS risky FROM developer_audit_logs WHERE date(created_at)=date('now')").first();
      const summary=today||{};
      const exportAll=url.searchParams.get("export")==="1";
      if(exportAll){
        const exported=await env.DB.prepare("SELECT a.id,a.actor_user_id,COALESCE(u.username,'Unknown account') AS actor_username,da.role AS actor_role,a.action,a.target_type,a.target_id,a.details_json,a.created_at"+join+where+" ORDER BY a.created_at DESC,a.id DESC LIMIT 5000").bind(...binds).all();
        return json({items:exported.results||[],total:Number(total?.total||0),exportLimit:5000,summary:{today:Number(summary.total||0),actorsToday:Number(summary.actors||0),failedToday:Number(summary.failed||0),riskyToday:Number(summary.risky||0)}});
      }
      return json({items:rows.results||[],total:Number(total?.total||0),limit,offset,summary:{today:Number(summary.total||0),actorsToday:Number(summary.actors||0),failedToday:Number(summary.failed||0),riskyToday:Number(summary.risky||0)}});
    }
    if (path === "/v1/developer/admins" && method === "GET") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      const rows=await env.DB.prepare("SELECT da.user_id,da.role,da.granted_by,da.created_at,u.username,p.display_name FROM developer_admins da JOIN users u ON u.id=da.user_id LEFT JOIN profiles p ON p.user_id=da.user_id ORDER BY CASE da.role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 WHEN 'support' THEN 3 ELSE 4 END,da.created_at ASC").all();
      return json({items:rows.results||[]});
    }
    if (path === "/v1/developer/admins" && method === "POST") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      const input=await readJson(request,4096),username=typeof input?.username==="string"?input.username.trim():"",role=input?.role;
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username) || !["admin","moderator","support","analyst"].includes(role)) return json({error:"validation_error",message:"Username atau role tidak sah."},400);
      const target=await env.DB.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE").bind(username).first();
      if (!target) return json({error:"user_not_found",message:"Akaun GomoGie tidak ditemui."},404);
      const now=new Date().toISOString(),id=crypto.randomUUID();
      const existingAdmin=await env.DB.prepare("SELECT role FROM developer_admins WHERE user_id=?").bind(target.id).first();
      if (existingAdmin) return json({error:"already_developer_admin",message:"Pengguna ini sudah mempunyai akses Developer."},409);
      let result;
      try {
        result=await env.DB.prepare("INSERT INTO developer_admins(user_id,role,granted_by,created_at) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM developer_admins WHERE user_id=? AND role='super_admin')").bind(target.id,role,auth.sub,now,auth.sub).run();
      } catch(error) {
        const duplicate=await env.DB.prepare("SELECT role FROM developer_admins WHERE user_id=?").bind(target.id).first();
        if (duplicate) return json({error:"already_developer_admin",message:"Pengguna ini sudah mempunyai akses Developer."},409);
        throw error;
      }
      if (!Number(result?.meta?.changes||0)) return json({error:"owner_required",message:"Akses Owner diperlukan untuk memberikan peranan Developer."},403);
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(id,auth.sub,"developer.admin.grant","account",target.id,JSON.stringify({username:target.username,role}),now).run();
      return json({ok:true,user:{id:target.id,username:target.username,role}},201);
    }
    const adminRoleMatch=path.match(/^\/v1\/developer\/admins\/([^/]+)\/role$/);
    if (adminRoleMatch && method === "PUT") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      let targetId;try{targetId=decodeURIComponent(adminRoleMatch[1])}catch{return json({error:"validation_error"},400)}
      const input=await readJson(request,4096),role=input?.role;
      if (!["admin","moderator","support","analyst"].includes(role)) return json({error:"validation_error",message:"Role tidak sah."},400);
      const target=await env.DB.prepare("SELECT user_id,role FROM developer_admins WHERE user_id=?").bind(targetId).first();
      if (!target) return json({error:"developer_admin_not_found"},404);
      if (target.role==="super_admin") return json({error:"owner_role_protected",message:"Role Owner utama tidak boleh diubah melalui pengurusan administrator."},409);
      const now=new Date().toISOString();
      const result=await env.DB.prepare("UPDATE developer_admins SET role=? WHERE user_id=? AND role<>'super_admin' AND EXISTS (SELECT 1 FROM developer_admins WHERE user_id=? AND role='super_admin')").bind(role,targetId,auth.sub).run();
      if (!Number(result?.meta?.changes||0)) return json({error:"update_not_applied"},409);
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.admin.role_changed","account",targetId,JSON.stringify({from:target.role,to:role}),now).run();
      return json({ok:true,user_id:targetId,role});
    }
    const adminTargetMatch=path.match(/^\/v1\/developer\/admins\/([^/]+)$/);
    if (adminTargetMatch && method === "DELETE") {
      if (admin.role !== "super_admin") return json({error:"insufficient_permissions"},403);
      let targetId;try{targetId=decodeURIComponent(adminTargetMatch[1])}catch{return json({error:"validation_error"},400)}
      const target=await env.DB.prepare("SELECT user_id,role FROM developer_admins WHERE user_id=?").bind(targetId).first();
      if (!target) return json({error:"developer_admin_not_found"},404);
      if (target.role==="super_admin") return json({error:"owner_role_protected",message:"Akses Owner utama tidak boleh ditarik balik melalui pengurusan administrator."},409);
      const now=new Date().toISOString();
      const result=await env.DB.prepare("DELETE FROM developer_admins WHERE user_id=? AND role<>'super_admin' AND EXISTS (SELECT 1 FROM developer_admins WHERE user_id=? AND role='super_admin')").bind(targetId,auth.sub).run();
      if (!Number(result?.meta?.changes||0)) return json({error:"revoke_not_applied"},409);
      await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),auth.sub,"developer.admin.revoked","account",targetId,JSON.stringify({previous_role:target.role}),now).run();
      return json({ok:true,user_id:targetId});
    }
    return json({error:"not_found"},404);
  }

  if (path === "/v1/account/username" && method === "PUT") {
    const input = await readJson(request), username = typeof input?.username === "string" ? input.username.trim() : "";
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username) || typeof input?.password !== "string") return json({ error: "validation_error", message: "Username mesti 3–24 aksara, menggunakan huruf, nombor atau underscore." }, 400);
    const account = await env.DB.prepare("SELECT password_hash,session_version FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!account || !(await passwordVerify(input.password, account.password_hash))) return json({ error: "password_incorrect", message: "Kata laluan semasa tidak tepat." }, 403);
    const duplicate = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?").bind(username, auth.sub).first();
    if (duplicate) return json({ error: "username_taken", message: "Username ini sudah digunakan." }, 409);
    await env.DB.prepare("UPDATE users SET username=?,updated_at=? WHERE id=?").bind(username, new Date().toISOString(), auth.sub).run();
    const user = { id: auth.sub, username, session_version: account.session_version };
    return json({ user, accessToken: await signToken(user, env, 2592000) });
  }

  if (path === "/v1/account/password" && method === "PUT") {
    const input = await readJson(request);
    if (!input || typeof input.currentPassword !== "string" || typeof input.newPassword !== "string" || input.newPassword.length < 9 || input.newPassword.length > 128) return json({ error: "validation_error", message: "Kata laluan baharu mesti 9–128 aksara." }, 400);
    const account = await env.DB.prepare("SELECT password_hash FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!account || !(await passwordVerify(input.currentPassword, account.password_hash))) return json({ error: "password_incorrect", message: "Kata laluan semasa tidak tepat." }, 403);
    await env.DB.prepare("UPDATE users SET password_hash=?,session_version=session_version+1,updated_at=? WHERE id=?").bind(await passwordHash(input.newPassword), new Date().toISOString(), auth.sub).run();
    const updated = await env.DB.prepare("SELECT id,username,session_version FROM users WHERE id=?").bind(auth.sub).first();
    return json({ updated: true, accessToken: await signToken(updated, env, 2592000) });
  }

  if (path === "/v1/account/logout-all" && method === "POST") {
    const input = await readJson(request);
    if (typeof input?.password !== "string") return json({ error: "validation_error", message: "Masukkan kata laluan untuk mengesahkan tindakan." }, 400);
    const account = await env.DB.prepare("SELECT password_hash FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!account || !(await passwordVerify(input.password, account.password_hash))) return json({ error: "password_incorrect", message: "Kata laluan semasa tidak tepat." }, 403);
    await env.DB.prepare("UPDATE users SET session_version=session_version+1,updated_at=? WHERE id=?").bind(new Date().toISOString(),auth.sub).run();
    const updated = await env.DB.prepare("SELECT id,username,session_version FROM users WHERE id=?").bind(auth.sub).first();
    return json({ revokedOtherSessions: true, accessToken: await signToken(updated,env,2592000) });
  }

  if (path === "/v1/account/deactivate" && method === "POST") {
    const input = await readJson(request);
    if (typeof input?.password !== "string") return json({ error: "validation_error", message: "Masukkan kata laluan untuk mengesahkan tindakan." }, 400);
    const account = await env.DB.prepare("SELECT password_hash FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!account || !(await passwordVerify(input.password, account.password_hash))) return json({ error: "password_incorrect", message: "Kata laluan semasa tidak tepat." }, 403);
    await env.DB.prepare("UPDATE users SET status='deactivated',session_version=session_version+1,updated_at=? WHERE id=?").bind(new Date().toISOString(), auth.sub).run();
    return json({ deactivated: true, message: "Akaun dinyahaktifkan. Log masuk semula untuk mengaktifkannya." });
  }

  if (path === "/v1/account/delete" && method === "POST") {
    const input = await readJson(request);
    if (input?.confirmation !== "DELETE" || typeof input.password !== "string") return json({ error: "confirmation_required", message: "Taip DELETE dan masukkan kata laluan untuk meneruskan." }, 400);
    const account = await env.DB.prepare("SELECT password_hash FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!account || !(await passwordVerify(input.password, account.password_hash))) return json({ error: "password_incorrect", message: "Kata laluan semasa tidak tepat." }, 403);
    const now = new Date(), scheduled = new Date(now.getTime() + 30 * 86400000);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET status='pending_deletion',session_version=session_version+1,updated_at=? WHERE id=?").bind(now.toISOString(), auth.sub),
      env.DB.prepare("INSERT INTO gomogie_account_deletion_requests (user_id,requested_at,scheduled_for,status) VALUES (?,?,?,'pending') ON CONFLICT(user_id) DO UPDATE SET requested_at=excluded.requested_at,scheduled_for=excluded.scheduled_for,status='pending'").bind(auth.sub, now.toISOString(), scheduled.toISOString())
    ]);
    return json({ deletionScheduled: true, scheduledFor: scheduled.toISOString(), recoveryDays: 30, message: "Permintaan pemadaman dijadualkan selepas 30 hari. Log masuk semula dalam tempoh ini untuk membatalkannya." });
  }

  if(path==="/v1/stories/video"&&method==="POST"){
    const declaredLength=Number(request.headers.get("content-length")||0);
    if(declaredLength>VIDEO_LIMIT+65536)return json({error:"file_size_invalid",message:"Saiz video maksimum ialah 50 MB."},413);
    if(!env.MEDIA_BUCKET)return json({error:"media_storage_unavailable"},503);
    const form=await request.formData(),file=form.get("file");
    if(!(file instanceof File)||!file.size||file.size>VIDEO_LIMIT)return json({error:"file_size_invalid",message:"Pilih video sehingga 50 MB."},413);
    const extension=String(file.name||"").split(".").pop().toLowerCase();
    const mimeType=file.type||({mp4:"video/mp4",mov:"video/quicktime"}[extension]||"");
    if(!["video/mp4","video/quicktime"].includes(mimeType))return json({error:"unsupported_video",message:"Format Story video yang disokong ialah MP4 atau MOV."},415);
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(!isMp4(bytes))return json({error:"unsupported_video",message:"Fail video bukan MP4/MOV yang sah."},415);
    const id=uuid(),now=new Date().toISOString(),key="users/"+auth.sub+"/stories/"+id+(mimeType==="video/quicktime"?".mov":".mp4");
    await env.MEDIA_BUCKET.put(key,bytes,{httpMetadata:{contentType:mimeType,cacheControl:"private, no-store"},customMetadata:{ownerId:auth.sub,purpose:"story-video"}});
    try{await env.DB.prepare("INSERT INTO gomogie_story_video_assets (id,owner_id,object_key,mime_type,size_bytes,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(id,auth.sub,key,mimeType,file.size,"ready",now).run()}
    catch(error){await env.MEDIA_BUCKET.delete(key);throw error}
    return json({video:{id,mimeType,size:file.size,createdAt:now}},201);
  }

  const storyVideoMatch=path.match(/^\/v1\/stories\/video\/([0-9a-f-]{36})$/i);
  if(storyVideoMatch&&method==="GET"){
    if(!env.MEDIA_BUCKET)return json({error:"media_storage_unavailable"},503);
    const asset=await env.DB.prepare(
      "SELECT v.object_key,v.size_bytes,v.mime_type FROM gomogie_user_stories s JOIN gomogie_story_video_assets v ON v.id=s.video_id JOIN users u ON u.id=s.user_id LEFT JOIN profiles p ON p.user_id=s.user_id WHERE s.video_id=? AND s.media_type='video' AND v.status='ready' AND u.status='active' AND (" +
      "s.user_id=? OR (s.visibility='public' AND COALESCE(p.is_private,0)=0) OR " +
      "(s.visibility='followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=s.user_id AND f.status='accepted')) OR " +
      "(s.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=s.user_id) OR (fr.recipient_id=? AND fr.requester_id=s.user_id))))" +
      ")"
    ).bind(storyVideoMatch[1],auth.sub,auth.sub,auth.sub,auth.sub).first();
    if(!asset)return json({error:"story_video_not_found"},404);
    const object=await env.MEDIA_BUCKET.get(asset.object_key);
    if(!object)return json({error:"story_video_not_found"},404);
    return new Response(object.body,{headers:{"content-type":asset.mime_type,"content-length":String(asset.size_bytes),"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
  }

  const storyMediaMatch=path.match(/^\/v1\/stories\/media\/([0-9a-f-]{36})$/i);
  if(storyMediaMatch&&method==="GET"){
    if(!env.MEDIA_BUCKET)return json({error:"media_storage_unavailable"},503);
    const asset=await env.DB.prepare(
      "SELECT m.object_key,m.mime_type,m.size_bytes FROM gomogie_user_stories s " +
      "JOIN gomogie_media_assets m ON m.id=s.media_id JOIN users u ON u.id=s.user_id " +
      "LEFT JOIN profiles p ON p.user_id=s.user_id WHERE s.media_id=? " +
      "AND m.status='ready' AND u.status='active' AND (" +
      "s.user_id=? OR (s.visibility='public' AND COALESCE(p.is_private,0)=0) OR " +
      "(s.visibility='followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=s.user_id AND f.status='accepted')) OR " +
      "(s.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=s.user_id) OR (fr.recipient_id=? AND fr.requester_id=s.user_id))))" +
      ")"
    ).bind(storyMediaMatch[1],auth.sub,auth.sub,auth.sub,auth.sub).first();
    if(!asset)return json({error:"story_media_not_found"},404);
    const object=await env.MEDIA_BUCKET.get(asset.object_key);
    if(!object)return json({error:"story_media_not_found"},404);
    return new Response(object.body,{headers:{"content-type":asset.mime_type,"content-length":String(asset.size_bytes),"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
  }

  if (path === "/v1/stories" && method === "GET") {
    const now = new Date().toISOString();
    const rows = await env.DB.prepare(
      "SELECT s.id,s.user_id,s.media_id,s.story_group_id,s.caption,s.visibility,s.media_type,s.video_id,s.music_json,s.created_at,s.expires_at,ma.created_at AS media_created_at,u.username,p.display_name,p.avatar_url " +
      "FROM gomogie_user_stories s JOIN users u ON u.id=s.user_id LEFT JOIN profiles p ON p.user_id=s.user_id " +
      "JOIN gomogie_media_assets ma ON ma.id=s.media_id LEFT JOIN gomogie_story_video_assets va ON va.id=s.video_id " +
      "WHERE u.status='active' AND ma.status='ready' AND (s.media_type='image' OR (s.media_type='video' AND va.status='ready')) AND (" +
      "s.user_id=? OR (s.visibility='public' AND COALESCE(p.is_private,0)=0) OR " +
      "(s.visibility='followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=s.user_id AND f.status='accepted')) OR " +
      "(s.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=s.user_id) OR (fr.recipient_id=? AND fr.requester_id=s.user_id))))" +
      ") ORDER BY s.created_at ASC LIMIT 200"
    ).bind(auth.sub,auth.sub,auth.sub,auth.sub).all();
    return json({items:assignLegacyMomentGroups(rows.results||[]).map(row=>({
      id:row.id,storyGroupId:row.resolvedStoryGroupId,userId:row.user_id,mediaId:row.media_id,url:storyMediaUrl(row.media_id),
      mediaType:row.media_type||"image",videoId:row.video_id||null,videoUrl:row.video_id?storyVideoUrl(row.video_id):null,
      music:(()=>{try{return JSON.parse(row.music_json||"{}")}catch{return null}})(),
      caption:row.caption||"",visibility:row.visibility,createdAt:row.created_at,expiresAt:row.expires_at,
      author:{id:row.user_id,username:row.username,displayName:row.display_name||row.username,avatarUrl:row.avatar_url||""}
    }))});
  }
  // Stories have no automatic expiry; only the owner DELETE route removes them.
  if (path === "/v1/stories" && method === "POST") {
    const input = await readJson(request,4096);
    const mediaId = typeof input?.mediaId === "string" && /^[0-9a-f-]{36}$/i.test(input.mediaId) ? input.mediaId : "";
    const videoId = typeof input?.videoId === "string" && /^[0-9a-f-]{36}$/i.test(input.videoId) ? input.videoId : "";
    const mediaType = input?.mediaType === "video" ? "video" : "image";
    const caption = typeof input?.caption === "string" ? input.caption.trim() : "";
    const visibility = ["public","followers","friends"].includes(input?.visibility) ? input.visibility : "public";
    const storyGroupId = typeof input?.storyGroupId === "string" && /^[0-9a-f-]{36}$/i.test(input.storyGroupId) ? input.storyGroupId : uuid();
    const rawMusic=input?.music&&typeof input.music==="object"&&!Array.isArray(input.music)?input.music:null;
    const musicStream=typeof rawMusic?.stream==="string"?rawMusic.stream:"";
    const musicSourceUrl=typeof rawMusic?.sourceUrl==="string"?rawMusic.sourceUrl:"";
    const musicLicense=typeof rawMusic?.license==="string"?rawMusic.license:"";
    const musicHostAllowed=value=>{try{const host=new URL(value).hostname.toLowerCase();return ["archive.org","wikimedia.org","jamendo.com","freesound.org","freemusicarchive.org","ccmixter.org"].some(domain=>host===domain||host.endsWith("."+domain))}catch{return false}};
    const validMusic=!!rawMusic&&typeof rawMusic.id==="string"&&rawMusic.id.length<=120&&typeof rawMusic.title==="string"&&rawMusic.title.trim().length>0&&rawMusic.title.length<=160&&typeof rawMusic.artist==="string"&&rawMusic.artist.length<=160&&musicHostAllowed(musicStream)&&musicHostAllowed(musicSourceUrl)&&/^(CC BY|CC BY-SA|CC0|Public domain)(?:\s|$)/i.test(musicLicense)&&!/by-nc|non.?commercial/i.test(musicLicense);
    if (!mediaId || caption.length > 500 || (mediaType==="video"&&!videoId) || (mediaType==="image"&&videoId) || (rawMusic&&!validMusic)) return json({error:"validation_error",message:"Media Story, video atau maklumat muzik tidak sah. Muzik mesti daripada katalog berlesen terbuka."},400);
    const media = await env.DB.prepare("SELECT id FROM gomogie_media_assets WHERE id=? AND owner_id=? AND purpose='post' AND media_context='post' AND status='ready'").bind(mediaId,auth.sub).first();
    if (!media) return json({error:"media_not_available",message:"Gambar atau poster Story tidak tersedia atau bukan milik akaun anda."},404);
    if(videoId){const video=await env.DB.prepare("SELECT id FROM gomogie_story_video_assets WHERE id=? AND owner_id=? AND status='ready'").bind(videoId,auth.sub).first();if(!video)return json({error:"video_not_available",message:"Video Story tidak tersedia atau bukan milik akaun anda."},404)}
    const id=uuid(),createdAt=new Date().toISOString(),expiresAt="9999-12-31T23:59:59.999Z",musicJson=validMusic?JSON.stringify({id:rawMusic.id,title:rawMusic.title.trim(),artist:rawMusic.artist.trim(),stream:musicStream,art:typeof rawMusic.art==="string"&&/^https:\/\//i.test(rawMusic.art)?rawMusic.art:"",license:musicLicense,source:typeof rawMusic.source==="string"?rawMusic.source.slice(0,80):"",sourceUrl:musicSourceUrl}):"{}";
    await env.DB.prepare("INSERT INTO gomogie_user_stories (id,user_id,media_id,video_id,media_type,music_json,caption,visibility,created_at,expires_at,story_group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(id,auth.sub,mediaId,videoId||null,mediaType,musicJson,caption,visibility,createdAt,expiresAt,storyGroupId).run();
    const user=await env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(auth.sub).first();
    return json({story:{id,storyGroupId,userId:auth.sub,mediaId,url:storyMediaUrl(mediaId),mediaType,videoId:videoId||null,videoUrl:videoId?storyVideoUrl(videoId):null,music:validMusic?JSON.parse(musicJson):null,caption,visibility,createdAt,expiresAt,author:{id:auth.sub,username:user?.username||"",displayName:user?.display_name||user?.username||"Member",avatarUrl:user?.avatar_url||""}}},201);
  }
  if (path === "/v1/stories/batch" && method === "DELETE") {
    const input = await readJson(request,8192);
    const rawIds = Array.isArray(input?.storyIds) ? input.storyIds : [];
    const storyIds = [...new Set(rawIds.filter(id => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))];
    if (!storyIds.length || storyIds.length > 30 || storyIds.length !== rawIds.length) {
      return json({error:"validation_error",message:"Senarai gambar Moment tidak sah."},400);
    }
    const placeholders = storyIds.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      "SELECT id,media_id,video_id FROM gomogie_user_stories WHERE user_id=? AND id IN (" + placeholders + ")"
    ).bind(auth.sub,...storyIds).all();
    const stories = rows.results || [];
    if (stories.length !== storyIds.length) return json({error:"story_not_found",message:"Satu atau lebih gambar Moment tidak ditemui atau bukan milik anda."},404);
    const mediaIds = [...new Set(stories.map(row => row.media_id).filter(Boolean))];
    const videoIds = [...new Set(stories.map(row => row.video_id).filter(Boolean))];
    const mediaRows = mediaIds.length ? await env.DB.prepare(
      "SELECT m.id,m.object_key,EXISTS (SELECT 1 FROM gomogie_post_media pm WHERE pm.media_id=m.id) AS image_attached_to_post," +
      "EXISTS (SELECT 1 FROM gomogie_user_stories other WHERE other.media_id=m.id AND other.id NOT IN (" + placeholders + ")) AS other_story_refs " +
      "FROM gomogie_media_assets m WHERE m.id IN (" + mediaIds.map(() => "?").join(",") + ")"
    ).bind(...storyIds,...mediaIds).all() : {results:[]};
    const videoRows = videoIds.length ? await env.DB.prepare(
      "SELECT v.id,v.object_key,EXISTS (SELECT 1 FROM gomogie_user_stories other WHERE other.video_id=v.id AND other.id NOT IN (" + placeholders + ")) AS other_story_refs " +
      "FROM gomogie_story_video_assets v WHERE v.id IN (" + videoIds.map(() => "?").join(",") + ")"
    ).bind(...storyIds,...videoIds).all() : {results:[]};
    const statements = [
      env.DB.prepare("DELETE FROM gomogie_user_stories WHERE user_id=? AND id IN (" + placeholders + ")").bind(auth.sub,...storyIds)
    ];
    if (mediaIds.length) statements.push(
      env.DB.prepare("DELETE FROM gomogie_media_assets WHERE owner_id=? AND media_context='post' AND id IN (" + mediaIds.map(() => "?").join(",") + ") AND NOT EXISTS (SELECT 1 FROM gomogie_post_media pm WHERE pm.media_id=gomogie_media_assets.id) AND NOT EXISTS (SELECT 1 FROM gomogie_user_stories other WHERE other.media_id=gomogie_media_assets.id)").bind(auth.sub,...mediaIds)
    );
    if (videoIds.length) statements.push(
      env.DB.prepare("DELETE FROM gomogie_story_video_assets WHERE owner_id=? AND id IN (" + videoIds.map(() => "?").join(",") + ") AND NOT EXISTS (SELECT 1 FROM gomogie_user_stories other WHERE other.video_id=gomogie_story_video_assets.id)").bind(auth.sub,...videoIds)
    );
    await env.DB.batch(statements);
    for (const media of mediaRows.results || []) {
      if (env.MEDIA_BUCKET && media.object_key && !media.image_attached_to_post && !media.other_story_refs) {
        try { await env.MEDIA_BUCKET.delete(media.object_key); }
        catch (error) { console.warn("GomoGie Moment image cleanup deferred",String(error?.message||error)); }
      }
    }
    for (const video of videoRows.results || []) {
      if (env.MEDIA_BUCKET && video.object_key && !video.other_story_refs) {
        try { await env.MEDIA_BUCKET.delete(video.object_key); }
        catch (error) { console.warn("GomoGie Moment video cleanup deferred",String(error?.message||error)); }
      }
    }
    return json({success:true,deletedCount:stories.length});
  }
  const storyMatch=path.match(/^\/v1\/stories\/([0-9a-f-]{36})$/i);
  if (storyMatch && method === "DELETE") {
    const story=await env.DB.prepare("SELECT s.media_id,s.video_id,m.object_key AS image_object_key,v.object_key AS video_object_key,EXISTS (SELECT 1 FROM gomogie_post_media pm WHERE pm.media_id=m.id) AS image_attached_to_post,(SELECT COUNT(*) FROM gomogie_user_stories other WHERE other.video_id=s.video_id AND other.id<>s.id) AS other_video_story_refs FROM gomogie_user_stories s JOIN gomogie_media_assets m ON m.id=s.media_id LEFT JOIN gomogie_story_video_assets v ON v.id=s.video_id WHERE s.id=? AND s.user_id=?").bind(storyMatch[1],auth.sub).first();
    if(!story)return json({error:"story_not_found"},404);
    try{if(env.MEDIA_BUCKET&&story.image_object_key&&!story.image_attached_to_post)await env.MEDIA_BUCKET.delete(story.image_object_key);if(env.MEDIA_BUCKET&&story.video_object_key&&!Number(story.other_video_story_refs||0))await env.MEDIA_BUCKET.delete(story.video_object_key)}catch(error){console.error("GomoGie story media deletion failed",String(error?.message||error));return json({error:"story_delete_failed",message:"Story belum dapat dipadam. Cuba semula."},503)}
    await env.DB.batch([
      env.DB.prepare("DELETE FROM gomogie_user_stories WHERE id=? AND user_id=?").bind(storyMatch[1],auth.sub),
      env.DB.prepare("DELETE FROM gomogie_media_assets WHERE id=? AND owner_id=? AND media_context='post' AND NOT EXISTS (SELECT 1 FROM gomogie_post_media pm WHERE pm.media_id=gomogie_media_assets.id)").bind(story.media_id,auth.sub),
      env.DB.prepare("DELETE FROM gomogie_story_video_assets WHERE id=? AND owner_id=? AND NOT EXISTS (SELECT 1 FROM gomogie_user_stories other WHERE other.video_id=gomogie_story_video_assets.id)").bind(story.video_id||"",auth.sub)
    ]);
    return json({success:true});
  }

  if (path === "/v1/auth/me" && method === "GET") {
    const user = await env.DB.prepare("SELECT id,email,username FROM users WHERE id=? AND status='active'").bind(auth.sub).first();
    if (!user) return json({ error: "unauthorized", message: "Akaun tidak aktif." }, 401);
    const profile = await env.DB.prepare("SELECT display_name,bio,avatar_url,cover_url,website,location,is_private FROM profiles WHERE user_id=?").bind(auth.sub).first();
    return json({
      user,
      profile: {
        displayName: profile?.display_name || user.username,
        bio: profile?.bio || "",
        avatarUrl: profile?.avatar_url || "",
        coverUrl: profile?.cover_url || "",
        website: profile?.website || "",
        location: profile?.location || "",
        isPrivate: Boolean(profile?.is_private)
      }
    });
  }

  if (path === "/v1/auth/remember" && method === "POST") {
    return json({ accessToken: await signToken(auth, env, 2592000), tokenType: "Bearer", expiresIn: 2592000 });
  }


  // Marketplace: persisted listings, bids, favourites and order requests.
  if (path === "/v1/marketplace" && method === "GET") {
    const type = url.searchParams.get("type") || "all";
    const mine = url.searchParams.get("mine") === "1";
    const q = (url.searchParams.get("q") || "").trim().slice(0,80);
    const limit = Math.min(40, Math.max(1, Number(url.searchParams.get("limit") || 24)));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
    const rows = await env.DB.prepare(
      "SELECT l.id,l.seller_id,l.title,l.description,l.category,l.listing_type,l.price_sen,l.currency,l.condition,l.image_url,l.location,l.status,l.ends_at,l.created_at,u.username seller_username,p.display_name seller_name,p.avatar_url seller_avatar," +
      "(SELECT COUNT(*) FROM gomogie_marketplace_bids b WHERE b.listing_id=l.id) bid_count," +
      "(SELECT MAX(b.amount_sen) FROM gomogie_marketplace_bids b WHERE b.listing_id=l.id) highest_bid," +
      "EXISTS(SELECT 1 FROM gomogie_marketplace_favourites f WHERE f.listing_id=l.id AND f.user_id=?) is_favourite " +
      "FROM gomogie_marketplace_listings l JOIN users u ON u.id=l.seller_id LEFT JOIN profiles p ON p.user_id=l.seller_id " +
      "WHERE u.status='active' AND ((?=1 AND l.seller_id=?) OR (?=0 AND l.status='active')) AND (?='all' OR l.listing_type=?) AND (?='' OR l.title LIKE '%'||?||'%' OR l.description LIKE '%'||?||'%' OR l.category LIKE '%'||?||'%') " +
      "ORDER BY l.created_at DESC LIMIT ? OFFSET ?"
    ).bind(viewerId,mine?1:0,viewerId,mine?1:0,type,type,q,q,q,q,limit,offset).all();
    return json({items:(rows.results||[]).map(x=>({id:x.id,sellerId:x.seller_id,title:x.title,description:x.description,category:x.category,type:x.listing_type,priceSen:Number(x.price_sen),currency:x.currency,condition:x.condition,imageUrl:x.image_url,location:x.location,status:x.status,endsAt:x.ends_at,createdAt:x.created_at,seller:{username:x.seller_username,displayName:x.seller_name||x.seller_username,avatarUrl:x.seller_avatar||""},bidCount:Number(x.bid_count||0),currentBidSen:Number(x.highest_bid||x.price_sen),isFavourite:Boolean(x.is_favourite)})),limit,offset});
  }
  if (path === "/v1/marketplace" && method === "POST") {
    const input=await readJson(request,12000),title=String(input?.title||"").trim(),description=String(input?.description||"").trim();
    const category=String(input?.category||"Other").trim(),type=input?.type,condition=input?.condition||"used";
    const price=Number(input?.priceSen),imageUrl=String(input?.imageUrl||"").trim(),location=String(input?.location||"").trim(),endsAt=input?.endsAt?String(input.endsAt):null;
    const invalidFields=[];
    if(!text(title,100)||title.length<3)invalidFields.push("title");
    if(description.length>3000)invalidFields.push("description");
    if(!text(category,40))invalidFields.push("category");
    if(!["fixed","auction","live"].includes(type))invalidFields.push("type");
    if(!Number.isSafeInteger(price)||price<100||price>100000000000)invalidFields.push("price");
    if(!["new","used","refurbished"].includes(condition))invalidFields.push("condition");
    if(location.length>120)invalidFields.push("location");
    if(imageUrl.length>1000|| (imageUrl&&!(/^https:\/\//i.test(imageUrl)||/^\/v1\/media\/[0-9a-f-]+$/i.test(imageUrl))))invalidFields.push("image");
    if(invalidFields.length)return json({error:"validation_error",message:"Some listing details are invalid. Check the highlighted fields and try again.",fields:invalidFields},400);
    if(type!=="fixed"&&(!endsAt||!Number.isFinite(Date.parse(endsAt))||Date.parse(endsAt)<=Date.now()))return json({error:"auction_end_required",message:"Choose a future end time for bidding."},400);
    const id=uuid(),now=new Date().toISOString();
    await env.DB.prepare("INSERT INTO gomogie_marketplace_listings(id,seller_id,title,description,category,listing_type,price_sen,currency,condition,image_url,location,status,ends_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'MYR',?,?,?,'active',?,?,?)")
      .bind(id,auth.sub,title,description,category,type,price,condition,imageUrl,location,endsAt,now,now).run();
    return json({listing:{id,title,description,category,type,priceSen:price,condition,imageUrl,location,status:"active",endsAt,createdAt:now}},201);
  }
  const marketplaceAuctionOffer=path.match(/^\/v1\/marketplace\/auction-offers\/([0-9a-f-]+)$/i);
  if(marketplaceAuctionOffer&&method==="PATCH"){
    const offerId=marketplaceAuctionOffer[1],input=await readJson(request,2048),action=String(input?.action||"");
    const offer=await env.DB.prepare("SELECT * FROM gomogie_marketplace_auction_offers WHERE id=?").bind(offerId).first();
    if(!offer)return json({error:"auction_offer_not_found"},404);
    if(offer.buyer_id!==auth.sub)return json({error:"forbidden"},403);
    const now=new Date().toISOString();
    if(offer.status!=="pending"||offer.expires_at<=now)return json({error:"auction_offer_expired",message:"This second-chance offer is no longer available."},409);
    if(action==="decline"){
      const changed=await env.DB.prepare("UPDATE gomogie_marketplace_auction_offers SET status='declined',updated_at=? WHERE id=? AND buyer_id=? AND status='pending' AND expires_at>?").bind(now,offerId,auth.sub,now).run();
      if(!Number(changed.meta?.changes||0))return json({error:"auction_offer_conflict"},409);
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),offer.seller_id,auth.sub,"marketplace_order_second_chance_declined",offerId,now).run()}catch(error){console.warn("Marketplace second-chance decline notification deferred",offerId,error)}
      return json({offer:{id:offerId,status:"declined"}});
    }
    if(action!=="accept")return json({error:"invalid_auction_offer_action"},400);
    const orderId=uuid(),deadline=new Date(Date.now()+24*60*60*1000).toISOString();
    const batch=await env.DB.batch([
      env.DB.prepare("UPDATE gomogie_marketplace_auction_offers SET status='accepted',updated_at=? WHERE id=? AND buyer_id=? AND status='pending' AND expires_at>?").bind(now,offerId,auth.sub,now),
      env.DB.prepare("INSERT INTO gomogie_marketplace_orders(id,listing_id,buyer_id,seller_id,quantity,unit_price_sen,status,created_at,updated_at,payment_status,order_source,payment_deadline_at) SELECT ?,listing_id,buyer_id,seller_id,1,offer_price_sen,'accepted',?,?,'not_started','auction_second_chance',? FROM gomogie_marketplace_auction_offers WHERE id=? AND status='accepted' AND order_id IS NULL").bind(orderId,now,now,deadline,offerId),
      env.DB.prepare("UPDATE gomogie_marketplace_auction_offers SET order_id=? WHERE id=? AND status='accepted' AND order_id IS NULL").bind(orderId,offerId)
    ]);
    if(!Number(batch?.[0]?.meta?.changes||0)||!Number(batch?.[1]?.meta?.changes||0))return json({error:"auction_offer_conflict",message:"This offer could not be accepted. Refresh My Orders and try again."},409);
    const preview=String((await env.DB.prepare("SELECT title FROM gomogie_marketplace_listings WHERE id=?").bind(offer.listing_id).first())?.title||"Marketplace item");
    for(const recipientId of [offer.buyer_id,offer.seller_id]){
      const type=recipientId===offer.buyer_id?"marketplace_order_second_chance_accepted":"marketplace_order_auction_sold";
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipientId,recipientId===offer.buyer_id?offer.seller_id:offer.buyer_id,type,orderId,now).run()}catch(error){console.warn("Marketplace second-chance accepted notification deferred",orderId,error)}
      try{await notifyPushDevices(env,recipientId,{type,actorId:recipientId===offer.buyer_id?offer.seller_id:offer.buyer_id,orderId,entityId:orderId,preview,url:"./?gomogieNotification="+type+"&marketplace=orders&order="+encodeURIComponent(orderId),id:"marketplace-"+orderId+"-"+recipientId})}catch(error){console.error("Marketplace second-chance accepted push failed",orderId,error)}
    }
    return json({offer:{id:offerId,status:"accepted",orderId},order:{id:orderId,paymentDeadlineAt:deadline}},201);
  }
  const marketplaceOrderAction=path.match(/^\/v1\/marketplace\/orders\/([0-9a-f-]+)$/i);
  if(marketplaceOrderAction&&method==="PATCH"){
    const orderId=marketplaceOrderAction[1],input=await readJson(request,2048),action=String(input?.action||input?.status||"");
    const order=await env.DB.prepare("SELECT * FROM gomogie_marketplace_orders WHERE id=?").bind(orderId).first();
    if(!order)return json({error:"order_not_found"},404);
    if(order.seller_id!==auth.sub&&order.buyer_id!==auth.sub)return json({error:"forbidden"},403);
    const now=new Date().toISOString(),isSeller=order.seller_id===auth.sub;
    let result,updates={},recipientId=isSeller?order.buyer_id:order.seller_id;
    if(isSeller&&order.status==="requested"&&["accepted","declined"].includes(action)){
      result=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET status=?,updated_at=? WHERE id=? AND seller_id=? AND status='requested'").bind(action,now,orderId,auth.sub).run();
      updates.status=action;
    }else if(isSeller&&order.status==="accepted"&&action==="payment_received"){
      result=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET payment_status='confirmed',payment_confirmed_at=?,updated_at=? WHERE id=? AND seller_id=? AND status='accepted' AND payment_status='not_started'").bind(now,now,orderId,auth.sub).run();
      updates.paymentStatus="confirmed";
    }else if(isSeller&&order.status==="accepted"&&order.payment_status==="confirmed"&&["dispatched","ready_for_collection"].includes(action)){
      const method=action==="dispatched"?"delivery":"collection",tracking=String(input?.trackingReference||"").trim().slice(0,80);
      result=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET fulfillment_method=?,delivery_status=?,tracking_reference=?,dispatched_at=?,updated_at=? WHERE id=? AND seller_id=? AND status='accepted' AND payment_status='confirmed' AND delivery_status='not_started'").bind(method,action,tracking,now,now,orderId,auth.sub).run();
      updates.fulfillmentMethod=method;updates.deliveryStatus=action;updates.trackingReference=tracking;
    }else if(!isSeller&&action==="cancelled"&&order.status==="requested"){
      result=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET status='cancelled',updated_at=? WHERE id=? AND buyer_id=? AND status='requested'").bind(now,orderId,auth.sub).run();
      updates.status="cancelled";
    }else if(!isSeller&&action==="completed"&&order.status==="accepted"&&["dispatched","ready_for_collection"].includes(order.delivery_status)){
      result=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET status='completed',received_at=?,updated_at=? WHERE id=? AND buyer_id=? AND status='accepted' AND delivery_status IN ('dispatched','ready_for_collection')").bind(now,now,orderId,auth.sub).run();
      if(Number(result?.meta?.changes||0))await env.DB.prepare("UPDATE gomogie_marketplace_listings SET status='sold',updated_at=? WHERE id=? AND seller_id=? AND status='active'").bind(now,order.listing_id,order.seller_id).run();
      updates.status="completed";
    }else return json({error:"invalid_order_action",message:"This action is not available for your role or the current order stage."},409);
    if(!Number(result?.meta?.changes||0))return json({error:"order_update_conflict",message:"The order changed before this action could be saved. Refresh and try again."},409);
    const orderNotificationType=({accepted:"marketplace_order_accepted",declined:"marketplace_order_declined",payment_received:"marketplace_order_payment_received",dispatched:"marketplace_order_dispatched",ready_for_collection:"marketplace_order_ready_for_collection",completed:"marketplace_order_completed",cancelled:"marketplace_order_cancelled"})[action]||"marketplace_order";
    try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipientId,auth.sub,orderNotificationType,orderId,now).run()}catch(error){console.warn("Marketplace inbox notification deferred",orderId,error)}
    try{await notifyPushDevices(env,recipientId,{type:orderNotificationType,actorId:auth.sub,orderId,preview:action,url:"./?gomogieNotification="+orderNotificationType+"&marketplace=orders&order="+encodeURIComponent(orderId),id:"marketplace-"+orderId+"-"+action})}catch(error){console.error("Marketplace order notification failed",orderId,error)}
    return json({order:{id:orderId,...updates,updatedAt:now}});
  }
  const marketItem=path.match(/^\/v1\/marketplace\/([0-9a-f-]+)(?:\/(bid|favourite|orders|status))?$/i);
  if(marketItem){
    const id=marketItem[1],action=marketItem[2]||"";
    const listing=await env.DB.prepare("SELECT * FROM gomogie_marketplace_listings WHERE id=?").bind(id).first();
    if(!listing)return json({error:"listing_not_found"},404);
    if(!action&&method==="GET"){
      if(listing.status!=="active"&&!auth)return json({error:"listing_not_found"},404);
      const [bids,summary,seller]=await Promise.all([
       env.DB.prepare("SELECT b.amount_sen,b.created_at,u.username FROM gomogie_marketplace_bids b JOIN users u ON u.id=b.bidder_id WHERE b.listing_id=? ORDER BY b.amount_sen DESC,b.created_at DESC LIMIT 20").bind(id).all(),
       env.DB.prepare("SELECT COUNT(*) bid_count,MAX(amount_sen) highest_bid FROM gomogie_marketplace_bids WHERE listing_id=?").bind(id).first(),
       env.DB.prepare("SELECT u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=? AND u.status='active'").bind(listing.seller_id).first()
      ]);
      if(!auth&&(listing.status!=="active"||!seller))return json({error:"listing_not_found"},404);
      const visibleBids=auth?(bids.results||[]):(bids.results||[]).map(({amount_sen,created_at})=>({amount_sen,created_at}));
      return json({listing:{id:listing.id,sellerId:listing.seller_id,seller:{username:seller?.username||"member",displayName:seller?.display_name||seller?.username||"member",avatarUrl:seller?.avatar_url||""},title:listing.title,description:listing.description,category:listing.category,type:listing.listing_type,priceSen:listing.price_sen,currentBidSen:Number(summary?.highest_bid||listing.price_sen),bidCount:Number(summary?.bid_count||0),condition:listing.condition,imageUrl:listing.image_url,location:listing.location,status:listing.status,endsAt:listing.ends_at},bids:visibleBids});
    }
    if(action==="bid"&&method==="POST"){
      if(listing.seller_id===auth.sub)return json({error:"seller_cannot_bid"},403);
      const input=await readJson(request,2048),amount=Number(input?.amountSen);
      if(listing.status!=="active"||!["auction","live"].includes(listing.listing_type)||(listing.ends_at&&Date.parse(listing.ends_at)<=Date.now()))return json({error:"auction_closed"},409);
      if(!Number.isSafeInteger(amount)||amount<=0)return json({error:"invalid_bid"},400);
      const previousHighest=await env.DB.prepare("SELECT bidder_id,amount_sen FROM gomogie_marketplace_bids WHERE listing_id=? ORDER BY amount_sen DESC,created_at DESC LIMIT 1").bind(id).first();
      const bidId=uuid(),bidAt=new Date().toISOString();
      const result=await env.DB.prepare("INSERT INTO gomogie_marketplace_bids(id,listing_id,bidder_id,amount_sen,created_at) SELECT ?,?,?,?,? WHERE ? > MAX(?,COALESCE((SELECT MAX(amount_sen) FROM gomogie_marketplace_bids WHERE listing_id=?),0)) AND EXISTS(SELECT 1 FROM gomogie_marketplace_listings WHERE id=? AND status='active' AND (ends_at IS NULL OR ends_at>?))")
        .bind(bidId,id,auth.sub,amount,bidAt,amount,Number(listing.price_sen),id,id,bidAt).run();
      if(!Number(result.meta?.changes||0))return json({error:"bid_too_low",message:"Your bid must be higher than the current bid."},409);
      const current=await env.DB.prepare("SELECT MAX(amount_sen) amount,COUNT(*) count FROM gomogie_marketplace_bids WHERE listing_id=?").bind(id).first();
      const live=listing.listing_type==="live",sellerType=live?"marketplace_live_bid_received":"marketplace_bid_received",outbidType=live?"marketplace_live_outbid":"marketplace_outbid";
      const preview=String(listing.title||"Marketplace item").slice(0,100);
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),listing.seller_id,auth.sub,sellerType,id,bidAt).run()}catch(error){console.warn("Marketplace seller bid notification deferred",id,error)}
      try{await notifyPushDevices(env,listing.seller_id,{type:sellerType,actorId:auth.sub,entityId:id,preview,url:"./?gomogieNotification="+sellerType+"&marketplace="+(live?"live":"auction")+"&listing="+encodeURIComponent(id),id:"marketplace-"+id+"-"+bidId+"-seller-bid"})}catch(error){console.error("Marketplace seller bid push failed",id,error)}
      if(previousHighest?.bidder_id&&previousHighest.bidder_id!==auth.sub){
       try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),previousHighest.bidder_id,auth.sub,outbidType,id,bidAt).run()}catch(error){console.warn("Marketplace outbid inbox notification deferred",id,error)}
       try{await notifyPushDevices(env,previousHighest.bidder_id,{type:outbidType,actorId:auth.sub,entityId:id,preview,url:"./?gomogieNotification="+outbidType+"&marketplace="+(live?"live":"auction")+"&listing="+encodeURIComponent(id),id:"marketplace-"+id+"-"+bidId+"-outbid"})}catch(error){console.error("Marketplace outbid push failed",id,error)}
      }
      return json({bidAccepted:true,currentBidSen:Number(current?.amount||amount),bidCount:Number(current?.count||1)},201);
    }
    if(action==="favourite"&&(method==="POST"||method==="DELETE")){
      if(method==="POST")await env.DB.prepare("INSERT OR IGNORE INTO gomogie_marketplace_favourites(user_id,listing_id,created_at) VALUES(?,?,?)").bind(auth.sub,id,new Date().toISOString()).run();
      else await env.DB.prepare("DELETE FROM gomogie_marketplace_favourites WHERE user_id=? AND listing_id=?").bind(auth.sub,id).run();
      return json({isFavourite:method==="POST"});
    }
    if(action==="orders"&&method==="POST"){
      if(listing.seller_id===auth.sub)return json({error:"cannot_buy_own_listing"},403);
      if(listing.status!=="active"||listing.listing_type!=="fixed")return json({error:"listing_unavailable"},409);
      const input=await readJson(request,2048),quantity=Math.max(1,Math.min(20,Math.floor(Number(input?.quantity)||1))),orderId=uuid(),now=new Date().toISOString();
      const result=await env.DB.prepare("INSERT INTO gomogie_marketplace_orders(id,listing_id,buyer_id,seller_id,quantity,unit_price_sen,status,created_at,updated_at) SELECT ?,?,?,?,?,?,'requested',?,? WHERE NOT EXISTS(SELECT 1 FROM gomogie_marketplace_orders WHERE listing_id=? AND status IN ('requested','accepted'))")
        .bind(orderId,id,auth.sub,listing.seller_id,quantity,listing.price_sen,now,now,id).run();
      if(!Number(result.meta?.changes||0))return json({error:"order_already_requested",message:"An order request is already pending for this item."},409);
      // A newly created order must notify the seller immediately, not wait for a later status change.
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),listing.seller_id,auth.sub,"marketplace_order_request",orderId,now).run()}catch(error){console.warn("Marketplace new-order inbox notification deferred",orderId,error)}
      try{await notifyPushDevices(env,listing.seller_id,{type:"marketplace_order_request",actorId:auth.sub,orderId,preview:"new_order",url:"./?gomogieNotification=marketplace_order&marketplace=orders&order="+encodeURIComponent(orderId),id:"marketplace-"+orderId+"-new-order"})}catch(error){console.error("Marketplace new-order push notification failed",orderId,error)}
      return json({order:{id:orderId,listingId:id,quantity,unitPriceSen:Number(listing.price_sen),status:"requested",paymentStatus:"not_started"}},201);
    }
    if(action==="orders"&&method==="GET"){
      const rows=await env.DB.prepare("SELECT o.*,l.title,l.image_url,b.username buyer_username,s.username seller_username FROM gomogie_marketplace_orders o JOIN gomogie_marketplace_listings l ON l.id=o.listing_id JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id WHERE o.listing_id=? AND (o.buyer_id=? OR o.seller_id=?) ORDER BY o.created_at DESC").bind(id,auth.sub,auth.sub).all();
      return json({orders:rows.results||[]});
    }
    if(action==="status"&&method==="PATCH"){
      const input=await readJson(request,2048),status=String(input?.status||"");
      if(listing.seller_id!==auth.sub)return json({error:"seller_only"},403);
      if(!["sold","removed"].includes(status))return json({error:"invalid_status"},400);
      await env.DB.prepare("UPDATE gomogie_marketplace_listings SET status=?,updated_at=? WHERE id=? AND seller_id=? AND status='active'").bind(status,new Date().toISOString(),id,auth.sub).run();
      return json({updated:true,status});
    }
  }
  if(path==="/v1/marketplace/orders"&&method==="GET"){
    const rows=await env.DB.prepare("SELECT o.*,l.title,l.image_url,l.location,l.condition,b.username buyer_username,s.username seller_username FROM gomogie_marketplace_orders o JOIN gomogie_marketplace_listings l ON l.id=o.listing_id JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id WHERE o.buyer_id=? OR o.seller_id=? ORDER BY o.created_at DESC LIMIT 100").bind(auth.sub,auth.sub).all();
    const offers=await env.DB.prepare("SELECT o.*,l.title,l.image_url,l.location,l.listing_type,s.username seller_username FROM gomogie_marketplace_auction_offers o JOIN gomogie_marketplace_listings l ON l.id=o.listing_id JOIN users s ON s.id=o.seller_id WHERE o.buyer_id=? ORDER BY o.created_at DESC LIMIT 30").bind(auth.sub).all();
    return json({orders:rows.results||[],auctionOffers:offers.results||[]});
  }

  // Communities: all membership and content access is enforced server-side.
  if (path === "/v1/communities" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().slice(0,80);
    const category = (url.searchParams.get("category") || "").trim().slice(0,32);
    const sort = url.searchParams.get("sort") === "newest" ? "newest" : "popular";
    const membership = ["joined","created","pending"].includes(url.searchParams.get("membership")) ? url.searchParams.get("membership") : "";
    const orderBy = sort === "newest" ? "c.created_at DESC" : "member_count DESC,c.created_at DESC";
    const rows = await env.DB.prepare(
      "SELECT c.id,c.owner_id,c.name,c.slug,c.description,c.category,c.cover_image_url,c.visibility,c.created_at," +
      "(SELECT COUNT(*) FROM community_members cm WHERE cm.community_id=c.id AND cm.status='active') member_count," +
      "(SELECT status FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=?) my_status," +
      "(SELECT membership_role FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=?) my_role," +
      "u.username owner_username,p.display_name owner_name,p.avatar_url owner_avatar " +
      "FROM communities c JOIN users u ON u.id=c.owner_id LEFT JOIN profiles p ON p.user_id=u.id " +
      "WHERE ((?='' AND c.visibility='public') OR (?<>'' AND c.visibility IN ('public','approval')) OR c.owner_id=? OR EXISTS(SELECT 1 FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=? AND mine.status='active') OR (?='pending' AND EXISTS(SELECT 1 FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=? AND mine.status='pending'))) " +
      "AND (?='' OR c.name LIKE '%'||?||'%' OR c.description LIKE '%'||?||'%') AND (?='' OR c.category=?) " +
      "AND (?='' OR (?='joined' AND EXISTS(SELECT 1 FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=? AND mine.status='active')) " +
      "OR (?='created' AND c.owner_id=?) OR (?='pending' AND EXISTS(SELECT 1 FROM community_members mine WHERE mine.community_id=c.id AND mine.user_id=? AND mine.status='pending'))) ORDER BY " + orderBy + " LIMIT 100"
    ).bind(viewerId,viewerId,membership,membership,viewerId,viewerId,membership,viewerId,q,q,q,category,category,membership,membership,viewerId,membership,viewerId,membership,viewerId).all();
    return json({items:(rows.results||[]).map(c=>({id:c.id,name:c.name,slug:c.slug,description:c.description,category:c.category||"General",coverImageUrl:c.cover_image_url||"",visibility:c.visibility,createdAt:c.created_at,memberCount:Number(c.member_count||0),membershipStatus:c.my_status||null,membershipRole:c.my_role||null,owner:{id:c.owner_id,username:c.owner_username,displayName:c.owner_name||c.owner_username,avatarUrl:c.owner_avatar||""}}))});
  }
  if (path === "/v1/communities" && method === "POST") {
    const input=await readJson(request);
    const name=String(input?.name||"").trim(),description=String(input?.description||"").trim(),visibility=input?.visibility||"public",category=String(input?.category||"General").trim(),coverImageUrl=String(input?.coverImageUrl||"").trim();
    const validCategories=["Architecture","Business","Education","Entertainment","Lifestyle","Music","Photography","Sports","Technology","Travel","Other","General"];
    let validCover=false;try{const coverUrl=new URL(coverImageUrl);validCover=!coverImageUrl||coverUrl.protocol==="https:";}catch{validCover=!coverImageUrl;}
    if(!text(name,60)||description.length>500||!["public","private","approval"].includes(visibility)||!validCategories.includes(category)||coverImageUrl.length>1000||!validCover)return json({error:"validation_error",message:"Please provide a valid name, description, topic, privacy setting and HTTPS cover image URL."},400);
    const slugBase=name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48)||"community";
    const slug=slugBase+"-"+uuid().slice(0,8),id=uuid(),now=new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO communities (id,owner_id,name,slug,description,category,visibility,created_at,updated_at,cover_image_url) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(id,auth.sub,name,slug,description,category,visibility,now,now,coverImageUrl),
      env.DB.prepare("INSERT INTO community_members (community_id,user_id,membership_role,status,joined_at) VALUES (?,?, 'owner','active',?)").bind(id,auth.sub,now)
    ]);
    return json({community:{id,name,slug,description,category,coverImageUrl,visibility,createdAt:now,memberCount:1,membershipStatus:"active",membershipRole:"owner"}},201);
  }
  const communityPath=path.match(/^\/v1\/communities\/([a-z0-9-]+)(?:\/(join|leave|members|posts|rules|events|reports)(?:\/([0-9a-f-]+))?)?$/i);
  if(communityPath){
    const slug=communityPath[1],action=communityPath[2]||"",actionId=communityPath[3]||"";
    const community=await env.DB.prepare("SELECT * FROM communities WHERE slug=?").bind(slug).first();
    if(!community)return json({error:"community_not_found"},404);
    const mine=await env.DB.prepare("SELECT membership_role,status FROM community_members WHERE community_id=? AND user_id=?").bind(community.id,viewerId).first();
    const isMember=mine?.status==="active",isManager=isMember&&["owner","moderator"].includes(mine.membership_role);
    if(community.visibility!=="public"&&community.owner_id!==viewerId&&!isMember&&action!=="join")return json({error:"community_not_found"},404);
    if(action==="join"&&method==="POST"){
      if(mine?.status==="banned")return json({error:"community_membership_blocked",message:"You cannot rejoin this community. Contact a community owner if you believe this is a mistake."},403);
      if(isMember)return json({membershipStatus:"active",membershipRole:mine.membership_role});
      if(mine?.status==="pending")return json({membershipStatus:"pending"});
      const status=community.visibility==="approval"||community.visibility==="private"?"pending":"active",now=new Date().toISOString();
      await env.DB.prepare("INSERT INTO community_members (community_id,user_id,membership_role,status,joined_at) VALUES (?,?,'member',?,?) ON CONFLICT(community_id,user_id) DO UPDATE SET status=excluded.status,joined_at=excluded.joined_at").bind(community.id,auth.sub,status,now).run();
      return json({membershipStatus:status},201);
    }
    if(action==="leave"&&method==="POST"){
      if(community.owner_id===auth.sub)return json({error:"owner_cannot_leave",message:"The community owner must transfer ownership or delete the community before leaving."},409);
      await env.DB.prepare("DELETE FROM community_members WHERE community_id=? AND user_id=?").bind(community.id,auth.sub).run();
      return json({left:true});
    }
    const memberAction=path.match(/^\/v1\/communities\/([a-z0-9-]+)\/members\/([0-9a-f-]+)$/i);
    if(memberAction&&(method==="PATCH"||method==="DELETE")){
      if(!isManager)return json({error:"forbidden"},403);
      const targetId=memberAction[2];
      if(targetId===community.owner_id||targetId===auth.sub)return json({error:"member_action_not_allowed",message:"The owner and your own membership cannot be changed here."},409);
      const target=await env.DB.prepare("SELECT membership_role,status FROM community_members WHERE community_id=? AND user_id=?").bind(community.id,targetId).first();
      if(!target)return json({error:"member_not_found"},404);
      if(target.membership_role==="moderator"&&community.owner_id!==auth.sub)return json({error:"owner_required",message:"Only the community owner can manage moderators."},403);
      if(method==="DELETE"){
        await env.DB.prepare("DELETE FROM community_members WHERE community_id=? AND user_id=?").bind(community.id,targetId).run();
        return json({removed:true});
      }
      const input=await readJson(request);
      if(["active","banned","pending"].includes(input?.status)){
        await env.DB.prepare("UPDATE community_members SET status=? WHERE community_id=? AND user_id=?").bind(input.status,community.id,targetId).run();
      }else if(["moderator","member"].includes(input?.role)&&community.owner_id===auth.sub){
        await env.DB.prepare("UPDATE community_members SET membership_role=? WHERE community_id=? AND user_id=?").bind(input.role,community.id,targetId).run();
      }else return json({error:"validation_error"},400);
      return json({updated:true});
    }
    if(action==="rules"&&method==="GET"){
      const rows=await env.DB.prepare("SELECT id,title,body,position FROM community_rules WHERE community_id=? ORDER BY position,id").bind(community.id).all();
      return json({items:rows.results||[]});
    }
    if(action==="rules"&&method==="POST"){
      if(!isManager)return json({error:"forbidden"},403);
      const input=await readJson(request);if(!text(input?.title,100)||!text(input?.body,1000))return json({error:"validation_error",message:"Enter a rule title and description."},400);
      const id=uuid();await env.DB.prepare("INSERT INTO community_rules (id,community_id,title,body,position,created_at) VALUES (?,?,?,?,?,?)").bind(id,community.id,input.title.trim(),input.body.trim(),Number(input.position)||0,new Date().toISOString()).run();
      return json({rule:{id,title:input.title.trim(),body:input.body.trim()}},201);
    }
    if(action==="rules"&&actionId&&(method==="PATCH"||method==="DELETE")){
      if(!isManager)return json({error:"forbidden"},403);
      const existing=await env.DB.prepare("SELECT id FROM community_rules WHERE id=? AND community_id=?").bind(actionId,community.id).first();
      if(!existing)return json({error:"rule_not_found"},404);
      if(method==="DELETE"){await env.DB.prepare("DELETE FROM community_rules WHERE id=? AND community_id=?").bind(actionId,community.id).run();return json({deleted:true});}
      const input=await readJson(request);
      if(!text(input?.title,100)||!text(input?.body,1000))return json({error:"validation_error",message:"Enter a rule title and description."},400);
      await env.DB.prepare("UPDATE community_rules SET title=?,body=?,position=? WHERE id=? AND community_id=?").bind(input.title.trim(),input.body.trim(),Number(input.position)||0,actionId,community.id).run();
      return json({updated:true});
    }
    if(action==="events"&&method==="GET"){
      const rows=await env.DB.prepare("SELECT id,title,description,starts_at,location,creator_id FROM community_events WHERE community_id=? AND starts_at>=? ORDER BY starts_at LIMIT 50").bind(community.id,new Date().toISOString()).all();
      return json({items:rows.results||[]});
    }
    if(action==="events"&&method==="POST"){
      if(!isMember)return json({error:"membership_required"},403);
      const input=await readJson(request),start=Date.parse(input?.startsAt);
      if(!text(input?.title,100)||!Number.isFinite(start)||start<Date.now()||String(input?.description||"").length>1000||String(input?.location||"").length>160)return json({error:"validation_error",message:"Enter a valid title, a future date and time, and event details."},400);
      const id=uuid();await env.DB.prepare("INSERT INTO community_events (id,community_id,creator_id,title,description,starts_at,location,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(id,community.id,auth.sub,input.title.trim(),String(input.description||"").trim(),new Date(start).toISOString(),String(input.location||"").trim(),new Date().toISOString()).run();
      return json({event:{id,title:input.title.trim(),starts_at:new Date(start).toISOString()}},201);
    }
    if(action==="events"&&actionId&&(method==="PATCH"||method==="DELETE")){
      const existing=await env.DB.prepare("SELECT id,creator_id FROM community_events WHERE id=? AND community_id=?").bind(actionId,community.id).first();
      if(!existing)return json({error:"event_not_found"},404);
      if(existing.creator_id!==auth.sub&&!isManager)return json({error:"forbidden"},403);
      if(method==="DELETE"){await env.DB.prepare("DELETE FROM community_events WHERE id=? AND community_id=?").bind(actionId,community.id).run();return json({deleted:true});}
      const input=await readJson(request),start=Date.parse(input?.startsAt);
      if(!text(input?.title,100)||!Number.isFinite(start)||start<Date.now()||String(input?.description||"").length>1000||String(input?.location||"").length>160)return json({error:"validation_error",message:"Enter a valid title, a future date and time, and event details."},400);
      await env.DB.prepare("UPDATE community_events SET title=?,description=?,starts_at=?,location=? WHERE id=? AND community_id=?").bind(input.title.trim(),String(input.description||"").trim(),new Date(start).toISOString(),String(input.location||"").trim(),actionId,community.id).run();
      return json({updated:true});
    }
    if(action==="reports"&&method==="POST"){
      const input=await readJson(request);
      if(!["community","post","member"].includes(input?.targetType)||!text(input?.targetId,80)||!text(input?.reason,500))return json({error:"validation_error"},400);
      if(input.targetType==="community"&&input.targetId!==community.id)return json({error:"report_target_not_found"},404);
      if(input.targetType==="post"&&!await env.DB.prepare("SELECT 1 AS found FROM community_posts WHERE community_id=? AND post_id=?").bind(community.id,input.targetId).first())return json({error:"report_target_not_found"},404);
      if(input.targetType==="member"&&!await env.DB.prepare("SELECT 1 AS found FROM community_members WHERE community_id=? AND user_id=?").bind(community.id,input.targetId).first())return json({error:"report_target_not_found"},404);
      const duplicate=await env.DB.prepare("SELECT id FROM community_reports WHERE community_id=? AND reporter_id=? AND target_type=? AND target_id=? AND status='open'").bind(community.id,auth.sub,input.targetType,input.targetId).first();
      if(duplicate)return json({reported:true,duplicate:true});
      const id=uuid();await env.DB.prepare("INSERT INTO community_reports (id,community_id,reporter_id,target_type,target_id,reason,status,created_at) VALUES (?,?,?,?,?,?,'open',?)").bind(id,community.id,auth.sub,input.targetType,input.targetId,input.reason.trim(),new Date().toISOString()).run();
      return json({reported:true},201);
    }
    const reportAction=path.match(/^\/v1\/communities\/([a-z0-9-]+)\/reports\/([0-9a-f-]+)$/i);
    if(reportAction&&method==="PATCH"){
      if(!isManager)return json({error:"forbidden"},403);
      const input=await readJson(request);
      if(!["reviewed","dismissed","actioned"].includes(input?.status))return json({error:"validation_error"},400);
      const result=await env.DB.prepare("UPDATE community_reports SET status=?,reviewed_by=?,reviewed_at=? WHERE id=? AND community_id=?").bind(input.status,auth.sub,new Date().toISOString(),reportAction[2],community.id).run();
      if(!result.meta?.changes)return json({error:"report_not_found"},404);
      return json({updated:true});
    }
    if(action==="reports"&&method==="GET"){
      if(!isManager)return json({error:"forbidden"},403);
      const rows=await env.DB.prepare("SELECT id,reporter_id,target_type,target_id,reason,status,created_at FROM community_reports WHERE community_id=? ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END,created_at DESC LIMIT 100").bind(community.id).all();
      return json({items:rows.results||[]});
    }
    if(action==="members"&&method==="GET"){
      if(community.visibility!=="public"&&!isMember&&community.owner_id!==auth.sub)return json({error:"forbidden"},403);
      const rows=await env.DB.prepare("SELECT cm.user_id,cm.membership_role,cm.status,cm.joined_at,u.username,p.display_name,p.avatar_url FROM community_members cm JOIN users u ON u.id=cm.user_id LEFT JOIN profiles p ON p.user_id=u.id WHERE cm.community_id=? AND (cm.status='active' OR ?=1) ORDER BY CASE cm.membership_role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,cm.joined_at LIMIT 200").bind(community.id,isManager?1:0).all();
      return json({items:(rows.results||[]).map(m=>({userId:m.user_id,username:m.username,displayName:m.display_name||m.username,avatarUrl:m.avatar_url||"",role:m.membership_role,status:m.status,joinedAt:m.joined_at}))});
    }
    if(action==="posts"&&method==="GET"){
      if(!isMember&&community.visibility!=="public")return json({error:"forbidden"},403);
      const rows=await env.DB.prepare("SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,pr.display_name,pr.avatar_url,cp.is_pinned,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) reaction_count,(SELECT COUNT(*) FROM comments cm WHERE cm.post_id=p.id AND cm.status='published') comment_count,(SELECT reaction_type FROM reactions mine WHERE mine.post_id=p.id AND mine.user_id=?) my_reaction FROM community_posts cp JOIN posts p ON p.id=cp.post_id JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=u.id WHERE cp.community_id=? AND p.status='published' ORDER BY cp.is_pinned DESC,p.created_at DESC LIMIT 50").bind(viewerId,community.id).all();
      const postRows=rows.results||[],ids=postRows.map(p=>p.id),marks=ids.map(()=>"?").join(",");
      const [attachments,polls,options]=ids.length?await Promise.all([
        env.DB.prepare("SELECT post_id,media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id IN ("+marks+") ORDER BY post_id,position").bind(...ids).all(),
        env.DB.prepare("SELECT post_id,question,ends_at FROM community_post_polls WHERE post_id IN ("+marks+")").bind(...ids).all(),
        env.DB.prepare("SELECT o.id,o.post_id,o.option_text,o.position,COUNT(v.user_id) vote_count,MAX(CASE WHEN v.user_id=? THEN 1 ELSE 0 END) selected FROM community_poll_options o LEFT JOIN community_poll_votes v ON v.option_id=o.id WHERE o.post_id IN ("+marks+") GROUP BY o.id,o.post_id,o.option_text,o.position ORDER BY o.post_id,o.position").bind(viewerId,...ids).all()
      ]):[{results:[]},{results:[]},{results:[]}];
      const mediaByPost=new Map(),pollByPost=new Map(),optionsByPost=new Map();
      for(const a of attachments.results||[]){if(!mediaByPost.has(a.post_id))mediaByPost.set(a.post_id,[]);mediaByPost.get(a.post_id).push({type:a.media_type,id:a.media_type==="image"?a.media_id:a.video_id,url:a.media_type==="image"?mediaUrl(a.media_id):videoUrl(a.video_id),position:a.position});}
      for(const p of polls.results||[])pollByPost.set(p.post_id,{question:p.question,endsAt:p.ends_at,options:[]});
      for(const o of options.results||[]){if(!optionsByPost.has(o.post_id))optionsByPost.set(o.post_id,[]);optionsByPost.get(o.post_id).push({id:o.id,text:o.option_text,voteCount:Number(o.vote_count||0),selected:Boolean(o.selected)});}
      const items=postRows.map(p=>({id:p.id,content:p.content,createdAt:p.created_at,pinned:Boolean(p.is_pinned),reactionCount:Number(p.reaction_count||0),myReaction:p.my_reaction||null,commentCount:Number(p.comment_count||0),commentsEnabled:Boolean(p.comments_enabled),mediaItems:mediaByPost.get(p.id)||[],poll:pollByPost.has(p.id)?{...pollByPost.get(p.id),options:optionsByPost.get(p.id)||[]}:null,author:{id:p.user_id,username:p.username,displayName:p.display_name||p.username,avatarUrl:p.avatar_url||""}}));
      return json({items});
    }
    if(action==="posts"&&method==="POST"){
      if(!isMember)return json({error:"membership_required",message:"Join this community before publishing a post."},403);
      const input=await readJson(request,32768),content=typeof input?.content==="string"?input.content.trim():"",requested=Array.isArray(input?.mediaItems)?input.mediaItems:[],pollInput=input?.poll&&typeof input.poll==="object"?input.poll:null;
      if(content.length>20000||requested.length>10||requested.some(x=>!x||!["image","video"].includes(x.type)||!text(x.id,64))||new Set(requested.map(x=>x.id)).size!==requested.length)return json({error:"validation_error",message:"Add text, up to 10 valid media files, or a poll."},400);
      if(!content&&!requested.length&&!pollInput)return json({error:"validation_error",message:"Write something, attach media or create a poll."},400);
      const mentionNames=[...new Set([...content.matchAll(/(?:^|[\s(])@([A-Za-z0-9_]{3,24})\b/g)].map(m=>m[1].toLowerCase()))];
      let mentionRecipients=[];
      if(mentionNames.length){
        const marks=mentionNames.map(()=>"?").join(",");
        const found=await env.DB.prepare("SELECT u.id,u.username FROM users u JOIN community_members cm ON cm.user_id=u.id AND cm.community_id=? AND cm.status='active' WHERE u.status='active' AND lower(u.username) IN ("+marks+")").bind(community.id,...mentionNames).all();
        const byName=new Map((found.results||[]).map(person=>[person.username.toLowerCase(),person]));
        if(mentionNames.some(name=>!byName.has(name)))return json({error:"mention_requires_community_membership",message:"You can mention active members of this community only."},403);
        mentionRecipients=[...byName.values()].filter(person=>person.id!==auth.sub);
      }
      const verified=[];
      for(const [position,item] of requested.entries()){
        const asset=item.type==="image"?await env.DB.prepare("SELECT id FROM gomogie_media_assets WHERE id=? AND owner_id=? AND purpose='post' AND status='ready'").bind(item.id,auth.sub).first():await env.DB.prepare("SELECT id FROM gomogie_video_assets WHERE id=? AND owner_id=? AND status='ready'").bind(item.id,auth.sub).first();
        if(!asset)return json({error:"media_not_available",message:"One or more attachments are unavailable or do not belong to your account."},404);
        verified.push({type:item.type,id:asset.id,position});
      }
      let poll=null;
      if(pollInput){
        const question=String(pollInput.question||"").trim(),rawOptions=Array.isArray(pollInput.options)?pollInput.options:[],clean=rawOptions.map(x=>String(x||"").trim()),unique=new Set(clean.map(x=>x.toLowerCase()));
        if(!text(question,180)||clean.length<2||clean.length>4||clean.some(x=>!text(x,80))||unique.size!==clean.length)return json({error:"invalid_poll",message:"A poll needs a question and 2–4 unique options."},400);
        poll={question,options:clean,endsAt:new Date(Date.now()+7*86400000).toISOString()};
      }
      const id=uuid(),now=new Date().toISOString(),postVisibility=community.visibility==="public"?"public":"private";
      const statements=[env.DB.prepare("INSERT INTO posts (id,user_id,content,visibility,status,comments_enabled,created_at,updated_at) VALUES (?,?,?,?,'published',1,?,?)").bind(id,auth.sub,content,postVisibility,now,now),env.DB.prepare("INSERT INTO community_posts (community_id,post_id,created_at,is_pinned) VALUES (?,?,?,0)").bind(community.id,id,now)];
      for(const item of verified)statements.push(env.DB.prepare("INSERT INTO gomogie_post_attachments (id,post_id,media_type,media_id,video_id,position,created_at) VALUES (?,?,?,?,?,?,?)").bind(uuid(),id,item.type,item.type==="image"?item.id:null,item.type==="video"?item.id:null,item.position,now));
      if(poll){statements.push(env.DB.prepare("INSERT INTO community_post_polls (post_id,question,ends_at,created_at) VALUES (?,?,?,?)").bind(id,poll.question,poll.endsAt,now));for(const [position,option] of poll.options.entries())statements.push(env.DB.prepare("INSERT INTO community_poll_options (id,post_id,option_text,position) VALUES (?,?,?,?)").bind(uuid(),id,option,position));}
      await env.DB.batch(statements);
      const recipients=await env.DB.prepare("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND user_id<>? LIMIT 500").bind(community.id,auth.sub).all();
      const mentionedIds=new Set(mentionRecipients.map(person=>person.id));
      for(const recipient of recipients.results||[]){if(mentionedIds.has(recipient.user_id))continue;await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipient.user_id,auth.sub,"new_post",id,now).run();await notifyPushDevices(env,recipient.user_id,{id,actorId:auth.sub,type:"new_post",preview:content.slice(0,120)});}
      for(const recipient of mentionRecipients){await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipient.id,auth.sub,"mention",id,now).run();await notifyPushDevices(env,recipient.id,{id,postId:id,actorId:auth.sub,type:"mention",preview:content.slice(0,120)});}
      return json({post:{id,content,createdAt:now,mediaItems:verified.map(x=>({type:x.type,id:x.id,url:x.type==="image"?mediaUrl(x.id):videoUrl(x.id),position:x.position})),poll}},201);
    }
    if(action==="posts"&&actionId&&(method==="PATCH"||method==="DELETE")){
      const existing=await env.DB.prepare("SELECT p.id,p.user_id,cp.is_pinned FROM community_posts cp JOIN posts p ON p.id=cp.post_id WHERE cp.community_id=? AND p.id=?").bind(community.id,actionId).first();
      if(!existing)return json({error:"post_not_found"},404);
      if(existing.user_id!==auth.sub&&!isManager)return json({error:"forbidden"},403);
      if(method==="DELETE"){await env.DB.prepare("DELETE FROM posts WHERE id=?").bind(actionId).run();return json({deleted:true});}
      const input=await readJson(request),now=new Date().toISOString();
      if(input?.pinned!==undefined){if(!isManager)return json({error:"forbidden"},403);await env.DB.prepare("UPDATE community_posts SET is_pinned=? WHERE community_id=? AND post_id=?").bind(input.pinned?1:0,community.id,actionId).run();return json({pinned:Boolean(input.pinned)});}
      if(typeof input?.content!=="string"||input.content.length>20000)return json({error:"validation_error",message:"Post text must be 20,000 characters or fewer."},400);
      await env.DB.prepare("UPDATE posts SET content=?,updated_at=? WHERE id=?").bind(input.content.trim(),now,actionId).run();
      return json({updated:true});
    }
    if(!action&&method==="PATCH"){
      if(community.owner_id!==auth.sub)return json({error:"forbidden"},403);
      const input=await readJson(request),name=String(input?.name||"").trim(),description=String(input?.description||"").trim(),visibility=input?.visibility||community.visibility,category=String(input?.category||community.category||"General").trim(),coverImageUrl=String(input?.coverImageUrl??community.cover_image_url??"").trim();
      const validCategories=["Architecture","Business","Education","Entertainment","Lifestyle","Music","Photography","Sports","Technology","Travel","Other","General"];
      let validCover=false;try{const coverUrl=new URL(coverImageUrl);validCover=!coverImageUrl||coverUrl.protocol==="https:";}catch{validCover=!coverImageUrl;}
      if(!text(name,60)||description.length>500||!["public","private","approval"].includes(visibility)||!validCategories.includes(category)||coverImageUrl.length>1000||!validCover)return json({error:"validation_error",message:"Check the community name, description, topic, privacy and HTTPS cover image URL."},400);
      const now=new Date().toISOString();
      const statements=[env.DB.prepare("UPDATE communities SET name=?,description=?,category=?,visibility=?,cover_image_url=?,updated_at=? WHERE id=?").bind(name,description,category,visibility,coverImageUrl,now,community.id)];
      if(community.visibility==="public"&&visibility!=="public")statements.push(env.DB.prepare("UPDATE posts SET visibility='private',updated_at=? WHERE id IN (SELECT post_id FROM community_posts WHERE community_id=?)").bind(now,community.id));
      await env.DB.batch(statements);
      return json({updated:true});
    }
    if(!action&&method==="DELETE"){
      if(community.owner_id!==auth.sub)return json({error:"forbidden"},403);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM community_posts WHERE community_id=?").bind(community.id),
        env.DB.prepare("DELETE FROM community_members WHERE community_id=?").bind(community.id),
        env.DB.prepare("DELETE FROM communities WHERE id=?").bind(community.id)
      ]);
      return json({deleted:true});
    }
    if(!action&&method==="GET"){
      const count=await env.DB.prepare("SELECT COUNT(*) n FROM community_members WHERE community_id=? AND status='active'").bind(community.id).first();
      const owner=await env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(community.owner_id).first();
      return json({community:{id:community.id,name:community.name,slug:community.slug,description:community.description,category:community.category||"General",coverImageUrl:community.cover_image_url||"",visibility:community.visibility,createdAt:community.created_at,memberCount:Number(count?.n||0),membershipStatus:mine?.status||null,membershipRole:mine?.membership_role||null,owner:{id:owner.id,username:owner.username,displayName:owner.display_name||owner.username,avatarUrl:owner.avatar_url||""}}});
    }
  }

  const mediaReadMatch = path.match(/^\/v1\/media\/([0-9a-f-]+)$/i);
  if (mediaReadMatch && method === "GET") {
    if (!env.MEDIA_BUCKET) return json({ error: "media_storage_unavailable" }, 503);
    const asset = await env.DB.prepare("SELECT object_key,mime_type,size_bytes FROM gomogie_media_assets WHERE id=? AND status='ready'").bind(mediaReadMatch[1]).first();
    if (!asset) return json({ error: "media_not_found" }, 404);
    const object = await env.MEDIA_BUCKET.get(asset.object_key);
    if (!object) return json({ error: "media_not_found" }, 404);
    return new Response(object.body, { headers: { "content-type": asset.mime_type, "content-length": String(asset.size_bytes), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
  }

  const videoReadMatch = path.match(/^\/v1\/videos\/([0-9a-f-]+)$/i);
  if (videoReadMatch && method === "GET") {
    if (!env.MEDIA_BUCKET) return json({ error: "media_storage_unavailable" }, 503);
    const asset = await env.DB.prepare("SELECT object_key,size_bytes FROM gomogie_video_assets WHERE id=? AND status='ready'").bind(videoReadMatch[1]).first();
    if (!asset) return json({ error: "video_not_found" }, 404);
    const rangeHeader=request.headers.get("Range");
    let object,headers={"content-type":"video/mp4","accept-ranges":"bytes","cache-control":"public, max-age=31536000, immutable","x-content-type-options":"nosniff"};
    if(rangeHeader){
      const match=rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
      if(!match)return new Response(null,{status:416,headers:{"content-range":"bytes */"+asset.size_bytes,"accept-ranges":"bytes"}});
      let start=match[1]?Number(match[1]):null,end=match[2]?Number(match[2]):null;
      if(start===null){const suffix=end||0;start=Math.max(0,asset.size_bytes-suffix);end=asset.size_bytes-1}
      else if(end===null)end=asset.size_bytes-1;
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=asset.size_bytes)return new Response(null,{status:416,headers:{"content-range":"bytes */"+asset.size_bytes,"accept-ranges":"bytes"}});
      end=Math.min(end,asset.size_bytes-1);
      object=await env.MEDIA_BUCKET.get(asset.object_key,{range:{offset:start,length:end-start+1}});
      if(!object)return json({error:"video_not_found"},404);
      headers["content-length"]=String(end-start+1);headers["content-range"]="bytes "+start+"-"+end+"/"+asset.size_bytes;
      return new Response(object.body,{status:206,headers});
    }
    object=await env.MEDIA_BUCKET.get(asset.object_key);
    if(!object)return json({error:"video_not_found"},404);
    headers["content-length"]=String(asset.size_bytes);
    return new Response(object.body,{headers});
  }

  if (path === "/v1/videos" && method === "POST") {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > VIDEO_LIMIT + 65536) return json({ error: "file_size_invalid", message: "Saiz video maksimum ialah 50 MB." }, 413);
    if (!env.MEDIA_BUCKET) return json({ error: "media_storage_unavailable", message: "Cloudflare R2 belum dihubungkan kepada Worker." }, 503);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "validation_error", message: "Fail video diperlukan." }, 400);
    if (!file.size || file.size > VIDEO_LIMIT) return json({ error: "file_size_invalid", message: "Saiz video maksimum ialah 50 MB." }, 413);
    if (file.type !== "video/mp4") return json({ error: "unsupported_video", message: "Format video yang disokong ialah MP4." }, 415);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isMp4(bytes)) return json({ error: "unsupported_video", message: "Fail bukan MP4 yang sah." }, 415);
    const id = uuid(), now = new Date().toISOString(), key = "users/" + auth.sub + "/videos/" + id + ".mp4";
    await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: "video/mp4", cacheControl: "public, max-age=31536000, immutable" }, customMetadata: { ownerId: auth.sub, purpose: "video" } });
    try {
      await env.DB.prepare("INSERT INTO gomogie_video_assets (id,owner_id,object_key,mime_type,size_bytes,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(id, auth.sub, key, "video/mp4", file.size, "ready", now).run();
    } catch (error) { await env.MEDIA_BUCKET.delete(key); throw error; }
    return json({ video: { id, url: videoUrl(id), mimeType: "video/mp4", size: file.size, createdAt: now } }, 201);
  }

  if (path === "/v1/message-files" && method === "POST") {
    const declared=Number(request.headers.get("content-length")||0);
    if(declared>50*1024*1024+65536)return json({error:"file_size_invalid",message:"Saiz lampiran maksimum ialah 50 MB."},413);
    if(!env.MEDIA_BUCKET)return json({error:"media_storage_unavailable",message:"Cloudflare R2 belum tersedia."},503);
    const form=await request.formData(),file=form.get("file");
    if(!(file instanceof File)||!file.size)return json({error:"unsupported_file",message:"Fail lampiran tidak sah."},415);
    const extension=String(file.name||"").split(".").pop().toLowerCase();
    const videoMimeByExtension={mp4:"video/mp4",mov:"video/quicktime",webm:"video/webm","3gp":"video/3gpp"};
    const mimeType=file.type||videoMimeByExtension[extension]||"";
    const videoTypes=new Set(["video/mp4","video/quicktime","video/webm","video/3gpp"]);
    const isVideo=videoTypes.has(mimeType),limit=isVideo?50*1024*1024:20*1024*1024;
    const allowed=new Set(["application/pdf","text/plain","application/zip","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","application/msword","application/vnd.ms-excel","audio/mp4","audio/webm","audio/aac","audio/mpeg","audio/ogg"]);
    if(file.size>limit)return json({error:"file_size_invalid",message:isVideo?"Saiz video maksimum ialah 50 MB.":"Saiz fail maksimum ialah 20 MB."},413);
    if(!isVideo&&!allowed.has(mimeType))return json({error:"unsupported_file",message:"Format fail tidak disokong."},415);
    const id=uuid(),now=new Date().toISOString(),name=String(file.name||"attachment").replace(/[^a-zA-Z0-9._ -]/g,"_").slice(0,120)||"attachment",key="users/"+auth.sub+"/messages/"+id;
    await env.MEDIA_BUCKET.put(key,new Uint8Array(await file.arrayBuffer()),{httpMetadata:{contentType:mimeType,cacheControl:"private, no-store"},customMetadata:{ownerId:auth.sub,fileName:name}});
    try{await env.DB.prepare("INSERT INTO gomogie_message_files (id,owner_id,object_key,file_name,mime_type,size_bytes,created_at) VALUES (?,?,?,?,?,?,?)").bind(id,auth.sub,key,name,mimeType,file.size,now).run()}
    catch(error){await env.MEDIA_BUCKET.delete(key);throw error}
    return json({file:{id,name,mimeType,size:file.size,url:"/v1/message-files/"+id}},201);
  }
  const messageFileRead=path.match(/^\/v1\/message-files\/([0-9a-f-]+)$/i);
  if(messageFileRead&&method==="GET"){
    const asset=await env.DB.prepare(
      "SELECT f.object_key,f.file_name,f.mime_type,f.size_bytes FROM gomogie_message_files f WHERE f.id=? AND ("+
      "f.owner_id=? OR EXISTS (SELECT 1 FROM gomogie_message_attachments a JOIN messages m ON m.id=a.message_id JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE a.file_id=f.id AND cm.user_id=?)"+
      ")"
    ).bind(messageFileRead[1],auth.sub,auth.sub).first();
    if(!asset||!env.MEDIA_BUCKET)return json({error:"file_not_found"},404);
    const object=await env.MEDIA_BUCKET.get(asset.object_key);if(!object)return json({error:"file_not_found"},404);
    const disposition=url.searchParams.get("download")==="1"?"attachment":"inline";
    return new Response(object.body,{headers:{"content-type":asset.mime_type,"content-length":String(asset.size_bytes),"content-disposition":disposition+'; filename="'+asset.file_name.replace(/["\\\\]/g,"_")+'"',"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
  }
  if (path === "/v1/media" && method === "POST") {
    const requestId = uuid();
    let stage = "validate_request";
    let uploadedKey = null;
    try {
      const declaredLength = Number(request.headers.get("content-length") || 0);
      if (declaredLength > IMAGE_LIMIT + 65536) return json({ error: "file_size_invalid", message: "Saiz gambar maksimum ialah 8 MB." }, 413);
      if (!env.MEDIA_BUCKET) return json({ error: "media_storage_unavailable", message: "Cloudflare R2 belum dihubungkan kepada Worker." }, 503);

      stage = "read_multipart";
      const form = await request.formData();
      const file = form.get("file"), purpose = form.get("purpose");
      if (!(file instanceof File) || !["avatar","cover","post","message"].includes(purpose)) return json({ error: "validation_error", message: "Fail gambar dan tujuan upload diperlukan." }, 400);
      if (!file.size || file.size > IMAGE_LIMIT) return json({ error: "file_size_invalid", message: "Saiz gambar maksimum ialah 8 MB." }, 413);

      stage = "inspect_image";
      const bytes = new Uint8Array(await file.arrayBuffer());
      const detected = detectImageType(bytes);
      if (!detected || detected !== file.type) return json({ error: "unsupported_image", message: "Format yang disokong: JPEG, PNG, WebP dan GIF." }, 415);

      const id = uuid(), now = new Date().toISOString();
      const extension = ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/gif":"gif" })[detected];
      const key = "users/" + auth.sub + "/" + purpose + "/" + id + "." + extension;
      stage = "store_image";
      await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: detected, cacheControl: "public, max-age=31536000, immutable" }, customMetadata: { ownerId: auth.sub, purpose } });
      uploadedKey = key;

      stage = "save_image_record";
      const statements = [env.DB.prepare("INSERT INTO gomogie_media_assets (id,owner_id,purpose,media_context,object_key,mime_type,size_bytes,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, auth.sub, purpose === "message" ? "post" : purpose, purpose, key, detected, file.size, "ready", now)];
      if (purpose === "avatar" || purpose === "cover") {
        const column = purpose === "avatar" ? "avatar_url" : "cover_url";
        statements.push(env.DB.prepare("UPDATE profiles SET " + column + "=?,updated_at=? WHERE user_id=?").bind(mediaUrl(id), now, auth.sub));
      }
      await env.DB.batch(statements);
      uploadedKey = null;
      return json({ media: { id, purpose, url: mediaUrl(id), mimeType: detected, size: file.size, createdAt: now } }, 201);
    } catch (error) {
      if (uploadedKey) {
        try { await env.MEDIA_BUCKET.delete(uploadedKey); }
        catch (cleanupError) { console.error("GomoGie image upload cleanup failed", { requestId, stage, error: String(cleanupError?.message || cleanupError) }); }
      }
      const detail = String(error?.message || error || "");
      console.error("GomoGie image upload failed", { requestId, stage, error: detail.slice(0, 500) });
      if (/D1's free tier daily row read limit/i.test(detail)) return json({ error: "d1_daily_read_limit", message: "Had bacaan harian D1 telah dicapai. Cuba semula selepas had ditetapkan semula.", requestId }, 503, { "retry-after": "3600" });
      if (/D1's free tier daily row write limit/i.test(detail)) return json({ error: "d1_daily_write_limit", message: "Had penulisan harian D1 telah dicapai. Cuba semula selepas had ditetapkan semula.", requestId }, 503, { "retry-after": "3600" });
      return json({ error: "media_upload_failed", message: "Upload gambar gagal pada peringkat " + stage + ". Sila cuba sekali lagi.", stage, requestId }, 500);
    }
  }

  if (path === "/v1/auth/me" && method === "GET") {
    const row = await env.DB.prepare("SELECT u.id,u.email,u.username,u.status,u.created_at,p.display_name,p.bio,p.avatar_url,p.cover_url,p.website,p.location,p.is_private FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?")
      .bind(auth.sub).first();
    if (!row || row.status !== "active") return json({ error: "user_not_found" }, 404);
    return json({ user: { id: row.id, email: row.email, username: row.username, createdAt: row.created_at }, profile: { displayName: row.display_name, bio: row.bio, avatarUrl: row.avatar_url, coverUrl: row.cover_url, website: row.website, location: row.location, isPrivate: Boolean(row.is_private) } });
  }

  if (path === "/v1/auth/me" && method === "PUT") {
    const input = await readJson(request);
    if (!input || !text(input.displayName, 60) ||
        (input.bio !== undefined && typeof input.bio !== "string") ||
        (input.location !== undefined && typeof input.location !== "string") ||
        (input.website !== undefined && typeof input.website !== "string") ||
        (input.avatarUrl !== undefined && typeof input.avatarUrl !== "string") ||
        (input.coverUrl !== undefined && typeof input.coverUrl !== "string") || (input.isPrivate !== undefined && typeof input.isPrivate !== "boolean")) {
      return json({ error: "validation_error", message: "Maklumat profil tidak sah." }, 400);
    }
    const fields = {
      bio: (input.bio || "").trim(),
      location: (input.location || "").trim(),
      website: (input.website || "").trim(),
      avatarUrl: (input.avatarUrl || "").trim(),
      coverUrl: (input.coverUrl || "").trim()
    };
    if (fields.bio.length > 160 || fields.location.length > 80 || fields.website.length > 120 ||
        fields.avatarUrl.length > 2048 || fields.coverUrl.length > 2048) {
      return json({ error: "validation_error", message: "Satu atau lebih medan melebihi had aksara." }, 400);
    }
    for (const value of [fields.website, fields.avatarUrl, fields.coverUrl]) {
      if (value && !/^https:\/\//i.test(value)) {
        return json({ error: "invalid_url", message: "Pautan profil mestilah bermula dengan https://." }, 400);
      }
    }
    const now = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE profiles SET display_name=?,bio=?,location=?,website=?,avatar_url=COALESCE(?,avatar_url),cover_url=COALESCE(?,cover_url),is_private=COALESCE(?,is_private),updated_at=? WHERE user_id=?"
    ).bind(input.displayName.trim(), fields.bio, fields.location, fields.website,
      fields.avatarUrl || null, fields.coverUrl || null, input.isPrivate === undefined ? null : (input.isPrivate ? 1 : 0), now, auth.sub).run();
    const row = await env.DB.prepare(
      "SELECT u.id,u.email,u.username,u.created_at,p.display_name,p.bio,p.avatar_url,p.cover_url,p.website,p.location,p.is_private FROM users u JOIN profiles p ON p.user_id=u.id WHERE u.id=?"
    ).bind(auth.sub).first();
    if (!row) return json({ error: "profile_not_found" }, 404);
    return json({ user: { id: row.id, email: row.email, username: row.username, createdAt: row.created_at },
      profile: { displayName: row.display_name, bio: row.bio, avatarUrl: row.avatar_url,
        coverUrl: row.cover_url, website: row.website, location: row.location, isPrivate: Boolean(row.is_private) } });
  }

  if(path==="/v1/push/public-key"&&method==="GET")return json({publicKey:env.VAPID_PUBLIC_KEY||null,configured:!!(env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_JWK&&env.VAPID_SUBJECT)});
  if(path==="/v1/push/subscribe"&&method==="POST"){
    const input=await readJson(request),sub=input?.subscription;
    if(!sub?.endpoint||!sub?.keys?.p256dh||!sub?.keys?.auth)return json({error:"invalid_subscription"},400);
    let endpoint;try{endpoint=new URL(sub.endpoint);if(endpoint.protocol!=="https:")throw new Error()}catch{return json({error:"invalid_endpoint"},400)}
    const now=new Date().toISOString(),id=uuid();
    await env.DB.prepare("INSERT INTO gomogie_push_subscriptions (id,user_id,endpoint,p256dh,auth_secret,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,updated_at=excluded.updated_at")
      .bind(id,auth.sub,endpoint.href,sub.keys.p256dh,sub.keys.auth,now,now).run();
    return json({subscribed:true});
  }
  if(path==="/v1/push/subscribe"&&method==="DELETE"){
    const input=await readJson(request),endpoint=typeof input?.endpoint==="string"?input.endpoint:"";
    if(!endpoint)return json({error:"endpoint_required"},400);
    await env.DB.prepare("DELETE FROM gomogie_push_subscriptions WHERE user_id=? AND endpoint=?").bind(auth.sub,endpoint).run();
    return json({subscribed:false});
  }
  if (path === "/v1/notifications" && method === "GET") {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 30)));
    const rows = await env.DB.prepare(
      "SELECT n.id,n.type,n.entity_id,n.message_id,n.is_read,n.created_at,n.actor_id,u.username,p.display_name,p.avatar_url,"+
      "CASE WHEN n.type IN ('comment','mention') THEN COALESCE((SELECT c.post_id FROM comments c WHERE c.id=n.entity_id),(SELECT po.id FROM posts po WHERE po.id=n.entity_id)) WHEN n.type='reaction' THEN n.entity_id END AS post_id,"+
      "(SELECT substr(po.content,1,160) FROM posts po WHERE po.id=CASE WHEN n.type IN ('comment','mention') THEN COALESCE((SELECT c.post_id FROM comments c WHERE c.id=n.entity_id),(SELECT px.id FROM posts px WHERE px.id=n.entity_id)) WHEN n.type IN ('reaction','new_post') THEN n.entity_id END) AS post_preview,"+
      "(SELECT substr(c.content,1,160) FROM comments c WHERE c.id=n.entity_id AND n.type IN ('comment','mention')) AS comment_preview,"+
      "(SELECT CASE WHEN c.parent_id IS NOT NULL AND EXISTS (SELECT 1 FROM comments parent WHERE parent.id=c.parent_id AND parent.user_id=n.recipient_id) THEN 1 ELSE 0 END FROM comments c WHERE c.id=n.entity_id AND n.type='comment') AS is_reply_to_recipient,"+
      "COALESCE((SELECT substr(m.content,1,160) FROM messages m WHERE m.id=n.message_id AND m.sender_id=n.actor_id AND n.type IN ('message','message_request')),(SELECT substr(m.content,1,160) FROM messages m WHERE m.conversation_id=n.entity_id AND m.sender_id=n.actor_id AND m.created_at<=n.created_at AND n.type IN ('message','message_request') ORDER BY m.created_at DESC LIMIT 1)) AS message_preview,"+
      "(SELECT r.reaction_type FROM reactions r WHERE r.post_id=n.entity_id AND r.user_id=n.actor_id AND n.type='reaction') AS reaction_type "+
      "FROM notifications n LEFT JOIN users u ON u.id=n.actor_id LEFT JOIN profiles p ON p.user_id=n.actor_id WHERE n.recipient_id=? ORDER BY n.created_at DESC LIMIT ?"
    ).bind(auth.sub, limit).all();
    const unread = await env.DB.prepare("SELECT COUNT(*) AS count FROM notifications WHERE recipient_id=? AND is_read=0").bind(auth.sub).first();
    return json({ items: (rows.results || []).map(row => ({ id: row.id, type: row.type, entityId: row.entity_id, messageId: row.message_id||null, postId: row.post_id||null, postPreview:row.post_preview||"", commentPreview:row.comment_preview||"", isReply:!!row.is_reply_to_recipient, messagePreview:row.message_preview||"", reactionType:row.reaction_type||null, isRead: Boolean(row.is_read), createdAt: row.created_at, actor: row.actor_id ? { id: row.actor_id, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url } : null })), unreadCount: Number(unread?.count || 0) });
  }
  const notificationReadMatch = path.match(/^\/v1\/notifications\/([0-9a-f-]+)\/read$/i);
  if (notificationReadMatch && method === "PATCH") {
    const result = await env.DB.prepare("UPDATE notifications SET is_read=1 WHERE id=? AND recipient_id=?").bind(notificationReadMatch[1], auth.sub).run();
    if (!result.meta?.changes) return json({ error: "notification_not_found" }, 404);
    return json({ updated: true });
  }
  if (path === "/v1/notifications/read-all" && method === "PATCH") {
    const result = await env.DB.prepare("UPDATE notifications SET is_read=1 WHERE recipient_id=? AND is_read=0").bind(auth.sub).run();
    return json({ updated: Number(result.meta?.changes || 0) });
  }
  if (path === "/v1/notifications" && method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM notifications WHERE recipient_id=?").bind(auth.sub).run();
    return json({ deleted: Number(result.meta?.changes || 0) });
  }
  const notificationDeleteMatch = path.match(/^\/v1\/notifications\/([0-9a-f-]+)$/i);
  if (notificationDeleteMatch && method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM notifications WHERE id=? AND recipient_id=?").bind(notificationDeleteMatch[1], auth.sub).run();
    if (!result.meta?.changes) return json({ error: "notification_not_found" }, 404);
    return json({ deleted: true, notificationId: notificationDeleteMatch[1] });
  }

  if(path==="/v1/news/preferences"&&method==="GET"){const row=await env.DB.prepare("SELECT region_code,interests_json FROM gomogie_news_preferences WHERE user_id=?").bind(auth.sub).first();let interests=["national","politics","business","technology","sports","entertainment","world","lifestyle"];try{if(row?.interests_json)interests=JSON.parse(row.interests_json)}catch{}return json({region:row?.region_code||"MY",interests})}
  if(path==="/v1/news/preferences"&&method==="PUT"){const input=await readJson(request),regions=["MY","MY-PRK","MY-KUL","MY-SEL","MY-JHR","MY-PNG","MY-KDH","MY-NSN","MY-MLK","MY-PAH","MY-TRG","MY-KTN","MY-PLS","MY-SBH","MY-SWK"],categories=["national","politics","business","technology","sports","entertainment","world","lifestyle"],interests=Array.isArray(input?.interests)?[...new Set(input.interests.filter(x=>categories.includes(x)))]:null;if(!input||!regions.includes(input.region)||!interests||!interests.length)return json({error:"validation_error",message:"Pilih lokasi dan sekurang-kurangnya satu minat."},400);await env.DB.prepare("INSERT INTO gomogie_news_preferences (user_id,region_code,interests_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET region_code=excluded.region_code,interests_json=excluded.interests_json,updated_at=excluded.updated_at").bind(auth.sub,input.region,JSON.stringify(interests),new Date().toISOString()).run();return json({saved:true,region:input.region,interests})}
  if(path==="/v1/news"&&method==="GET"){
    const requestedMode=url.searchParams.get("mode");const mode=["global","archive","videos"].includes(requestedMode)?requestedMode:"for-you";
    const limit=Math.min(mode==="videos"?100:30,Math.max(1,Number(url.searchParams.get("limit")||(mode==="videos"?60:12))));
    const offset=Math.max(0,Math.floor(Number(url.searchParams.get("offset")||0)));
    let region="MY",interests=["national","politics","business","technology","sports","entertainment","world","lifestyle"];
    if(auth&&mode==="for-you"){
      const pref=await env.DB.prepare("SELECT region_code,interests_json FROM gomogie_news_preferences WHERE user_id=?").bind(auth.sub).first();
      region=pref?.region_code||"MY";
      try{if(pref?.interests_json)interests=JSON.parse(pref.interests_json)}catch{}
    }
    const archiveMode=mode==="archive";if(!archiveMode)await env.DB.prepare("UPDATE gomogie_news_items SET status='archived' WHERE status='published' AND julianday(published_at)<julianday('now','-72 hours')").run();const base="WITH ranked_news AS (SELECT n.id,n.title,n.summary,n.body_text,n.image_url,n.canonical_url,n.category,n.region_code,n.published_at,n.content_type,n.embed_url,n.source_id,s.name AS source_name,s.language AS language,(SELECT COUNT(*) FROM gomogie_news_items t WHERE t.category=n.category AND julianday(t.published_at)>=julianday('now','-12 hours')) AS trend_score,ROW_NUMBER() OVER (PARTITION BY n.source_id ORDER BY n.published_at DESC) AS source_rank FROM gomogie_news_items n JOIN gomogie_news_sources s ON s.id=n.source_id WHERE n.status='"+(archiveMode?"archived":"published")+"' AND julianday(n.published_at)>=julianday('now','-"+(archiveMode?"30":mode==="videos"?"7":"3")+" days') ) SELECT * FROM ranked_news WHERE source_rank<=100 ";
    const readItems=async()=>{
      if(mode==="videos"){
        return await env.DB.prepare(base+"AND content_type IN ('video','documentary') ORDER BY published_at DESC LIMIT ? OFFSET ?").bind(limit,offset).all();
      }
      if(mode==="for-you"&&auth){
        const regionClause=region==="MY"?"":" AND region_code IN ('MY',?)";
        const sql=base+"AND category IN (SELECT value FROM json_each(?))"+regionClause+" ORDER BY CASE WHEN region_code=? THEN 0 ELSE 1 END,published_at DESC LIMIT ? OFFSET ?";
        const binds=region==="MY"?[JSON.stringify(interests),region,limit,offset]:[JSON.stringify(interests),region,region,limit,offset];
        return await env.DB.prepare(sql).bind(...binds).all();
      }
      return await env.DB.prepare(base+"ORDER BY published_at DESC LIMIT ? OFFSET ?").bind(limit,offset).all();
    };
    let rows=await readItems();
    let refreshed=false,personalizedFallback=false;
    // A member's saved interests can temporarily have no matching publishers.
    // Keep Pulse useful by falling back to current articles rather than returning
    // an empty For You page while Global Trending has available stories.
    if(mode==="for-you"&&auth&&!(rows.results||[]).some(item=>(item.content_type||"article")==="article")){
      const fallbackRows=await env.DB.prepare(base+"AND content_type='article' ORDER BY published_at DESC LIMIT ? OFFSET ?").bind(limit,offset).all();
      if((fallbackRows.results||[]).length){rows=fallbackRows;personalizedFallback=true;}
    }
    // For You may refresh an empty catalogue. Video discovery also checks APHD's
    // own feed freshness so this publisher is not hidden behind another source's
    // last-checked timestamp. The scheduled 15-minute sync remains the normal path.
    if(mode==="for-you"&&!(rows.results||[]).length){
      const last=await env.DB.prepare("SELECT last_checked_at FROM gomogie_news_sources WHERE id='bernama-en' AND active=1").first();
      const lastAt=last?.last_checked_at?Date.parse(last.last_checked_at):0;
      if(!lastAt||Date.now()-lastAt>120000){
        refreshed=true;
        await syncNewsFeedsSingleFlight(env);
        rows=await readItems();
      }
    } else if(mode==="videos") {
      const videoSourceIds=NEWS_FEEDS.filter(feed=>feed.contentType==="video"||feed.contentType==="documentary").map(feed=>feed.id);
      const placeholders=videoSourceIds.map(()=>"?").join(",");
      const videoSources=videoSourceIds.length?await env.DB.prepare("SELECT id,last_checked_at FROM gomogie_news_sources WHERE active=1 AND id IN ("+placeholders+")").bind(...videoSourceIds).all():{results:[]};
      const staleVideoSource=(videoSources.results||[]).some(source=>{const lastAt=source.last_checked_at?Date.parse(source.last_checked_at):0;return !lastAt||!Number.isFinite(lastAt)||Date.now()-lastAt>15*60*1000});
      if(staleVideoSource){
        refreshed=true;
        await syncNewsFeedsSingleFlight(env);
        rows=await readItems();
      }
    }
    const currentItems=(rows.results||[]);
    // Article and image hydration is deliberately limited to For You. Global,
    // Archive and Videos are read-only discovery queries and must not fan out
    // into dozens of extra publisher fetches and D1 updates.
    if(mode==="for-you"){
      const missingImages=currentItems.filter(item=>!item.image_url&&item.canonical_url).slice(0,6);
      const needArticle=currentItems.filter(item=>(item.content_type||"article")==="article"&&item.canonical_url&&(!item.body_text||String(item.body_text).trim().length<180||String(item.body_text).trim()===String(item.summary||"").trim())).slice(0,4);
      await Promise.all([
        ...missingImages.map(async item=>{const image=await fetchNewsOgImage(item.canonical_url);if(image){item.image_url=image;await env.DB.prepare("UPDATE gomogie_news_items SET image_url=? WHERE id=? AND (image_url IS NULL OR image_url='')").bind(image,item.id).run()}}),
        ...needArticle.map(async item=>{const article=await fetchNewsArticleContent(item.canonical_url);if(article){if(article.body)item.body_text=article.body;if(!item.summary||String(item.summary).trim()===String(item.body_text||"").trim())item.summary=article.summary||String(article.body||"").slice(0,700);await env.DB.prepare("UPDATE gomogie_news_items SET summary=CASE WHEN ?<>'' THEN ? ELSE summary END,body_text=CASE WHEN ?<>'' THEN ? ELSE body_text END WHERE id=?").bind(article.summary||"",article.summary||"",article.body||"",article.body||"",item.id).run()}})
      ]);
    }
    const source=await env.DB.prepare("SELECT name,last_checked_at,last_error FROM gomogie_news_sources WHERE id='bernama-en'").first();
    const videoSourceIds=NEWS_FEEDS.filter(feed=>feed.contentType==="video"||feed.contentType==="documentary").map(feed=>feed.id);
    const videoPlaceholders=videoSourceIds.map(()=>"?").join(",");
    const sourceStatuses=videoSourceIds.length?await env.DB.prepare("SELECT s.id,s.name,s.active,s.last_checked_at,s.last_error,r.last_attempt_at,r.last_success_at,r.last_http_status,r.feed_item_count,r.accepted_count,r.upsert_changes,r.last_error AS run_error FROM gomogie_news_sources s LEFT JOIN gomogie_news_source_runs r ON r.source_id=s.id WHERE s.id IN ("+videoPlaceholders+") ORDER BY s.name,s.id").bind(...videoSourceIds).all():{results:[]};
    return json({mode,region,interests,refreshed,personalizedFallback,sourceStatus:{name:source?.name||"BERNAMA",lastCheckedAt:source?.last_checked_at||null,lastError:source?.last_error||null},sourceStatuses:sourceStatuses.results||[],items:(rows.results||[]).map(x=>({...x,title:decodeNewsXml(x.title).replace(/Â/g,""),summary:(x.content_type==="video"||x.content_type==="documentary")?"":decodeNewsXml(x.summary).replace(/Â/g,""),body_text:(x.content_type==="video"||x.content_type==="documentary")?"":decodeNewsXml(x.body_text).replace(/Â/g,""),trendScore:Number(x.trend_score||0)}))});
  }
  if (path === "/v1/feed" && method === "GET") {
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit") || 20)));
    const offset = Math.min(100000, Math.max(0, Number(url.searchParams.get("offset") || 0)));
    const sinceRaw = url.searchParams.get("since");
    const incremental = sinceRaw !== null;
    const since = incremental ? Number(sinceRaw) : 0;
    if (incremental && (!Number.isSafeInteger(since) || since < 0)) return json({ error:"validation_error", message:"Feed sync cursor is invalid." },400);
    let syncCursor = since;
    let changedIds = [];
    if (incremental) {
      const changes = await env.DB.prepare("SELECT seq,post_id FROM gomogie_feed_changes WHERE seq>? ORDER BY seq ASC LIMIT 500").bind(since).all();
      const changeRows = changes.results || [];
      if (changeRows.length) {
        syncCursor = Number(changeRows[changeRows.length-1].seq);
        changedIds = [...new Set(changeRows.map(row=>row.post_id).filter(Boolean))];
      }
    } else {
      const cursorRow = await env.DB.prepare("SELECT COALESCE(MAX(seq),0) AS cursor FROM gomogie_feed_changes").first();
      syncCursor = Number(cursorRow?.cursor || 0);
    }
    const select = "SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,pr.display_name,pr.avatar_url,pr.cover_url," +
      "(SELECT reaction_type FROM reactions mine WHERE mine.post_id=p.id AND mine.user_id=?) AS my_reaction," +
      "(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count," +
      "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.status='published') AS comment_count " +
      "FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id ";
    const audienceSqlBase = followingFeedRequest
      ? "p.status='published' AND u.status='active' AND (p.user_id=? OR (p.visibility IN ('public','friends') AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=p.user_id) OR (fr.recipient_id=? AND fr.requester_id=p.user_id)))) OR (p.visibility IN ('public','followers') AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=p.user_id AND f.status='accepted')))"
      : auth
        ? "p.status='published' AND u.status='active' AND (p.visibility='public' OR p.user_id=? OR (p.visibility='followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=p.user_id AND f.status='accepted')) OR (p.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=p.user_id) OR (fr.recipient_id=? AND fr.requester_id=p.user_id)))))"
        : "p.status='published' AND p.visibility='public' AND u.status='active'";
    const audienceSql = audienceSqlBase + " AND NOT EXISTS (SELECT 1 FROM community_posts cp WHERE cp.post_id=p.id)";
    const audienceBinds = followingFeedRequest ? [auth.sub,auth.sub,auth.sub,auth.sub] : auth ? [auth.sub,auth.sub,auth.sub,auth.sub] : [];
    let feedRows = [];
    if (incremental) {
      if (changedIds.length) {
        const marks = changedIds.map(()=>"?").join(",");
        const rows = await env.DB.prepare(select+"WHERE "+audienceSql+" AND p.id IN ("+marks+") ORDER BY p.created_at DESC").bind(viewerId,...audienceBinds,...changedIds).all();
        feedRows = rows.results || [];
      }
    } else {
      const rows = await env.DB.prepare(select+"WHERE "+audienceSql+" ORDER BY p.created_at DESC LIMIT ? OFFSET ?").bind(viewerId,...audienceBinds,limit,offset).all();
      feedRows = rows.results || [];
    }
    const postIds = feedRows.map(row => row.id);
    const placeholders = values => values.map(() => "?").join(",");
    const [attachmentRows, musicRows] = postIds.length
      ? await Promise.all([
          env.DB.prepare("SELECT post_id,media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id IN (" + placeholders(postIds) + ") ORDER BY post_id,position ASC").bind(...postIds).all(),
          env.DB.prepare("SELECT post_id,track_id,title,artist,art_url,stream_url,license,source,source_url,music_type,playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count FROM gomogie_post_music WHERE post_id IN (" + placeholders(postIds) + ")").bind(...postIds).all()
        ])
      : [{ results: [] }, { results: [] }];
    const attachmentsByPost = new Map();
    for (const item of attachmentRows.results || []) {
      if (!attachmentsByPost.has(item.post_id)) attachmentsByPost.set(item.post_id, []);
      attachmentsByPost.get(item.post_id).push(item);
    }
    const musicByPost = new Map((musicRows.results || []).map(item => [item.post_id, item]));
    const items = feedRows.map(row => {
      const mediaItems = (attachmentsByPost.get(row.id) || []).map(item => ({
        type: item.media_type,
        id: item.media_type === "image" ? item.media_id : item.video_id,
        url: item.media_type === "image" ? mediaUrl(item.media_id) : videoUrl(item.video_id),
        position: item.position
      }));
      return {
        id: row.id,
        content: row.content,
        visibility: row.visibility,
        createdAt: row.created_at,
        commentsEnabled: Boolean(row.comments_enabled),
        author: { id: row.user_id, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url, coverUrl: row.cover_url },
        mediaType: mediaItems[0]?.type || "text",
        mediaUrl: mediaItems[0]?.url || "",
        mediaItems,
        music: postMusicPayload(musicByPost.get(row.id) || null),
        reactionCount: Number(row.reaction_count||0),
        myReaction: row.my_reaction || null,
        commentCount: Number(row.comment_count||0)
      };
    });
    const visibleIds = new Set(items.map(item=>item.id));
    const knownRaw = incremental ? String(url.searchParams.get("known")||"") : "";
    const knownIds = new Set(knownRaw.split(",").filter(Boolean).slice(0,30).filter(id=>/^[0-9a-f-]{36}$/i.test(id)));
    const removedIds = incremental ? changedIds.filter(id=>knownIds.has(id)&&!visibleIds.has(id)) : [];
    return json({ scope:followingFeedRequest?"following":"public",items,incremental,syncCursor,removedIds });
  }

  const postReadMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)$/i);
  if (postReadMatch && method === "GET") {
    const post = await env.DB.prepare(
      "SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,u.status AS user_status,pr.display_name,pr.avatar_url,pr.cover_url,"+
      "(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count,"+
      "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.status='published') AS comment_count,"+
      "(SELECT reaction_type FROM reactions mine WHERE mine.post_id=p.id AND mine.user_id=?) AS my_reaction "+
      "FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id " +
      "WHERE p.id=? AND p.status='published'"
    ).bind(viewerId,postReadMatch[1]).first();
    if (!post || post.user_status !== "active") return json({error:"post_not_found",message:"Post ini tidak lagi tersedia."},404);
    const communityAccess=await communityPostAccess(post.id,viewerId);
    if(communityAccess===false)return json({error:"post_not_found",message:"Post ini tidak lagi tersedia."},404);
    let canView = communityAccess===true || post.user_id === viewerId || post.visibility === "public";
    if (!canView && post.visibility === "followers") {
      const relation = await env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(viewerId,post.user_id).first();
      canView = !!relation;
    }
    if (!canView && post.visibility === "friends") {
      const relation = await env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(viewerId,post.user_id,post.user_id,viewerId).first();
      canView = !!relation;
    }
    if (!canView) return json({error:"post_not_found",message:"Post ini tidak lagi tersedia."},404);
    const attachments = await env.DB.prepare(
      "SELECT media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id=? ORDER BY position ASC"
    ).bind(post.id).all();
    const mediaItems = (attachments.results || []).map(item => ({
      type:item.media_type,
      id:item.media_type === "image" ? item.media_id : item.video_id,
      url:item.media_type === "image" ? mediaUrl(item.media_id) : videoUrl(item.video_id),
      position:item.position
    }));
    const musicRow=await env.DB.prepare("SELECT track_id,title,artist,art_url,stream_url,license,source,source_url,music_type,playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count FROM gomogie_post_music WHERE post_id=?").bind(post.id).first();
    return json({post:{
      id:post.id,userId:post.user_id,content:post.content,visibility:post.visibility,status:"published",
      mediaType:mediaItems[0]?.type || "text",mediaUrl:mediaItems[0]?.url || "",mediaItems,music:postMusicPayload(musicRow),
      commentsEnabled:Boolean(post.comments_enabled),createdAt:post.created_at,
      reactionCount:Number(post.reaction_count||0),commentCount:Number(post.comment_count||0),myReaction:post.my_reaction||null,
      author:{id:post.user_id,username:post.username,displayName:post.display_name || post.username,avatarUrl:post.avatar_url || "",coverUrl:post.cover_url || ""}
    }});
  }

  const savedPostMatch = path.match(/^\/v1\/saved\/([0-9a-f-]+)$/i);
  if(path==="/v1/saved"&&method==="GET"){
    const rows=await env.DB.prepare(
      "SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,pr.display_name,pr.avatar_url,pr.cover_url,"+
      "(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count,"+
      "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.status='published') AS comment_count,"+
      "(SELECT reaction_type FROM reactions mine WHERE mine.post_id=p.id AND mine.user_id=?) AS my_reaction,ma.id AS media_id,va.id AS video_id "+
      "FROM gomogie_saved_posts sp JOIN posts p ON p.id=sp.post_id JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id "+
      "LEFT JOIN gomogie_post_media pm ON pm.post_id=p.id LEFT JOIN gomogie_media_assets ma ON ma.id=pm.media_id AND ma.status='ready' "+
      "LEFT JOIN gomogie_post_videos pv ON pv.post_id=p.id LEFT JOIN gomogie_video_assets va ON va.id=pv.video_id AND va.status='ready' "+
      "WHERE sp.user_id=? AND p.status='published' AND u.status='active' ORDER BY sp.saved_at DESC LIMIT 200"
    ).bind(auth.sub,auth.sub).all();
    const items=await Promise.all((rows.results||[]).map(async row=>{
      const attachments=await env.DB.prepare("SELECT media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id=? ORDER BY position ASC").bind(row.id).all();
      const mediaItems=(attachments.results||[]).map(item=>({type:item.media_type,id:item.media_type==="image"?item.media_id:item.video_id,url:item.media_type==="image"?mediaUrl(item.media_id):videoUrl(item.video_id),position:item.position}));
      return {id:row.id,content:row.content,visibility:row.visibility,createdAt:row.created_at,commentsEnabled:Boolean(row.comments_enabled),author:{id:row.user_id,username:row.username,displayName:row.display_name,avatarUrl:row.avatar_url,coverUrl:row.cover_url},mediaType:mediaItems[0]?.type||"text",mediaUrl:mediaItems[0]?.url||"",mediaItems,reactionCount:Number(row.reaction_count||0),myReaction:row.my_reaction||null,commentCount:Number(row.comment_count||0)};
    }));
    return json({items});
  }
  if(savedPostMatch&&method==="POST"){
    const post=await env.DB.prepare("SELECT id FROM posts WHERE id=? AND status='published'").bind(savedPostMatch[1]).first();
    if(!post)return json({error:"post_not_found"},404);
    await env.DB.prepare("INSERT INTO gomogie_saved_posts (user_id,post_id,saved_at) VALUES (?,?,?) ON CONFLICT(user_id,post_id) DO NOTHING").bind(auth.sub,post.id,new Date().toISOString()).run();
    return json({saved:true,postId:post.id});
  }
  if(savedPostMatch&&method==="DELETE"){
    await env.DB.prepare("DELETE FROM gomogie_saved_posts WHERE user_id=? AND post_id=?").bind(auth.sub,savedPostMatch[1]).run();
    return json({saved:false,postId:savedPostMatch[1]});
  }

  if (path === "/v1/posts" && method === "POST") {
    const input = await readJson(request);
    let requestedMedia=Array.isArray(input?.mediaItems)?input.mediaItems:(input?.mediaId?[{type:"image",id:input.mediaId}]:input?.videoId?[{type:"video",id:input.videoId}]:[]);
    if (!input || typeof input.content !== "string" || input.content.length > 20000 ||
        (!input.content.trim() && !requestedMedia.length && !input.music)) return json({error:"validation_error",message:"Tulis kandungan atau lampirkan media."},400);
    if(requestedMedia.length>10||requestedMedia.some(item=>!item||!["image","video"].includes(item.type)||!text(item.id,64))||new Set(requestedMedia.map(item=>item.id)).size!==requestedMedia.length)return json({error:"invalid_post_media",message:"Pilih maksimum 10 media yang sah dan elakkan fail berulang."},400);
    const playlistShareToken=input?.music?.type==="playlist"?String(input.music.shareToken||""):"";
    const postPlaylist=playlistShareToken?await resolvePublicMusicPlaylist(env,playlistShareToken):null;
    const postMusic=input.music&&input.music.type!=="playlist"?validPostMusic(input.music):null;
    if(input.music&&!postMusic&&!postPlaylist)return json({error:"invalid_post_music",message:"Pilih trek berlesen atau playlist Public yang masih tersedia."},400);
    const visibility=["public","followers","friends","private"].includes(input.visibility)?input.visibility:"public";
    const mentionNames=[...new Set([...input.content.matchAll(/(?:^|[\s(])@([A-Za-z0-9_]{3,24})\b/g)].map(m=>m[1].toLowerCase()))];
    let mentionRecipients=[];
    if(mentionNames.length){
      const marks=mentionNames.map(()=>"?").join(",");
      const found=await env.DB.prepare("SELECT id,username FROM users WHERE lower(username) IN ("+marks+") AND status='active'").bind(...mentionNames).all();
      const byName=new Map((found.results||[]).map(x=>[x.username.toLowerCase(),x]));
      const missing=mentionNames.filter(name=>!byName.has(name));
      if(missing.length)return json({error:"mention_user_not_found",message:"One or more mentioned users could not be found."},400);
      const ids=[...byName.values()].map(x=>x.id);
      const friendMarks=ids.map(()=>"?").join(",");
      const related=await env.DB.prepare(
        "SELECT CASE WHEN requester_id=? THEN recipient_id ELSE requester_id END AS related_id FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id IN ("+friendMarks+")) OR (recipient_id=? AND requester_id IN ("+friendMarks+"))) " +
        "UNION SELECT follower_id AS related_id FROM follows WHERE following_id=? AND follower_id IN ("+friendMarks+") AND status='accepted'"
      ).bind(auth.sub,auth.sub,...ids,auth.sub,...ids,auth.sub,...ids).all();
      const relatedIds=new Set((related.results||[]).map(x=>x.related_id));
      const blocked=[...byName.values()].filter(x=>x.id!==auth.sub&&!relatedIds.has(x.id));
      if(blocked.length)return json({error:"mention_requires_relationship",message:"You can mention friends and your followers only."},403);
      mentionRecipients=[...byName.values()].filter(x=>x.id!==auth.sub);
    }
    const id=uuid(),now=new Date().toISOString();
    const shareFromPostId=typeof input.shareFromPostId==="string"?input.shareFromPostId.trim().slice(0,64):"";
    if(shareFromPostId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shareFromPostId))return json({error:"invalid_share_source",message:"The original post reference is invalid. Please reopen the Reel and try again."},400);
    let shareSource=null;
    if(shareFromPostId){
      shareSource=await env.DB.prepare("SELECT p.id,p.user_id,p.visibility,p.status,u.status AS user_status FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=?").bind(shareFromPostId).first();
      if(!shareSource||shareSource.status!=="published"||shareSource.user_status!=="active")return json({error:"share_source_unavailable",message:"The original post is no longer available to share."},404);
      let canShareSource=shareSource.user_id===auth.sub||shareSource.visibility==="public";
      if(!canShareSource&&shareSource.visibility==="followers"){
        const relation=await env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(auth.sub,shareSource.user_id).first();
        canShareSource=!!relation;
      }
      if(!canShareSource&&shareSource.visibility==="friends"){
        const relation=await env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(auth.sub,shareSource.user_id,shareSource.user_id,auth.sub).first();
        canShareSource=!!relation;
      }
      if(!canShareSource)return json({error:"share_source_forbidden",message:"You do not have permission to share this original post."},403);
      // The server owns the source-of-truth attachment list. A share must not silently become text-only because the client cache omitted media.
      if(!requestedMedia.length){
        const sourceAttachments=await env.DB.prepare("SELECT media_type,media_id,video_id FROM gomogie_post_attachments WHERE post_id=? ORDER BY position ASC").bind(shareSource.id).all();
        requestedMedia=(sourceAttachments.results||[]).map(item=>({type:item.media_type,id:item.media_type==="image"?item.media_id:item.video_id}));
      }
    }
    const verifiedMedia=[];
    for(const [position,item] of requestedMedia.entries()){
      let asset=null;
      if(shareSource){
        const attached=await env.DB.prepare("SELECT id FROM gomogie_post_attachments WHERE post_id=? AND media_type=? AND (media_id=? OR video_id=?)").bind(shareSource.id,item.type,item.id,item.id).first();
        if(!attached)return json({error:"invalid_shared_media",message:"Shared media must belong to the selected original post."},400);
        asset=item.type==="image"
          ? await env.DB.prepare("SELECT id FROM gomogie_media_assets WHERE id=? AND purpose='post' AND status='ready'").bind(item.id).first()
          : await env.DB.prepare("SELECT id FROM gomogie_video_assets WHERE id=? AND status='ready'").bind(item.id).first();
      }else{
        asset=item.type==="image"
          ? await env.DB.prepare("SELECT id FROM gomogie_media_assets WHERE id=? AND owner_id=? AND purpose='post' AND status='ready'").bind(item.id,auth.sub).first()
          : await env.DB.prepare("SELECT id FROM gomogie_video_assets WHERE id=? AND owner_id=? AND status='ready'").bind(item.id,auth.sub).first();
      }
      if(!asset)return json({error:item.type+"_not_found",message:"Salah satu media tidak ditemui, belum siap atau tidak tersedia untuk dikongsi."},404);
      verifiedMedia.push({type:item.type,id:asset.id,position});
    }
    const statements=[env.DB.prepare("INSERT INTO posts (id,user_id,content,visibility,status,comments_enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").bind(id,auth.sub,input.content.trim(),visibility,"published",input.commentsEnabled===false?0:1,now,now)];
    if(postPlaylist)statements.push(env.DB.prepare("INSERT INTO gomogie_post_music (post_id,track_id,title,artist,art_url,stream_url,license,source,source_url,created_at,music_type,playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,"playlist:"+postPlaylist.shareToken,postPlaylist.title,postPlaylist.artist,postPlaylist.art,"","GomoGie Playlist","GomoGie","https://hellogomogie.com/?playlist="+encodeURIComponent(postPlaylist.shareToken),now,"playlist",postPlaylist.shareToken,postPlaylist.title,postPlaylist.artist,postPlaylist.art,postPlaylist.trackCount));
    else if(postMusic)statements.push(env.DB.prepare("INSERT INTO gomogie_post_music (post_id,track_id,title,artist,art_url,stream_url,license,source,source_url,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(id,postMusic.id,postMusic.title,postMusic.artist,postMusic.art,postMusic.stream,postMusic.license,postMusic.source,postMusic.sourceUrl,now));
    for(const item of verifiedMedia)statements.push(env.DB.prepare("INSERT INTO gomogie_post_attachments (id,post_id,media_type,media_id,video_id,position,created_at) VALUES (?,?,?,?,?,?,?)").bind(uuid(),id,item.type,item.type==="image"?item.id:null,item.type==="video"?item.id:null,item.position,now));
    await env.DB.batch(statements);
    const postAudienceIds=new Set();
    if(visibility!=="private"){
      const audience=visibility==="public"
        ? await env.DB.prepare("SELECT follower_id AS user_id FROM follows WHERE following_id=? AND status='accepted' AND follower_id<>? UNION SELECT CASE WHEN requester_id=? THEN recipient_id ELSE requester_id END AS user_id FROM friend_requests WHERE status='accepted' AND (requester_id=? OR recipient_id=?) LIMIT 300").bind(auth.sub,auth.sub,auth.sub,auth.sub,auth.sub).all()
        : visibility==="friends"
          ? await env.DB.prepare("SELECT CASE WHEN requester_id=? THEN recipient_id ELSE requester_id END AS user_id FROM friend_requests WHERE status='accepted' AND (requester_id=? OR recipient_id=?) LIMIT 300").bind(auth.sub,auth.sub,auth.sub).all()
          : await env.DB.prepare("SELECT follower_id AS user_id FROM follows WHERE following_id=? AND status='accepted' AND follower_id<>? LIMIT 300").bind(auth.sub,auth.sub).all();
      const mentionedForPost=new Set(mentionRecipients.map(person=>person.id));
      for(const recipient of audience.results||[]){
        postAudienceIds.add(recipient.user_id);
        if(mentionedForPost.has(recipient.user_id))continue;
        await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipient.user_id,auth.sub,"new_post",id,now).run();
        await notifyPushDevices(env,recipient.user_id,{id,actorId:auth.sub,type:"new_post",preview:input.content.trim().slice(0,120)});
      }
    }
    for(const recipient of mentionRecipients){
      if(!postAudienceIds.has(recipient.id))continue;
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipient.id,auth.sub,"mention",id,now).run();
      await notifyPushDevices(env,recipient.id,{id,actorId:auth.sub,type:"mention",preview:input.content.trim().slice(0,120)});
    }
    const mediaItems=verifiedMedia.map(item=>({type:item.type,id:item.id,url:item.type==="image"?mediaUrl(item.id):videoUrl(item.id),position:item.position}));
    return json({post:{id,userId:auth.sub,content:input.content.trim(),visibility,status:"published",mediaType:mediaItems[0]?.type||"text",mediaUrl:mediaItems[0]?.url||"",mediaItems,music:postPlaylist||postMusic,createdAt:now}},201);
  }

  const postDeleteMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)$/i);
  if (postDeleteMatch && method === "DELETE") {
    const owned = await env.DB.prepare("SELECT id FROM posts WHERE id=? AND user_id=? AND status='published'").bind(postDeleteMatch[1], auth.sub).first();
    if (!owned) return json({ error: "post_not_found", message: "Post tidak ditemui atau bukan milik akaun anda." }, 404);
    await env.DB.prepare("UPDATE posts SET status='deleted',updated_at=? WHERE id=? AND user_id=?").bind(new Date().toISOString(), postDeleteMatch[1], auth.sub).run();
    return json({ deleted: true, postId: postDeleteMatch[1] });
  }

  const postEditMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)$/i);
  if (postEditMatch && method === "PATCH") {
    const input = await readJson(request);
    if (!input || (input.content !== undefined && (typeof input.content !== "string" || input.content.length > 20000)) ||
        (input.visibility !== undefined && !["public","followers","friends","private"].includes(input.visibility)) ||
        (input.content === undefined && input.visibility === undefined)) {
      return json({ error: "validation_error", message: "Kandungan atau privacy post tidak sah." }, 400);
    }
    const owned = await env.DB.prepare("SELECT id,content,visibility FROM posts WHERE id=? AND user_id=? AND status='published'").bind(postEditMatch[1], auth.sub).first();
    if (!owned) return json({ error: "post_not_found", message: "Post tidak ditemui atau bukan milik akaun anda." }, 404);
    const content = input.content === undefined ? owned.content : input.content.trim();
    const visibility = input.visibility === undefined ? owned.visibility : input.visibility;
    if (!content) {
      const [attachment,music] = await Promise.all([
        env.DB.prepare("SELECT 1 AS found FROM gomogie_post_attachments WHERE post_id=? LIMIT 1").bind(postEditMatch[1]).first(),
        env.DB.prepare("SELECT 1 AS found FROM gomogie_post_music WHERE post_id=? LIMIT 1").bind(postEditMatch[1]).first()
      ]);
      if (!attachment && !music) return json({ error: "validation_error", message: "Post cannot be empty." }, 400);
    }
    await env.DB.prepare("UPDATE posts SET content=?,visibility=?,updated_at=? WHERE id=? AND user_id=?")
      .bind(content, visibility, new Date().toISOString(), postEditMatch[1], auth.sub).run();
    return json({ updated: true, postId: postEditMatch[1], content, visibility });
  }

  const communityPollVoteMatch=path.match(/^\/v1\/posts\/([0-9a-f-]+)\/poll-vote$/i);
  if(communityPollVoteMatch&&method==="POST"){
    const postId=communityPollVoteMatch[1],access=await communityPostAccess(postId,auth.sub);
    if(access!==true)return json({error:"post_not_found"},404);
    const input=await readJson(request),optionId=String(input?.optionId||"");
    const poll=await env.DB.prepare("SELECT post_id,ends_at FROM community_post_polls WHERE post_id=?").bind(postId).first();
    if(!poll)return json({error:"poll_not_found"},404);
    if(Date.parse(poll.ends_at)<=Date.now())return json({error:"poll_closed"},409);
    const option=await env.DB.prepare("SELECT id FROM community_poll_options WHERE id=? AND post_id=?").bind(optionId,postId).first();
    if(!option)return json({error:"invalid_poll_option"},400);
    await env.DB.prepare("INSERT INTO community_poll_votes (post_id,option_id,user_id,created_at) VALUES (?,?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET option_id=excluded.option_id,created_at=excluded.created_at").bind(postId,optionId,auth.sub,new Date().toISOString()).run();
    return json({voted:true,optionId});
  }
  const reactionMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)\/reactions$/i);
  if (reactionMatch && method === "POST") {
    const input = await readJson(request) || {};
    const type = input.type || "like";
    if (!["like", "love", "haha", "wow", "sad", "angry"].includes(type)) return json({ error: "invalid_reaction" }, 400);
    const post = await env.DB.prepare("SELECT id,user_id FROM posts WHERE id=? AND status='published'").bind(reactionMatch[1]).first();
    if (!post) return json({ error: "post_not_found" }, 404);
    if(await communityPostAccess(post.id,auth.sub)===false)return json({error:"post_not_found"},404);
    const previous = await env.DB.prepare("SELECT reaction_type FROM reactions WHERE user_id=? AND post_id=?").bind(auth.sub, reactionMatch[1]).first();
    await env.DB.prepare("INSERT INTO reactions (user_id,post_id,reaction_type) VALUES (?,?,?) ON CONFLICT(user_id,post_id) DO UPDATE SET reaction_type=excluded.reaction_type")
      .bind(auth.sub, reactionMatch[1], type).run();
    if (!previous && post.user_id !== auth.sub) {
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)")
        .bind(uuid(), post.user_id, auth.sub, "reaction", reactionMatch[1], new Date().toISOString()).run();
      await notifyPushDevices(env,post.user_id,{id:reactionMatch[1],actorId:auth.sub,type:"reaction"});
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM reactions WHERE post_id=?").bind(reactionMatch[1]).first();
    return json({ reaction: { postId: reactionMatch[1], type }, myReaction:type, reactionCount:Number(count?.count||0) });
  }
  if (reactionMatch && method === "DELETE") {
    if(await communityPostAccess(reactionMatch[1],auth.sub)===false)return json({error:"post_not_found"},404);
    await env.DB.prepare("DELETE FROM reactions WHERE user_id=? AND post_id=?").bind(auth.sub, reactionMatch[1]).run();
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM reactions WHERE post_id=?").bind(reactionMatch[1]).first();
    return json({ reaction:null, myReaction:null, reactionCount:Number(count?.count||0) });
  }

  const commentReactionMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)\/comments\/([0-9a-f-]+)\/reactions$/i);
  if (commentReactionMatch && (method === "POST" || method === "DELETE")) {
    const postId=commentReactionMatch[1], commentId=commentReactionMatch[2];
    const comment=await env.DB.prepare(
      "SELECT c.id,c.status AS comment_status,p.user_id AS post_user_id,p.visibility,p.status AS post_status FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=? AND c.post_id=?"
    ).bind(commentId,postId).first();
    if(!comment||comment.comment_status!=="published"||comment.post_status!=="published")return json({error:"comment_not_found"},404);
    const communityAccess=await communityPostAccess(postId,auth.sub);
    if(communityAccess===false)return json({error:"comment_not_found"},404);
    let canView=communityAccess===true||comment.post_user_id===auth.sub||comment.visibility==="public";
    if(!canView&&comment.visibility==="followers"){
      const relation=await env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(auth.sub,comment.post_user_id).first();
      canView=!!relation;
    }
    if(!canView&&comment.visibility==="friends"){
      const relation=await env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(auth.sub,comment.post_user_id,comment.post_user_id,auth.sub).first();
      canView=!!relation;
    }
    if(!canView)return json({error:"comment_not_found"},404);
    if(method==="POST"){
      const input=await readJson(request)||{},type=input.type||"like";
      if(!["like","love","haha","wow","sad","angry"].includes(type))return json({error:"invalid_reaction"},400);
      await env.DB.prepare("INSERT INTO comment_reactions (comment_id,user_id,reaction_type,created_at) VALUES (?,?,?,?) ON CONFLICT(comment_id,user_id) DO UPDATE SET reaction_type=excluded.reaction_type,created_at=excluded.created_at")
        .bind(commentId,auth.sub,type,new Date().toISOString()).run();
      const count=await env.DB.prepare("SELECT COUNT(*) AS count FROM comment_reactions WHERE comment_id=?").bind(commentId).first();
      return json({reaction:{commentId,type},myReaction:type,reactionCount:Number(count?.count||0)});
    }
    await env.DB.prepare("DELETE FROM comment_reactions WHERE comment_id=? AND user_id=?").bind(commentId,auth.sub).run();
    const count=await env.DB.prepare("SELECT COUNT(*) AS count FROM comment_reactions WHERE comment_id=?").bind(commentId).first();
    return json({reaction:null,myReaction:null,reactionCount:Number(count?.count||0)});
  }

  const commentMatch = path.match(/^\/v1\/posts\/([0-9a-f-]+)\/comments$/i);
  if (commentMatch && method === "GET") {
    const post = await env.DB.prepare("SELECT id,visibility,status FROM posts WHERE id=?").bind(commentMatch[1]).first();
    if (!post || post.status !== "published") return json({ error: "post_not_found" }, 404);
    const communityAccess=await communityPostAccess(post.id,auth?.sub||"");
    if(communityAccess===false||(!communityAccess&&post.visibility!=="public"))return json({error:"post_not_found"},404);
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const rows = await env.DB.prepare(
      "SELECT c.id,c.post_id,c.user_id,c.parent_id,CASE WHEN c.status='deleted' THEN '' ELSE c.content END AS content,c.status,c.created_at,u.username,p.display_name,p.avatar_url,"+
      "(SELECT COUNT(*) FROM comment_reactions cr WHERE cr.comment_id=c.id) AS reaction_count,"+
      "(SELECT reaction_type FROM comment_reactions mine WHERE mine.comment_id=c.id AND mine.user_id=?) AS my_reaction "+
      "FROM comments c JOIN users u ON u.id=c.user_id LEFT JOIN profiles p ON p.user_id=c.user_id WHERE c.post_id=? AND c.status IN ('published','deleted') ORDER BY c.created_at ASC LIMIT ?"
    ).bind(viewerId,commentMatch[1], limit).all();
    return json({ items: (rows.results || []).map(row => ({ id: row.id, postId: row.post_id, userId: row.user_id, parentId: row.parent_id, content: row.content, createdAt: row.created_at, deleted: row.status === "deleted", reactionCount:Number(row.reaction_count||0), myReaction:row.my_reaction||null, author: { username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url } })) });
  }
  if (commentMatch && method === "POST") {
    const input = await readJson(request);
    if (!input || !text(input.content, 2000)) return json({ error: "validation_error" }, 400);
    const post = await env.DB.prepare("SELECT id,comments_enabled FROM posts WHERE id=? AND status='published'").bind(commentMatch[1]).first();
    if (!post) return json({ error: "post_not_found" }, 404);
    if(await communityPostAccess(post.id,auth.sub)===false)return json({error:"post_not_found"},404);
    if (!post.comments_enabled) return json({ error: "comments_disabled" }, 403);
    const mentionNames=[...new Set([...input.content.matchAll(/(?:^|[\s(])@([A-Za-z0-9_]{3,24})\b/g)].map(m=>m[1].toLowerCase()))];
    let mentionRecipients=[];
    if(mentionNames.length){
      const marks=mentionNames.map(()=>"?").join(",");
      const found=await env.DB.prepare("SELECT id,username FROM users WHERE lower(username) IN ("+marks+") AND status='active'").bind(...mentionNames).all();
      const byName=new Map((found.results||[]).map(x=>[x.username.toLowerCase(),x]));
      if(mentionNames.some(name=>!byName.has(name)))return json({error:"mention_user_not_found",message:"One or more mentioned users could not be found."},400);
      const ids=[...byName.values()].map(x=>x.id);
      const friendMarks=ids.map(()=>"?").join(",");
      const related=await env.DB.prepare(
        "SELECT CASE WHEN requester_id=? THEN recipient_id ELSE requester_id END AS related_id FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id IN ("+friendMarks+")) OR (recipient_id=? AND requester_id IN ("+friendMarks+"))) " +
        "UNION SELECT follower_id AS related_id FROM follows WHERE following_id=? AND follower_id IN ("+friendMarks+") AND status='accepted'"
      ).bind(auth.sub,auth.sub,...ids,auth.sub,...ids,auth.sub,...ids).all();
      const relatedIds=new Set((related.results||[]).map(x=>x.related_id));
      const blocked=[...byName.values()].filter(x=>x.id!==auth.sub&&!relatedIds.has(x.id));
      if(blocked.length)return json({error:"mention_requires_relationship",message:"You can mention friends and your followers only."},403);
      mentionRecipients=[...byName.values()].filter(x=>x.id!==auth.sub);
    }
    let parent = null;
    if (input.parentId) {
      parent = await env.DB.prepare("SELECT id,user_id FROM comments WHERE id=? AND post_id=? AND status='published'")
        .bind(input.parentId, commentMatch[1]).first();
      if (!parent) return json({ error: "parent_comment_not_found", message: "Reply asal tidak ditemui dalam perbualan ini." }, 404);
    }
    const id = uuid(), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO comments (id,post_id,user_id,parent_id,content,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(id, commentMatch[1], auth.sub, parent?.id || null, input.content.trim(), "published", now, now).run();
    const owner = await env.DB.prepare("SELECT user_id FROM posts WHERE id=?").bind(commentMatch[1]).first();
    const mentionedIds=new Set(mentionRecipients.map(x=>x.id));
    const recipients = new Set([owner?.user_id, parent?.user_id].filter(userId => userId && userId !== auth.sub && !mentionedIds.has(userId)));
    for (const recipientId of recipients) {
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)")
        .bind(uuid(), recipientId, auth.sub, "comment", id, now).run();
      await notifyPushDevices(env,recipientId,{id,postId:commentMatch[1],commentId:id,actorId:auth.sub,type:"comment",isReply:parent?.user_id===recipientId,preview:input.content.trim().slice(0,120)});
    }
    for(const recipient of mentionRecipients){
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipient.id,auth.sub,"mention",id,now).run();
      await notifyPushDevices(env,recipient.id,{id,postId:commentMatch[1],commentId:id,actorId:auth.sub,type:"mention",preview:input.content.trim().slice(0,120)});
    }
    return json({ comment: { id, postId: commentMatch[1], userId: auth.sub, parentId: parent?.id || null, content: input.content.trim(), createdAt: now } }, 201);
  }

  if (commentMatch && method === "PATCH") {
    const input = await readJson(request);
    if (!input || !text(input.content, 2000)) return json({ error: "validation_error", message: "Reply mesti mengandungi teks (maksimum 2,000 aksara)." }, 400);
    const commentId = typeof input.commentId === "string" ? input.commentId : "";
    if (!commentId) return json({ error: "validation_error", message: "Reply ID diperlukan." }, 400);
    const comment = await env.DB.prepare("SELECT id FROM comments WHERE id=? AND post_id=? AND user_id=? AND status='published'").bind(commentId, commentMatch[1], auth.sub).first();
    if (!comment) return json({ error: "comment_not_found", message: "Reply tidak ditemui atau bukan milik akaun anda." }, 404);
    const content = input.content.trim(), now = new Date().toISOString();
    await env.DB.prepare("UPDATE comments SET content=?,updated_at=? WHERE id=? AND post_id=? AND user_id=? AND status='published'").bind(content, now, commentId, commentMatch[1], auth.sub).run();
    return json({ updated: true, comment: { id: commentId, postId: commentMatch[1], userId: auth.sub, content, updatedAt: now } });
  }
  if (commentMatch && method === "DELETE") {
    const input = await readJson(request);
    const commentId = typeof input?.commentId === "string" ? input.commentId : "";
    if (!commentId) return json({ error: "validation_error", message: "Reply ID diperlukan." }, 400);
    const result = await env.DB.prepare("UPDATE comments SET status='deleted',content='',updated_at=? WHERE id=? AND post_id=? AND user_id=? AND status='published'").bind(new Date().toISOString(), commentId, commentMatch[1], auth.sub).run();
    if (!Number(result?.meta?.changes || 0)) return json({ error: "comment_not_found", message: "Reply tidak ditemui atau bukan milik akaun anda." }, 404);
    return json({ deleted: true, commentId });
  }

  // Discover active members without exposing private account fields. Existing follows,
  // friendships and pending relationship requests are excluded from suggestions.
  if (path === "/v1/users/discover" && method === "GET") {
    const rawLimit=Number(url.searchParams.get("limit")||24);
    const rawOffset=Number(url.searchParams.get("offset")||0);
    const limit=Number.isFinite(rawLimit)?Math.max(1,Math.min(48,Math.floor(rawLimit))):24;
    const offset=Number.isFinite(rawOffset)?Math.max(0,Math.min(10000,Math.floor(rawOffset))):0;
    const q=(url.searchParams.get("q")||"").trim().slice(0,60);
    const pattern="%"+q+"%";
    const rows=await env.DB.prepare(
      "SELECT u.id,u.username,u.created_at,p.display_name,p.avatar_url,p.bio,p.location "+
      "FROM users u LEFT JOIN profiles p ON p.user_id=u.id "+
      "WHERE u.status='active' AND u.id<>? AND (?='' OR u.username LIKE ? OR p.display_name LIKE ?) "+
      "AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=u.id) "+
      "AND NOT EXISTS (SELECT 1 FROM friend_requests fr WHERE ((fr.requester_id=? AND fr.recipient_id=u.id) OR (fr.recipient_id=? AND fr.requester_id=u.id)) AND fr.status IN ('accepted','pending')) "+
      "ORDER BY u.created_at DESC,u.username COLLATE NOCASE ASC LIMIT ? OFFSET ?"
    ).bind(auth.sub,q,pattern,pattern,auth.sub,auth.sub,auth.sub,limit+1,offset).all();
    const found=rows.results||[],hasMore=found.length>limit;
    return json({items:found.slice(0,limit).map(row=>({
      id:row.id,username:row.username,displayName:row.display_name||row.username,
      avatarUrl:row.avatar_url||"",bio:row.bio||"",location:row.location||"",createdAt:row.created_at
    })),hasMore,nextOffset:offset+Math.min(found.length,limit)});
  }

  // Friends are explicit two-way relationships; follows remain independent one-way relationships.
  if (path === "/v1/search" && method === "GET") {
    const q=(url.searchParams.get("q")||"").trim().slice(0,100);
    if(q.length<2)return json({query:q,people:[],posts:[],pulse:[],watch:[]});
    const pattern="%"+q.replace(/[!%_]/g,"!$&")+"%";
    const [peopleRows,postRows,newsRows]=await Promise.all([
      env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.status='active' AND (u.username LIKE ? ESCAPE '!' OR p.display_name LIKE ? ESCAPE '!') ORDER BY CASE WHEN u.username=? COLLATE NOCASE THEN 0 ELSE 1 END,u.username LIMIT 12").bind(pattern,pattern,q.replace(/^@/,"")).all(),
      env.DB.prepare("SELECT po.id,po.user_id,po.content,po.visibility,po.created_at,u.username,p.display_name,p.avatar_url,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=po.id) AS reaction_count,(SELECT reaction_type FROM reactions mine WHERE mine.post_id=po.id AND mine.user_id=?) AS my_reaction FROM posts po JOIN users u ON u.id=po.user_id LEFT JOIN profiles p ON p.user_id=u.id WHERE po.status='published' AND po.content LIKE ? ESCAPE '!' AND (po.visibility='public' OR po.user_id=? OR (po.visibility='followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.following_id=po.user_id AND f.status='accepted')) OR (po.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=po.user_id) OR (fr.recipient_id=? AND fr.requester_id=po.user_id))))) ORDER BY po.created_at DESC LIMIT 20").bind(auth.sub,pattern,auth.sub,auth.sub,auth.sub,auth.sub).all(),
      env.DB.prepare("SELECT id,title,summary,canonical_url,image_url,category,published_at,content_type,embed_url FROM gomogie_news_items WHERE status='published' AND (title LIKE ? ESCAPE '!' OR summary LIKE ? ESCAPE '!') ORDER BY published_at DESC LIMIT 40").bind(pattern,pattern).all()
    ]);
    const news=(newsRows.results||[]);
    return json({
      query:q,
      people:(peopleRows.results||[]).map(x=>({id:x.id,username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||""})),
      posts:(postRows.results||[]).map(x=>({id:x.id,authorId:x.user_id,text:x.content,visibility:x.visibility,createdAt:x.created_at,reactionCount:Number(x.reaction_count||0),myReaction:x.my_reaction||null,author:{username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||""}})),
      pulse:news.filter(x=>(x.content_type||"article")==="article"&&!x.embed_url).slice(0,20).map(x=>({id:x.id,title:x.title,summary:x.summary,url:x.canonical_url,imageUrl:x.image_url,category:x.category,publishedAt:x.published_at})),
      watch:news.filter(x=>(x.content_type||"article")!=="article"||x.embed_url).slice(0,20).map(x=>({id:x.id,title:x.title,summary:x.summary,url:x.canonical_url,imageUrl:x.image_url,contentType:x.content_type,embedUrl:x.embed_url,publishedAt:x.published_at}))
    });
  }

  if (path === "/v1/users/search" && method === "GET") {
    const q=(url.searchParams.get("q")||"").trim().replace(/^@/,"").slice(0,24);
    if(q.length<2)return json({items:[]});
    const mentionsOnly=url.searchParams.get("scope")==="mentions";
    const communitySlug=mentionsOnly?(url.searchParams.get("community")||"").trim().toLowerCase().slice(0,80):"";
    let relationFilter="",rows;
    if(mentionsOnly&&communitySlug){
      const community=await env.DB.prepare("SELECT id FROM communities WHERE slug=?").bind(communitySlug).first();
      if(!community)return json({error:"community_not_found"},404);
      const viewerMembership=await env.DB.prepare("SELECT 1 AS allowed FROM community_members WHERE community_id=? AND user_id=? AND status='active'").bind(community.id,auth.sub).first();
      if(!viewerMembership)return json({error:"community_membership_required",message:"Join this community to mention its members."},403);
      relationFilter=" AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id=? AND cm.user_id=u.id AND cm.status='active')";
      const sql="SELECT u.id,u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.status='active' AND u.id<>? AND (u.username LIKE ? OR p.display_name LIKE ?)"+relationFilter+" ORDER BY CASE WHEN u.username=? COLLATE NOCASE THEN 0 ELSE 1 END,u.username LIMIT 20";
      rows=await env.DB.prepare(sql).bind(auth.sub,"%"+q+"%","%"+q+"%",community.id,q).all();
    }else{
      relationFilter=mentionsOnly
        ? " AND (EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=u.id) OR (fr.recipient_id=? AND fr.requester_id=u.id))) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=u.id AND f.following_id=? AND f.status='accepted'))"
        : "";
      const sql="SELECT u.id,u.username,p.display_name,p.avatar_url FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.status='active' AND u.id<>? AND (u.username LIKE ? OR p.display_name LIKE ?)"+relationFilter+" ORDER BY CASE WHEN u.username=? COLLATE NOCASE THEN 0 ELSE 1 END,u.username LIMIT 20";
      rows=mentionsOnly
        ? await env.DB.prepare(sql).bind(auth.sub,"%"+q+"%","%"+q+"%",auth.sub,auth.sub,auth.sub,q).all()
        : await env.DB.prepare(sql).bind(auth.sub,"%"+q+"%","%"+q+"%",q).all();
    }
    return json({items:(rows.results||[]).map(x=>({id:x.id,username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||""}))});
  }
  if (path === "/v1/friends" && method === "GET") {
    const rows=await env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url,fr.created_at AS since FROM friend_requests fr JOIN users u ON u.id=CASE WHEN fr.requester_id=? THEN fr.recipient_id ELSE fr.requester_id END LEFT JOIN profiles p ON p.user_id=u.id WHERE fr.status='accepted' AND (fr.requester_id=? OR fr.recipient_id=?) AND u.status='active' ORDER BY fr.updated_at DESC LIMIT 500").bind(auth.sub,auth.sub,auth.sub).all();
    return json({items:(rows.results||[]).map(x=>({id:x.id,username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||"",since:x.since}))});
  }
  if (path === "/v1/friend-requests" && method === "GET") {
    const rows=await env.DB.prepare("SELECT fr.id,fr.requester_id,fr.recipient_id,fr.created_at,u.username,p.display_name,p.avatar_url FROM friend_requests fr JOIN users u ON u.id=CASE WHEN fr.recipient_id=? THEN fr.requester_id ELSE fr.recipient_id END LEFT JOIN profiles p ON p.user_id=u.id WHERE fr.status='pending' AND (fr.recipient_id=? OR fr.requester_id=?) AND u.status='active' ORDER BY fr.created_at DESC LIMIT 100").bind(auth.sub,auth.sub,auth.sub).all();
    return json({items:(rows.results||[]).map(x=>({id:x.id,direction:x.recipient_id===auth.sub?"incoming":"outgoing",createdAt:x.created_at,person:{id:x.requester_id===auth.sub?x.recipient_id:x.requester_id,username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||""}}))});
  }
  const friendRequestMatch=path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/friend-request$/);
  if(friendRequestMatch&&method==="POST"){
    const target=await env.DB.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(friendRequestMatch[1]).first();
    if(!target)return json({error:"user_not_found",message:"Pengguna tidak ditemui."},404);
    if(target.id===auth.sub)return json({error:"cannot_friend_self"},400);
    const pair=await env.DB.prepare("SELECT id,status,requester_id,recipient_id FROM friend_requests WHERE (requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?) LIMIT 1").bind(auth.sub,target.id,target.id,auth.sub).first();
    if(pair?.status==="accepted")return json({friend:true,alreadyFriends:true});
    const now=new Date().toISOString();
    if(pair?.status==="pending"&&pair.recipient_id===auth.sub){
      await env.DB.prepare("UPDATE friend_requests SET status='accepted',updated_at=? WHERE id=?").bind(now,pair.id).run();
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),pair.requester_id,auth.sub,"friend_accepted",pair.id,now).run();}catch(error){console.error("Reciprocal friend acceptance notification failed",pair.id,error);}
      try{await notifyPushDevices(env,pair.requester_id,{id:pair.id,actorId:auth.sub,type:"friend_accepted"});}catch(error){console.error("Reciprocal friend acceptance push failed",pair.id,error);}
      return json({friend:true,accepted:true});
    }
    if(pair?.status==="pending")return json({requestSent:true,pending:true});
    const id=uuid();
    await env.DB.prepare("INSERT INTO friend_requests (id,requester_id,recipient_id,status,created_at,updated_at) VALUES (?,?,?,'pending',?,?) ON CONFLICT(requester_id,recipient_id) DO UPDATE SET status='pending',created_at=excluded.created_at,updated_at=excluded.updated_at").bind(id,auth.sub,target.id,now,now).run();
    await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),target.id,auth.sub,"friend_request",id,now).run();
    await notifyPushDevices(env,target.id,{id,actorId:auth.sub,type:"friend_request"});
    return json({requestSent:true,status:"pending"},201);
  }
  const friendRequestAction=path.match(/^\/v1\/friend-requests\/([0-9a-f-]+)\/(accept|decline)$/i);
  if(friendRequestAction&&method==="POST"){
    const requestRow=await env.DB.prepare("SELECT id,requester_id,recipient_id,status FROM friend_requests WHERE id=?").bind(friendRequestAction[1]).first();
    if(!requestRow||requestRow.recipient_id!==auth.sub||requestRow.status!=="pending")return json({error:"request_not_found"},404);
    const accept=friendRequestAction[2].toLowerCase()==="accept",now=new Date().toISOString();
    await env.DB.prepare("UPDATE friend_requests SET status=?,updated_at=? WHERE id=? AND recipient_id=? AND status='pending'").bind(accept?"accepted":"declined",now,requestRow.id,auth.sub).run();
    if(accept){
      try{
        await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),requestRow.requester_id,auth.sub,"friend_accepted",requestRow.id,now).run();
      }catch(error){console.error("Friend acceptance in-app notification failed",requestRow.id,error);}
      try{
        await notifyPushDevices(env,requestRow.requester_id,{id:requestRow.id,actorId:auth.sub,type:"friend_accepted"});
      }catch(error){console.error("Friend acceptance push notification failed",requestRow.id,error);}
    }
    return json({accepted:accept});
  }
  const friendRemove=path.match(/^\/v1\/friends\/([a-zA-Z0-9_]{3,24})$/);
  if(friendRemove&&method==="DELETE"){
    const target=await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(friendRemove[1]).first();
    if(!target)return json({error:"user_not_found"},404);
    await env.DB.prepare("DELETE FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(auth.sub,target.id,target.id,auth.sub).run();
    return json({friend:false});
  }

  if (path === "/v1/users/me/following" && method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT f.following_id,u.username,f.status FROM follows f " +
      "JOIN users u ON u.id=f.following_id " +
      "WHERE f.follower_id=? AND f.status IN ('accepted','pending') " +
      "ORDER BY f.created_at DESC LIMIT 500"
    ).bind(auth.sub).all();
    return json({ items: (rows.results || []).map(row => ({
      id: row.following_id, username: row.username, status: row.status
    })) });
  }

  const profileMentionsMatch = path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/mentions$/);
  if (profileMentionsMatch && method === "GET") {
    const target = await env.DB.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(profileMentionsMatch[1]).first();
    if (!target) return json({error:"user_not_found",message:"Profile tidak ditemui."},404);
    const viewerId = auth?.sub || "";
    const mentionPattern = new RegExp("(^|[^A-Za-z0-9_])@" + target.username + "(?![A-Za-z0-9_])","i");
    const mentionToken = "@" + target.username;
    const rows = await env.DB.prepare(
      "SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,pr.display_name,pr.avatar_url,pr.cover_url," +
      "(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count," +
      "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.status='published') AS comment_count " +
      "FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id " +
      "WHERE p.user_id<>? AND p.status='published' AND u.status='active' AND " +
      "(instr(lower(p.content),lower(?))>0 OR EXISTS (SELECT 1 FROM comments mc WHERE mc.post_id=p.id AND mc.status='published' AND instr(lower(mc.content),lower(?))>0)) AND " +
      "(p.visibility='public' OR (?<>'' AND p.user_id=?) OR (?<>'' AND p.visibility='followers' AND EXISTS (SELECT 1 FROM follows vf WHERE vf.follower_id=? AND vf.following_id=p.user_id AND vf.status='accepted')) OR (?<>'' AND p.visibility='friends' AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.requester_id=? AND fr.recipient_id=p.user_id) OR (fr.recipient_id=? AND fr.requester_id=p.user_id))))) " +
      "ORDER BY p.created_at DESC LIMIT 100"
    ).bind(target.id,mentionToken,mentionToken,viewerId,viewerId,viewerId,viewerId,viewerId,viewerId,viewerId).all();
    const candidateRows = rows.results || [];
    const candidateIds = candidateRows.map(row=>row.id);
    if (!candidateIds.length) return json({items:[]});
    const marks = candidateIds.map(()=>"?").join(",");
    const [commentRows,attachmentRows,musicRows] = await Promise.all([
      env.DB.prepare(
        "SELECT c.id,c.post_id,c.user_id,c.parent_id,c.content,c.created_at,u.username,pr.display_name,pr.avatar_url " +
        "FROM comments c JOIN users u ON u.id=c.user_id LEFT JOIN profiles pr ON pr.user_id=c.user_id " +
        "WHERE c.post_id IN ("+marks+") AND c.status='published' AND u.status='active' AND instr(lower(c.content),lower(?))>0 " +
        "ORDER BY c.created_at DESC LIMIT 300"
      ).bind(...candidateIds,mentionToken).all(),
      env.DB.prepare("SELECT post_id,media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id IN ("+marks+") ORDER BY post_id,position ASC").bind(...candidateIds).all(),
      env.DB.prepare("SELECT post_id,track_id,title,artist,art_url,stream_url,license,source,source_url,music_type,playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count FROM gomogie_post_music WHERE post_id IN ("+marks+")").bind(...candidateIds).all()
    ]);
    const commentsByPost = new Map();
    for (const comment of commentRows.results || []) {
      if (!mentionPattern.test(comment.content || "")) continue;
      if (!commentsByPost.has(comment.post_id)) commentsByPost.set(comment.post_id,[]);
      commentsByPost.get(comment.post_id).push({
        id:comment.id,userId:comment.user_id,parentId:comment.parent_id,content:comment.content,createdAt:comment.created_at,
        author:{id:comment.user_id,username:comment.username,displayName:comment.display_name||comment.username,avatarUrl:comment.avatar_url||""}
      });
    }
    const attachmentsByPost = new Map();
    for (const item of attachmentRows.results || []) {
      if (!attachmentsByPost.has(item.post_id)) attachmentsByPost.set(item.post_id,[]);
      attachmentsByPost.get(item.post_id).push(item);
    }
    const musicByPost = new Map((musicRows.results||[]).map(item=>[item.post_id,item]));
    const items = candidateRows.filter(row=>mentionPattern.test(row.content||"")||(commentsByPost.get(row.id)||[]).length).map(row=>{
      const mediaItems=(attachmentsByPost.get(row.id)||[]).map(item=>({
        type:item.media_type,id:item.media_type==="image"?item.media_id:item.video_id,
        url:item.media_type==="image"?mediaUrl(item.media_id):videoUrl(item.video_id),position:item.position
      }));
      return {
        id:row.id,content:row.content,visibility:row.visibility,createdAt:row.created_at,
        commentsEnabled:Boolean(row.comments_enabled),
        author:{id:row.user_id,username:row.username,displayName:row.display_name||row.username,avatarUrl:row.avatar_url||"",coverUrl:row.cover_url||""},
        mediaType:mediaItems[0]?.type||"text",mediaUrl:mediaItems[0]?.url||"",mediaItems,
        music:postMusicPayload(musicByPost.get(row.id)||null),
        reactionCount:Number(row.reaction_count||0),commentCount:Number(row.comment_count||0),
        mentionComments:commentsByPost.get(row.id)||[]
      };
    });
    return json({items});
  }
  const profileReadMatch = path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/profile$/);
  if (profileReadMatch && method === "GET") {
    const target = await env.DB.prepare(
      "SELECT u.id,u.username,u.created_at,p.display_name,p.bio,p.avatar_url,p.cover_url,p.website,p.location,p.is_private " +
      "FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.username=? COLLATE NOCASE AND u.status='active'"
    ).bind(profileReadMatch[1]).first();
    if (!target) return json({ error:"user_not_found", message:"Profile tidak ditemui." },404);

    const viewerId = auth?.sub || "";
    const isSelf = !!viewerId && viewerId === target.id;
    let isFollower = false, isFriend = false;
    if (viewerId && !isSelf) {
      const [followRelation, friendRelation] = await Promise.all([
        env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(viewerId,target.id).first(),
        env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(viewerId,target.id,target.id,viewerId).first()
      ]);
      isFollower = !!followRelation;
      isFriend = !!friendRelation;
    }
    const rows = await env.DB.prepare(
      "SELECT p.id,p.user_id,p.content,p.visibility,p.created_at,p.comments_enabled,u.username,pr.display_name,pr.avatar_url,pr.cover_url," +
      "(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count," +
      "(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id AND c.status='published') AS comment_count,"+
      "(SELECT reaction_type FROM reactions mine WHERE mine.post_id=p.id AND mine.user_id=?) AS my_reaction "+
      "FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN profiles pr ON pr.user_id=p.user_id " +
      "WHERE p.user_id=? AND p.status='published' AND u.status='active' AND " +
      "(p.visibility='public' OR (?=1 AND p.visibility='followers') OR (?=1 AND p.visibility='friends') OR (?=1 AND p.visibility='private')) " +
      "ORDER BY p.created_at DESC LIMIT 100"
    ).bind(viewerId,target.id,isFollower?1:0,isFriend?1:0,isSelf?1:0).all();
    const postRows = rows.results || [];
    const postIds = postRows.map(row=>row.id);
    const marks = postIds.map(()=>"?").join(",");
    const [attachmentRows,musicRows] = postIds.length ? await Promise.all([
      env.DB.prepare("SELECT post_id,media_type,media_id,video_id,position FROM gomogie_post_attachments WHERE post_id IN ("+marks+") ORDER BY post_id,position ASC").bind(...postIds).all(),
      env.DB.prepare("SELECT post_id,track_id,title,artist,art_url,stream_url,license,source,source_url,music_type,playlist_share_token,playlist_title,playlist_owner_username,playlist_cover_url,playlist_track_count FROM gomogie_post_music WHERE post_id IN ("+marks+")").bind(...postIds).all()
    ]) : [{results:[]},{results:[]}];
    const attachmentsByPost = new Map();
    for (const item of attachmentRows.results || []) {
      if (!attachmentsByPost.has(item.post_id)) attachmentsByPost.set(item.post_id,[]);
      attachmentsByPost.get(item.post_id).push(item);
    }
    const musicByPost = new Map((musicRows.results||[]).map(item=>[item.post_id,item]));
    const items = postRows.map(row=>{
      const mediaItems=(attachmentsByPost.get(row.id)||[]).map(item=>({
        type:item.media_type,
        id:item.media_type==="image"?item.media_id:item.video_id,
        url:item.media_type==="image"?mediaUrl(item.media_id):videoUrl(item.video_id),
        position:item.position
      }));
      return {
        id:row.id,content:row.content,visibility:row.visibility,createdAt:row.created_at,
        commentsEnabled:Boolean(row.comments_enabled),
        author:{id:row.user_id,username:row.username,displayName:row.display_name||row.username,avatarUrl:row.avatar_url||"",coverUrl:row.cover_url||""},
        mediaType:mediaItems[0]?.type||"text",mediaUrl:mediaItems[0]?.url||"",mediaItems,
        music:postMusicPayload(musicByPost.get(row.id)||null),
        reactionCount:Number(row.reaction_count||0),myReaction:row.my_reaction||null,commentCount:Number(row.comment_count||0)
      };
    });
    return json({
      profile:{id:target.id,username:target.username,displayName:target.display_name||target.username,bio:target.bio||"",avatarUrl:target.avatar_url||"",coverUrl:target.cover_url||"",website:target.website||"",location:target.location||"",isPrivate:Boolean(target.is_private),createdAt:target.created_at},
      relationship:{isSelf,isFollower,isFriend},
      items
    });
  }

  const relationshipMatch = path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/(relationships|followers|following|friends)$/);
  if (relationshipMatch && method === "GET") {
    const target = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(relationshipMatch[1]).first();
    if (!target) return json({ error: "user_not_found" }, 404);
    const kind = relationshipMatch[2];
    if (kind === "relationships") {
      const [followers, following, friends] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS count FROM follows WHERE following_id=? AND status='accepted'").bind(target.id).first(),
        env.DB.prepare("SELECT COUNT(*) AS count FROM follows WHERE follower_id=? AND status='accepted'").bind(target.id).first(),
        env.DB.prepare("SELECT COUNT(*) AS count FROM friend_requests WHERE status='accepted' AND (requester_id=? OR recipient_id=?)").bind(target.id,target.id).first()
      ]);
      return json({ followers: Number(followers?.count || 0), following: Number(following?.count || 0), friends: Number(friends?.count || 0) });
    }
    if(kind==="friends"){
      const rows=await env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url,fr.updated_at AS since FROM friend_requests fr JOIN users u ON u.id=CASE WHEN fr.requester_id=? THEN fr.recipient_id ELSE fr.requester_id END LEFT JOIN profiles p ON p.user_id=u.id WHERE fr.status='accepted' AND (fr.requester_id=? OR fr.recipient_id=?) AND u.status='active' ORDER BY fr.updated_at DESC LIMIT 200").bind(target.id,target.id,target.id).all();
      return json({items:(rows.results||[]).map(row=>({id:row.id,username:row.username,displayName:row.display_name||row.username,avatarUrl:row.avatar_url||"",since:row.since}))});
    }
    const column = kind === "followers" ? "following_id" : "follower_id";
    const joinColumn = kind === "followers" ? "follower_id" : "following_id";
    const rows = await env.DB.prepare("SELECT u.id,u.username,p.display_name,p.avatar_url FROM follows f JOIN users u ON u.id=f." + joinColumn + " LEFT JOIN profiles p ON p.user_id=u.id WHERE f." + column + "=? AND f.status='accepted' AND u.status='active' ORDER BY f.created_at DESC LIMIT 200").bind(target.id).all();
    return json({ items: (rows.results || []).map(row => ({ id: row.id, username: row.username, displayName: row.display_name || row.username, avatarUrl: row.avatar_url || "" })) });
  }

  const creatorAnalyticsMatch = path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/analytics$/);
  if (creatorAnalyticsMatch && method === "GET") {
    const target = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(creatorAnalyticsMatch[1]).first();
    if (!target) return json({ error: "user_not_found" }, 404);
    if (target.id !== auth.sub) return json({ error: "analytics_forbidden", message: "Creator analytics are private to the account owner." }, 403);
    const requestedDays = Number(url.searchParams.get("days") || 30);
    const rangeDays = [7,30,90].includes(requestedDays) ? requestedDays : 30;
    const since = new Date(Date.now() - (rangeDays - 1) * 86400000).toISOString().slice(0,10);
    const [stats,engagement,videoStats,impressionDays,videoDays,likeDays,commentDays] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS impressions,COUNT(DISTINCT viewer_id) AS reach FROM gomogie_creator_post_impressions WHERE creator_id=? AND event_day>=?").bind(target.id,since).first(),
      env.DB.prepare("SELECT (SELECT COUNT(*) FROM reactions r JOIN posts p ON p.id=r.post_id WHERE p.user_id=? AND p.status='published' AND date(r.created_at)>=?) AS likes,(SELECT COUNT(*) FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.user_id=? AND p.status='published' AND c.status='published' AND date(c.created_at)>=?) AS comments").bind(target.id,since,target.id,since).first(),
      env.DB.prepare("SELECT COUNT(DISTINCT CASE WHEN is_view=1 THEN session_id END) AS video_views,COALESCE(SUM(watched_seconds),0) AS watch_seconds FROM gomogie_creator_video_sessions WHERE creator_id=? AND date(last_heartbeat_at)>=?").bind(target.id,since).first(),
      env.DB.prepare("SELECT event_day AS day,COUNT(*) AS impressions,COUNT(DISTINCT viewer_id) AS reach FROM gomogie_creator_post_impressions WHERE creator_id=? AND event_day>=? GROUP BY event_day ORDER BY event_day").bind(target.id,since).all(),
      env.DB.prepare("SELECT date(last_heartbeat_at) AS day,COUNT(DISTINCT CASE WHEN is_view=1 THEN session_id END) AS video_views,COALESCE(SUM(watched_seconds),0) AS watch_seconds FROM gomogie_creator_video_sessions WHERE creator_id=? AND date(last_heartbeat_at)>=? GROUP BY date(last_heartbeat_at) ORDER BY day").bind(target.id,since).all(),
      env.DB.prepare("SELECT date(r.created_at) AS day,COUNT(*) AS likes FROM reactions r JOIN posts p ON p.id=r.post_id WHERE p.user_id=? AND p.status='published' AND date(r.created_at)>=? GROUP BY date(r.created_at) ORDER BY day").bind(target.id,since).all(),
      env.DB.prepare("SELECT date(c.created_at) AS day,COUNT(*) AS comments FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.user_id=? AND p.status='published' AND c.status='published' AND date(c.created_at)>=? GROUP BY date(c.created_at) ORDER BY day").bind(target.id,since).all()
    ]);
    const byDay = rows => new Map((rows?.results || []).map(row => [row.day,row]));
    const impressionsByDay=byDay(impressionDays),videoByDay=byDay(videoDays),likesByDay=byDay(likeDays),commentsByDay=byDay(commentDays);
    const today=new Date(),daily=[];
    for(let offset=rangeDays-1;offset>=0;offset--){
      const date=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()-offset)).toISOString().slice(0,10);
      const impression=impressionsByDay.get(date)||{},video=videoByDay.get(date)||{},like=likesByDay.get(date)||{},comment=commentsByDay.get(date)||{};
      daily.push({date,reach:Number(impression.reach||0),impressions:Number(impression.impressions||0),videoViews:Number(video.video_views||0),watchTimeSeconds:Number(video.watch_seconds||0),likes:Number(like.likes||0),comments:Number(comment.comments||0)});
    }
    return json({ rangeDays, impressions: Number(stats?.impressions || 0), reach: Number(stats?.reach || 0), videoViews:Number(videoStats?.video_views||0),watchTimeSeconds:Number(videoStats?.watch_seconds||0),engagement:{likes:Number(engagement?.likes||0),comments:Number(engagement?.comments||0)},daily });
  }

  if (path === "/v1/analytics/video-watch" && method === "POST") {
    const input=await readJson(request),postId=String(input?.postId||""),sessionId=String(input?.sessionId||"");
    if(!/^[0-9a-f-]{36}$/i.test(postId)||!/^[0-9a-f-]{36}$/i.test(sessionId))return json({error:"invalid_video_watch_event"},400);
    const post=await env.DB.prepare("SELECT p.id,p.user_id,p.visibility FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.status='published' AND u.status='active'").bind(postId).first();
    if(!post)return json({error:"post_not_found"},404);
    if(post.user_id===auth.sub)return json({recorded:false,reason:"own_post"});
    const video=await env.DB.prepare("SELECT 1 AS found FROM gomogie_post_attachments WHERE post_id=? AND media_type='video' LIMIT 1").bind(postId).first();
    if(!video)return json({error:"video_not_found"},404);
    const communityAccess=await communityPostAccess(post.id,auth.sub);
    if(communityAccess===false)return json({error:"post_not_found"},404);
    let canView=communityAccess===true||post.visibility==="public";
    if(!canView&&post.visibility==="followers")canView=!!(await env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(auth.sub,post.user_id).first());
    if(!canView&&post.visibility==="friends")canView=!!(await env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(auth.sub,post.user_id,post.user_id,auth.sub).first());
    if(!canView)return json({error:"post_not_visible"},403);
    const now=new Date().toISOString();
    const existing=await env.DB.prepare("SELECT last_heartbeat_at,watched_seconds FROM gomogie_creator_video_sessions WHERE session_id=? AND viewer_id=?").bind(sessionId,auth.sub).first();
    if(!existing){
      await env.DB.prepare("INSERT OR IGNORE INTO gomogie_creator_video_sessions (session_id,post_id,creator_id,viewer_id,last_heartbeat_at,watched_seconds,is_view,created_at) VALUES (?,?,?,?,?,0,0,?)").bind(sessionId,post.id,post.user_id,auth.sub,now,now).run();
      return json({recorded:true,watchSeconds:0});
    }
    const elapsed=Math.max(0,Math.min(15,Math.floor((Date.parse(now)-Date.parse(existing.last_heartbeat_at))/1000)));
    const total=Math.min(3600,Number(existing.watched_seconds||0)+elapsed);
    await env.DB.prepare("UPDATE gomogie_creator_video_sessions SET watched_seconds=?,is_view=?,last_heartbeat_at=? WHERE session_id=? AND viewer_id=? AND post_id=?").bind(total,total>=3?1:0,now,sessionId,auth.sub,post.id).run();
    return json({recorded:true,watchSeconds:total,viewCounted:total>=3});
  }

  if (path === "/v1/analytics/impressions" && method === "POST") {
    const input = await readJson(request);
    const postId = String(input?.postId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)) {
      return json({ error: "invalid_post_id" }, 400);
    }
    const post = await env.DB.prepare(
      "SELECT p.id,p.user_id,p.visibility FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=? AND p.status='published' AND u.status='active'"
    ).bind(postId).first();
    if (!post) return json({ error: "post_not_found" }, 404);
    if (post.user_id === auth.sub) return json({ recorded: false, reason: "own_post" });
    const communityAccess = await communityPostAccess(post.id,auth.sub);
    if (communityAccess === false) return json({ error: "post_not_found" }, 404);
    let canView = communityAccess === true || post.visibility === "public";
    if (!canView && post.visibility === "followers") {
      const relation = await env.DB.prepare("SELECT 1 AS allowed FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").bind(auth.sub,post.user_id).first();
      canView = !!relation;
    }
    if (!canView && post.visibility === "friends") {
      const relation = await env.DB.prepare("SELECT 1 AS allowed FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))").bind(auth.sub,post.user_id,post.user_id,auth.sub).first();
      canView = !!relation;
    }
    if (!canView) return json({ error: "post_not_visible" }, 403);
    const now = new Date(), eventDay = now.toISOString().slice(0,10);
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO gomogie_creator_post_impressions (id,post_id,creator_id,viewer_id,event_day,created_at) VALUES (?,?,?,?,?,?)"
    ).bind(uuid(),post.id,post.user_id,auth.sub,eventDay,now.toISOString()).run();
    return json({ recorded: Number(result.meta?.changes || 0) > 0 });
  }

  const followMatch = path.match(/^\/v1\/users\/([a-zA-Z0-9_]{3,24})\/follow$/);
  if (followMatch && method === "POST") {
    const target = await env.DB.prepare("SELECT u.id,p.is_private FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.username=? COLLATE NOCASE AND u.status='active'")
      .bind(followMatch[1]).first();
    if (!target) return json({ error: "user_not_found" }, 404);
    if (target.id === auth.sub) return json({ error: "cannot_follow_self" }, 400);
    const status = target.is_private ? "pending" : "accepted";
    const existingFollow = await env.DB.prepare("SELECT status FROM follows WHERE follower_id=? AND following_id=?").bind(auth.sub, target.id).first();
    await env.DB.prepare("INSERT INTO follows (follower_id,following_id,status) VALUES (?,?,?) ON CONFLICT(follower_id,following_id) DO UPDATE SET status=excluded.status")
      .bind(auth.sub, target.id, status).run();
    if (!existingFollow && status === "accepted") {
      await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)")
        .bind(uuid(), target.id, auth.sub, "follow", auth.sub, new Date().toISOString()).run();
      await notifyPushDevices(env,target.id,{id:auth.sub,actorId:auth.sub,type:"follow"});
    }
    return json({ following: true, status });
  }
  if (followMatch && method === "DELETE") {
    const target = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'")
      .bind(followMatch[1]).first();
    if (!target) return new Response(null, { status: 204 });
    const admin = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'")
      .bind("GomoGie").first();
    if (admin && target.id === admin.id) {
      return json({ error: "protected_follow", message: "You cannot unfollow the official GomoGie account." }, 403);
    }
    await env.DB.prepare("DELETE FROM follows WHERE follower_id=? AND following_id=?")
      .bind(auth.sub, target.id).run();
    return new Response(null, { status: 204 });
  }


  if(path==="/v1/message-requests"&&method==="GET"){
    const rows=await env.DB.prepare("SELECT c.id,mr.requester_id,mr.recipient_id,mr.created_at,other.user_id AS other_id,u.username,p.display_name,p.avatar_url,(SELECT m.content FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at ASC LIMIT 1) AS first_message FROM gomogie_message_requests mr JOIN conversations c ON c.id=mr.conversation_id JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id<>? LEFT JOIN users u ON u.id=other.user_id LEFT JOIN profiles p ON p.user_id=other.user_id WHERE mr.status='pending' ORDER BY mr.created_at DESC LIMIT 100").bind(auth.sub,auth.sub).all();
    return json({items:(rows.results||[]).map(x=>({id:x.id,direction:x.requester_id===auth.sub?"outgoing":"incoming",createdAt:x.created_at,firstMessage:x.first_message||"",participant:{id:x.other_id,username:x.username,displayName:x.display_name||x.username,avatarUrl:x.avatar_url||""}}))});
  }
  const messageRequestAction=path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/(accept|decline)$/i);
  if(messageRequestAction&&method==="POST"){
    const id=messageRequestAction[1],action=messageRequestAction[2].toLowerCase();
    const row=await env.DB.prepare("SELECT status,requester_id,recipient_id FROM gomogie_message_requests WHERE conversation_id=?").bind(id).first();
    if(!row||row.status!=="pending")return json({error:"request_not_found"},404);
    if(action==="accept"){
      if(row.recipient_id!==auth.sub)return json({error:"request_not_found"},404);
      const now=new Date().toISOString();
      await env.DB.prepare("UPDATE gomogie_message_requests SET status='accepted',decided_at=? WHERE conversation_id=? AND status='pending'").bind(now,id).run();
      try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),row.requester_id,auth.sub,"message_request_accepted",id,now).run();}catch(error){console.error("Message request acceptance notification failed",id,error);}
      try{await notifyPushDevices(env,row.requester_id,{id,actorId:auth.sub,type:"message_request_accepted"});}catch(error){console.error("Message request acceptance push failed",id,error);}
      return json({accepted:true});
    }
    if(row.recipient_id!==auth.sub&&row.requester_id!==auth.sub)return json({error:"request_not_found"},404);
    await env.DB.batch([env.DB.prepare("DELETE FROM gomogie_message_requests WHERE conversation_id=?").bind(id),env.DB.prepare("DELETE FROM messages WHERE conversation_id=?").bind(id),env.DB.prepare("DELETE FROM conversation_members WHERE conversation_id=?").bind(id),env.DB.prepare("DELETE FROM conversations WHERE id=?").bind(id)]);
    return json({declined:true});
  }
  if (path === "/v1/conversations" && method === "GET") {
    const directRows = await env.DB.prepare(
      "SELECT c.id,c.type,c.title,c.created_at,other.user_id AS other_id,u.username,p.display_name,p.avatar_url," +
      "(SELECT m.content FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message," +
      "(SELECT m.created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_at," +
      "(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.sender_id<>? AND m.created_at>COALESCE(mine.last_read_at,'1970-01-01T00:00:00.000Z')) AS unread_count " +
      "FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? " +
      "JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id<>? " +
      "JOIN users u ON u.id=other.user_id AND u.status='active' LEFT JOIN profiles p ON p.user_id=other.user_id " +
      "WHERE c.type='direct' AND NOT EXISTS (SELECT 1 FROM gomogie_message_requests mr WHERE mr.conversation_id=c.id AND mr.status='pending') ORDER BY COALESCE(last_message_at,c.created_at) DESC LIMIT 100"
    ).bind(auth.sub, auth.sub, auth.sub).all();
    const groupRows = await env.DB.prepare(
      "SELECT c.id,c.title,c.created_at," +
      "(SELECT m.content FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message," +
      "(SELECT m.created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_at," +
      "(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.sender_id<>? AND m.created_at>COALESCE(mine.last_read_at,'1970-01-01T00:00:00.000Z')) AS unread_count " +
      "FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? " +
      "WHERE c.type='group' ORDER BY COALESCE(last_message_at,c.created_at) DESC LIMIT 100"
    ).bind(auth.sub, auth.sub).all();
    const groups = [];
    for (const row of groupRows.results || []) {
      const members = await env.DB.prepare(
        "SELECT u.id,u.username,COALESCE(p.display_name,u.username) AS display_name,p.avatar_url " +
        "FROM conversation_members cm JOIN users u ON u.id=cm.user_id AND u.status='active' " +
        "LEFT JOIN profiles p ON p.user_id=u.id WHERE cm.conversation_id=? ORDER BY cm.joined_at ASC"
      ).bind(row.id).all();
      const participants = (members.results || []).map(member => ({ id: member.id, username: member.username, displayName: member.display_name, avatarUrl: member.avatar_url }));
      groups.push({ id: row.id, type: "group", title: row.title || "Group conversation", createdAt: row.created_at, lastMessage: row.last_message || "", lastMessageAt: row.last_message_at || row.created_at, unreadCount: Number(row.unread_count || 0), participants, participant: participants.find(member => member.id !== auth.sub) || participants[0] || null });
    }
    const directs = (directRows.results || []).map(row => ({ id: row.id, type: row.type, title: row.title, createdAt: row.created_at, lastMessage: row.last_message || "", lastMessageAt: row.last_message_at || row.created_at, unreadCount: Number(row.unread_count || 0), participant: { id: row.other_id, username: row.username, displayName: row.display_name || row.username, avatarUrl: row.avatar_url } }));
    return json({ items: [...directs, ...groups].sort((left,right) => String(right.lastMessageAt).localeCompare(String(left.lastMessageAt))).slice(0,100) });
  }

  if (path === "/v1/conversations" && method === "POST") {
    const input = await readJson(request);
    if (input?.type === "group") {
      const title = normalizeGroupTitle(input.title);
      const requested = Array.isArray(input.members) ? input.members : [];
      if (!title || requested.length < 2 || requested.length > 5 || requested.some(name => typeof name !== "string" || !/^[a-zA-Z0-9_]{3,24}$/.test(name.trim()))) return json({ error: "invalid_group_conversation", message: "Nama kumpulan dan 2 hingga 5 username ahli diperlukan." }, 400);
      const usernames = [...new Set(requested.map(name => name.trim().toLowerCase()))];
      if (usernames.length !== requested.length) return json({ error: "duplicate_group_members" }, 400);
      const placeholders = usernames.map(() => "?").join(",");
      const found = await env.DB.prepare("SELECT id,username FROM users WHERE lower(username) IN (" + placeholders + ") AND status='active'").bind(...usernames).all();
      const recipients = found.results || [];
      if (recipients.length !== usernames.length) return json({ error: "group_member_not_found", message: "Satu atau lebih username tidak ditemui atau tidak aktif." }, 404);
      if (recipients.some(member => member.id === auth.sub)) return json({ error: "cannot_add_self_to_group" }, 400);
      for (const member of recipients) {
        const friendship = await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(auth.sub, member.id, member.id, auth.sub).first();
        if (!friendship) return json({ error: "group_members_must_be_friends", username: member.username }, 403);
      }
      const id = uuid(), now = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO conversations (id,type,title,created_by,created_at) VALUES (?,'group',?,?,?)").bind(id, title, auth.sub, now),
        env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)").bind(id, auth.sub, now, now),
        ...recipients.map(member => env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,NULL)").bind(id, member.id, now))
      ]);
      return json({ conversation: { id, type: "group", title }, created: true, members: [{ id: auth.sub }, ...recipients] }, 201);
    }
    if (!input || !text(input.username, 24) || !/^[a-zA-Z0-9_]{3,24}$/.test(input.username.trim())) {
      return json({ error: "validation_error", message: "Username penerima tidak sah." }, 400);
    }
    const recipient = await env.DB.prepare(
      "SELECT id,username FROM users WHERE username=? COLLATE NOCASE AND status='active'"
    ).bind(input.username.trim()).first();
    if (!recipient) return json({ error: "user_not_found", message: "Pengguna tidak ditemui." }, 404);
    if (recipient.id === auth.sub) return json({ error: "cannot_message_self", message: "Anda tidak boleh memulakan perbualan dengan akaun sendiri." }, 400);
    let existing = await env.DB.prepare(
      "SELECT c.id,(SELECT mr.status FROM gomogie_message_requests mr WHERE mr.conversation_id=c.id) AS status FROM conversations c " +
      "JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? " +
      "JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id=? " +
      "WHERE c.type='direct' AND (SELECT COUNT(*) FROM conversation_members all_members WHERE all_members.conversation_id=c.id)=2 LIMIT 1"
    ).bind(auth.sub, recipient.id).first();
    if (existing) return json({ conversation: { id: existing.id }, created: false, status: existing.status || "accepted" });
    const friendship=await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(auth.sub,recipient.id,recipient.id,auth.sub).first();
    const status=friendship?"accepted":"pending";
    const id = uuid(), now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO conversations (id,type,title,created_by,created_at) VALUES (?,'direct',NULL,?,?)").bind(id, auth.sub, now),
      env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)").bind(id, auth.sub, now, now),
      env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,NULL)").bind(id, recipient.id, now),
      ...(friendship?[]:[env.DB.prepare("INSERT INTO gomogie_message_requests (id,conversation_id,requester_id,recipient_id,status,created_at) VALUES (?,?,?,?,'pending',?)").bind(uuid(),id,auth.sub,recipient.id,now)])
    ]);
    return json({ conversation: { id }, created: true, status }, 201);
  }

  const groupRenameMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/rename$/i);
  if (groupRenameMatch && method === "PATCH") {
    const conversationId = groupRenameMatch[1];
    const group = await env.DB.prepare("SELECT id,type,created_by FROM conversations WHERE id=?").bind(conversationId).first();
    if (!group || group.type !== "group") return json({ error: "group_conversation_not_found" }, 404);
    const membership = await env.DB.prepare("SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId, auth.sub).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    if (group.created_by !== auth.sub) return json({ error: "only_group_creator_can_rename" }, 403);
    const input = await readJson(request);
    const title = normalizeGroupTitle(input?.title);
    if (!title) return json({ error: "invalid_group_title", message: "Nama kumpulan mesti diisi (maksimum 60 aksara)." }, 400);
    await env.DB.prepare("UPDATE conversations SET title=? WHERE id=? AND type='group' AND created_by=?").bind(title, conversationId, auth.sub).run();
    return json({ updated: true, title });
  }

  const groupMembersMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/members$/i);
  if (groupMembersMatch && (method === "GET" || method === "POST" || method === "DELETE")) {
    const conversationId = groupMembersMatch[1];
    const group = await env.DB.prepare("SELECT id,type,created_by,title FROM conversations WHERE id=?").bind(conversationId).first();
    if (!group || (group.type !== "group" && method !== "GET")) return json({ error: "group_conversation_not_found" }, 404);
    const actorMembership = await env.DB.prepare("SELECT 1 AS member FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId, auth.sub).first();
    if (!actorMembership) return json({ error: "conversation_not_found" }, 404);
    if (method === "GET") {
      const rows = await env.DB.prepare("SELECT u.id,u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM conversation_members cm JOIN users u ON u.id=cm.user_id AND u.status='active' LEFT JOIN profiles p ON p.user_id=u.id WHERE cm.conversation_id=? ORDER BY cm.joined_at ASC").bind(conversationId).all();
      return json({ items: rows.results || [], creatorId: group.created_by, title: group.title || null });
    }
    const input = await readJson(request);
    if (method === "POST") {
      if (group.created_by !== auth.sub) return json({ error: "only_group_creator_can_add_members" }, 403);
      const usernames = Array.isArray(input?.usernames) ? input.usernames : [];
      if (!usernames.length || usernames.length > 5 || usernames.some(name => typeof name !== "string" || !/^[a-zA-Z0-9_]{3,24}$/.test(name.trim()))) return json({ error: "invalid_group_members" }, 400);
      const normalized = [...new Set(usernames.map(name => name.trim().toLowerCase()))];
      if (normalized.length !== usernames.length) return json({ error: "duplicate_group_members" }, 400);
      const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM conversation_members WHERE conversation_id=?").bind(conversationId).first();
      if (Number(count?.count || 0) + normalized.length > 6) return json({ error: "group_member_limit", maxMembers: 6 }, 409);
      const placeholders = normalized.map(() => "?").join(",");
      const found = await env.DB.prepare("SELECT id,username FROM users WHERE lower(username) IN (" + placeholders + ") AND status='active'").bind(...normalized).all();
      const members = found.results || [];
      if (members.length !== normalized.length) return json({ error: "group_member_not_found" }, 404);
      for (const member of members) {
        if (member.id === auth.sub) return json({ error: "cannot_add_self_to_group" }, 400);
        if (await env.DB.prepare("SELECT 1 AS ok FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId, member.id).first()) return json({ error: "already_group_member", username: member.username }, 409);
        const friendship = await env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(auth.sub, member.id, member.id, auth.sub).first();
        if (!friendship) return json({ error: "group_members_must_be_friends", username: member.username }, 403);
      }
      const now = new Date().toISOString();
      await env.DB.batch(members.map(member => env.DB.prepare("INSERT INTO conversation_members (conversation_id,user_id,joined_at,last_read_at) VALUES (?,?,?,NULL)").bind(conversationId, member.id, now)));
      return json({ added: members.map(member => ({ id: member.id, username: member.username })) }, 201);
    }
    const targetUserId = text(input?.userId, 64);
    if (!targetUserId) return json({ error: "invalid_group_member" }, 400);
    if (targetUserId !== auth.sub && group.created_by !== auth.sub) return json({ error: "only_group_creator_can_remove_members" }, 403);
    if (targetUserId === group.created_by) return json({ error: "group_creator_cannot_leave" }, 409);
    const removed = await env.DB.prepare("DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId, targetUserId).run();
    if (!Number(removed.meta?.changes || 0)) return json({ error: "group_member_not_found" }, 404);
    return json({ removed: true, userId: targetUserId });
  }

  const conversationMessagesMatch = path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/messages$/i);
  if (conversationMessagesMatch) {
    const conversationId = conversationMessagesMatch[1];
    const membership = await env.DB.prepare(
      "SELECT conversation_id FROM conversation_members WHERE conversation_id=? AND user_id=?"
    ).bind(conversationId, auth.sub).first();
    if (!membership) return json({ error: "conversation_not_found" }, 404);
    if (method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
      const rows = await env.DB.prepare(
        "SELECT m.id,m.conversation_id,m.sender_id,m.content,m.media_id,m.status,m.created_at,m.edited_at,u.username,p.display_name,p.avatar_url " +
        "FROM messages m JOIN users u ON u.id=m.sender_id LEFT JOIN profiles p ON p.user_id=m.sender_id " +
        "WHERE m.conversation_id=? ORDER BY m.created_at DESC LIMIT ?"
      ).bind(conversationId, limit).all();
      const otherMembersQuery=await env.DB.prepare(
        "SELECT user_id,last_read_at FROM conversation_members WHERE conversation_id=? AND user_id<>? ORDER BY joined_at ASC"
      ).bind(conversationId,auth.sub).all();
      const otherMembers=otherMembersQuery.results||[];
      const otherMember=otherMembers[0]||null;
      const previousRead=await env.DB.prepare(
        "SELECT last_read_at FROM conversation_members WHERE conversation_id=? AND user_id=?"
      ).bind(conversationId,auth.sub).first();
      const unread=await env.DB.prepare(
        "SELECT 1 AS unread FROM messages WHERE conversation_id=? AND sender_id<>? AND created_at>COALESCE(?,'1970-01-01T00:00:00.000Z') LIMIT 1"
      ).bind(conversationId,auth.sub,previousRead?.last_read_at||null).first();
      const now = new Date().toISOString();
      await env.DB.prepare("UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?").bind(now, conversationId, auth.sub).run();
      if(unread&&otherMember){
        try{await broadcastConversationEvent(env,conversationId,{type:"message.read",readerId:auth.sub,readAt:now})}
        catch(error){console.error("Messenger read receipt broadcast failed",conversationId,error)}
      }
      const orderedRows=(rows.results||[]).reverse();
      const messageIds=orderedRows.map(row=>row.id);
      const deliveryMap=new Map();
      if(messageIds.length){
        const placeholders=messageIds.map(()=>"?").join(",");
        const receiptRecipients=[auth.sub,...otherMembers.map(member=>member.user_id)];
        const recipientPlaceholders=receiptRecipients.map(()=>"?").join(",");
        const deliveryRows=await env.DB.prepare(
          "SELECT message_id,recipient_id,delivered_at FROM gomogie_message_delivery_receipts WHERE message_id IN ("+placeholders+") AND recipient_id IN ("+recipientPlaceholders+")"
        ).bind(...messageIds,...receiptRecipients).all();
        for(const item of deliveryRows.results||[])deliveryMap.set(item.message_id+":"+item.recipient_id,item.delivered_at);
      }
      const messages=[];
      for(const row of orderedRows){
        const attached=await env.DB.prepare("SELECT a.attachment_type,a.media_id,a.video_id,a.file_id,f.file_name,f.mime_type FROM gomogie_message_attachments a LEFT JOIN gomogie_message_files f ON f.id=a.file_id WHERE a.message_id=? ORDER BY a.position ASC").bind(row.id).all();
        const attachments=(attached.results||[]).map(item=>({type:item.attachment_type==="file"&&item.mime_type?.startsWith("video/")?"video":item.attachment_type,id:item.media_id||item.video_id||item.file_id,url:item.attachment_type==="image"?mediaUrl(item.media_id):item.attachment_type==="video"?videoUrl(item.video_id):"/v1/message-files/"+item.file_id,name:item.file_name||null,mimeType:item.mime_type||null,downloadUrl:item.attachment_type==="file"&&!item.mime_type?.startsWith("video/")?"/v1/message-files/"+item.file_id+"?download=1":null}));
        const recipientId=row.sender_id===auth.sub?(otherMember?.user_id||""):auth.sub;
        const deliveredAt=row.sender_id===auth.sub
          ? (otherMembers.length&&otherMembers.every(member=>deliveryMap.has(row.id+":"+member.user_id))?otherMembers.map(member=>deliveryMap.get(row.id+":"+member.user_id)).sort().at(-1):null)
          : (deliveryMap.get(row.id+":"+recipientId)||null);
        const readAt=row.sender_id===auth.sub&&otherMembers.length&&otherMembers.every(member=>member.last_read_at&&member.last_read_at>=row.created_at)?otherMembers.map(member=>member.last_read_at).sort().at(-1):null;
        messages.push({id:row.id,conversationId:row.conversation_id,senderId:row.sender_id,content:row.content,mediaId:row.media_id,attachments,status:row.status,createdAt:row.created_at,editedAt:row.edited_at,deliveredAt,readAt,sender:{username:row.username,displayName:row.display_name||row.username,avatarUrl:row.avatar_url}});
      }
      const callRows=await env.DB.prepare(
        "SELECT c.call_id,c.media_type,c.status,c.started_at,c.answered_at,c.ended_at,c.updated_at,c.caller_id,c.callee_id,"+
        "cu.username caller_username,cp.display_name caller_name,eu.username callee_username,ep.display_name callee_name "+
        "FROM gomogie_call_events c JOIN users cu ON cu.id=c.caller_id LEFT JOIN profiles cp ON cp.user_id=c.caller_id "+
        "JOIN users eu ON eu.id=c.callee_id LEFT JOIN profiles ep ON ep.user_id=c.callee_id "+
        "WHERE c.conversation_id=? ORDER BY c.started_at DESC LIMIT 50"
      ).bind(conversationId).all();
      const callEvents=(callRows.results||[]).map(row=>({
        callId:row.call_id,mediaType:row.media_type,status:row.status,startedAt:row.started_at,answeredAt:row.answered_at||null,endedAt:row.ended_at||null,updatedAt:row.updated_at,
        callerId:row.caller_id,calleeId:row.callee_id,
        caller:{username:row.caller_username,displayName:row.caller_name||row.caller_username},
        callee:{username:row.callee_username,displayName:row.callee_name||row.callee_username}
      }));
      return json({items:messages,callEvents});
    }
    if (method === "POST") {
      const requestRow=await env.DB.prepare("SELECT requester_id,status FROM gomogie_message_requests WHERE conversation_id=?").bind(conversationId).first();
      if(requestRow?.status==="pending"){
        const count=await env.DB.prepare("SELECT COUNT(*) AS count FROM messages WHERE conversation_id=?").bind(conversationId).first();
        if(requestRow.requester_id!==auth.sub||Number(count?.count||0)>0)return json({error:"message_request_pending",message:"Mesej seterusnya hanya boleh dihantar selepas penerima menerima permintaan ini."},403);
      }
      const input = await readJson(request);
      const attachments=Array.isArray(input?.attachments)?input.attachments:[];
      if (!input || (typeof input.content!=="string") || input.content.length>4000 || (!input.content.trim()&&!attachments.length) || attachments.length>10) return json({ error: "validation_error", message: "Tulis mesej atau lampirkan fail (maksimum 10 lampiran)." }, 400);
      const id = uuid(), now = new Date().toISOString();
      const verified=[];
      for(const [position,item] of attachments.entries()){
        if(!item||!["image","video","file"].includes(item.type)||!text(item.id,64))return json({error:"invalid_attachment"},400);
        const table=item.type==="image"?"gomogie_media_assets":item.type==="video"?"gomogie_video_assets":"gomogie_message_files";
        const owner=await env.DB.prepare("SELECT id FROM "+table+" WHERE id=? AND owner_id=?"+(item.type==="image"?" AND media_context='message'":"")+(item.type!=="file"?" AND status='ready'":"")).bind(item.id,auth.sub).first();
        if(!owner)return json({error:"attachment_not_found",message:"Lampiran tidak sah atau bukan milik akaun ini."},404);
        verified.push({...item,position});
      }
      await env.DB.prepare(
        "INSERT INTO messages (id,conversation_id,sender_id,content,media_id,status,created_at,edited_at) VALUES (?,?,?,?,NULL,'sent',?,NULL)"
      ).bind(id, conversationId, auth.sub, input.content.trim(), now).run();
      for(const item of verified)await env.DB.prepare("INSERT INTO gomogie_message_attachments (id,message_id,attachment_type,media_id,video_id,file_id,position,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(uuid(),id,item.type,item.type==="image"?item.id:null,item.type==="video"?item.id:null,item.type==="file"?item.id:null,item.position,now).run();
      try{await broadcastConversationEvent(env,conversationId,{type:"message.created",messageId:id,senderId:auth.sub,createdAt:now})}
      catch(error){console.error("Realtime message broadcast failed",conversationId,error)}
      const recipientsQuery=await env.DB.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>?").bind(conversationId,auth.sub).all();
      const recipients=recipientsQuery.results||[];
      if(recipients.length){
        const isPendingRequest=requestRow?.status==="pending";
        const preview=input.content.trim().replace(/\s+/g," ").slice(0,120);
        await Promise.all(recipients.map(async recipient=>{
          try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,message_id,is_read,created_at) VALUES (?,?,?,?,?,?,0,?)").bind(uuid(),recipient.user_id,auth.sub,isPendingRequest?"message_request":"message",conversationId,id,now).run();}
          catch(error){console.error("New message in-app notification failed",conversationId,recipient.user_id,error);}
          try{await notifyPushDevices(env,recipient.user_id,{id:id+"-"+recipient.user_id,actorId:auth.sub,type:isPendingRequest?"message_request":"message",preview,entityId:conversationId});}
          catch(error){console.error("New message push notification failed",conversationId,recipient.user_id,error);}
        }));
      }
      return json({ message: { id, conversationId, senderId: auth.sub, content: input.content.trim(), mediaId: null, status: "sent", createdAt: now } }, 201);
    }
  }


  const messageAcknowledgeMatch=path.match(/^\/v1\/conversations\/([0-9a-f-]+)\/messages\/acknowledge$/i);
  if(messageAcknowledgeMatch&&method==="POST"){
    const conversationId=messageAcknowledgeMatch[1];
    const member=await env.DB.prepare("SELECT 1 AS ok FROM conversation_members WHERE conversation_id=? AND user_id=?").bind(conversationId,auth.sub).first();
    if(!member)return json({error:"conversation_not_found"},404);
    const input=await readJson(request);
    const ids=Array.isArray(input?.messageIds)?[...new Set(input.messageIds.filter(value=>text(value,64)))].slice(0,100):[];
    if(!ids.length)return json({acknowledged:0});
    const placeholders=ids.map(()=>"?").join(",");
    const pending=await env.DB.prepare(
      "SELECT m.id FROM messages m LEFT JOIN gomogie_message_delivery_receipts r ON r.message_id=m.id AND r.recipient_id=? "+
      "WHERE m.conversation_id=? AND m.sender_id<>? AND r.message_id IS NULL AND m.id IN ("+placeholders+")"
    ).bind(auth.sub,conversationId,auth.sub,...ids).all();
    const newIds=(pending.results||[]).map(row=>row.id);
    if(!newIds.length)return json({acknowledged:0});
    const deliveredAt=new Date().toISOString();
    await env.DB.batch(newIds.map(messageId=>env.DB.prepare(
      "INSERT OR IGNORE INTO gomogie_message_delivery_receipts (message_id,recipient_id,delivered_at) VALUES (?,?,?)"
    ).bind(messageId,auth.sub,deliveredAt)));
    try{await broadcastConversationEvent(env,conversationId,{type:"message.delivered",recipientId:auth.sub,deliveredAt})}
    catch(error){console.error("Messenger delivery receipt broadcast failed",conversationId,error)}
    return json({acknowledged:newIds.length,deliveredAt});
  }

  return json({ error: "not_found" }, 404);
}

async function getAdminAutoPostSettings(env) {
  const row=await env.DB.prepare("SELECT enabled,interval_minutes,max_posts,section_mode,next_run_at_ms,last_run_at,last_success_at,last_error,last_shared_count,updated_at FROM gomogie_admin_auto_post_settings WHERE id=1").first();
  return {enabled:Boolean(row?.enabled),intervalMinutes:Number(row?.interval_minutes||60),maxPosts:Number(row?.max_posts||2),sectionMode:["pulse","watch","both"].includes(row?.section_mode)?row.section_mode:"both",nextRunAt:row?.next_run_at_ms?new Date(Number(row.next_run_at_ms)).toISOString():null,lastRunAt:row?.last_run_at||null,lastSuccessAt:row?.last_success_at||null,lastError:row?.last_error||null,lastSharedCount:Number(row?.last_shared_count||0),updatedAt:row?.updated_at||null};
}
async function runAdminAutoPost(env,{manual=false}={}) {
  const settings=await getAdminAutoPostSettings(env),now=Date.now();
  if(!manual&&!settings.enabled)return {skipped:"disabled",shared:0};
  const claim=manual
    ? await env.DB.prepare("UPDATE gomogie_admin_auto_post_settings SET lock_until_ms=? WHERE id=1 AND lock_until_ms<=?").bind(now+300000,now).run()
    : await env.DB.prepare("UPDATE gomogie_admin_auto_post_settings SET lock_until_ms=?,next_run_at_ms=? WHERE id=1 AND enabled=1 AND next_run_at_ms<=? AND lock_until_ms<=?").bind(now+300000,now+settings.intervalMinutes*60000,now,now).run();
  if(!Number(claim?.meta?.changes||0))return {skipped:"not_due_or_already_running",shared:0};
  const startedAt=new Date(now).toISOString();
  try{const result=await publishAdminDiscoveryPosts(env,{maxPosts:settings.maxPosts,sectionMode:settings.sectionMode});const completedAt=new Date().toISOString();if(!manual){try{const admin=await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind("GomoGie").first();if(admin)await env.DB.prepare("INSERT INTO developer_audit_logs(id,actor_user_id,action,target_type,target_id,details_json,created_at) VALUES(?,?,?,?,?,?,?)").bind(crypto.randomUUID(),admin.id,"developer.auto_post.scheduled_publish","admin_auto_post","1",JSON.stringify({shared:Number(result.shared||0),checked:Number(result.checked||0)}),completedAt).run()}catch(auditError){console.warn("Auto-post audit event could not be recorded",auditError)}}await env.DB.prepare("UPDATE gomogie_admin_auto_post_settings SET last_run_at=?,last_success_at=?,last_error=NULL,last_shared_count=?,lock_until_ms=0 WHERE id=1").bind(completedAt,completedAt,Number(result.shared||0)).run();return {...result,startedAt,completedAt,manual}}
  catch(error){await env.DB.prepare("UPDATE gomogie_admin_auto_post_settings SET last_run_at=?,last_error=?,lock_until_ms=0 WHERE id=1").bind(new Date().toISOString(),String(error?.message||"publish_failed").slice(0,240)).run();throw error}
}
async function publishAdminDiscoveryPosts(env,{maxPosts=2,sectionMode="both"}={}) {
  const admin = await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind("GomoGie").first();
  if (!admin) return { skipped: "admin_account_unavailable", shared: 0 };
  let shared = 0;
  const candidates = await env.DB.prepare(
    "SELECT n.id,n.title,n.summary,n.body_text,n.image_url,n.canonical_url,n.category,n.region_code,n.published_at,n.content_type,n.embed_url,s.name AS source_name,s.language AS language,(SELECT COUNT(*) FROM gomogie_news_items t WHERE t.category=n.category AND julianday(t.published_at)>=julianday('now','-12 hours')) AS trend_score FROM gomogie_news_items n JOIN gomogie_news_sources s ON s.id=n.source_id WHERE n.status='published' ORDER BY n.published_at DESC LIMIT 120"
  ).all();
  const rows = candidates.results || [];
  // Walk newest-to-oldest until an actually new story is found. Do not let an
  // already-shared latest story block every later eligible article.
  const alreadyPublished = async item => {
    const canonicalKey = item.canonical_url ? encodeURIComponent('"canonical_url":"' + String(item.canonical_url) + '"') : "";
    const titleKey = item.title ? encodeURIComponent('"title":"' + String(item.title).slice(0, 240) + '"') : "";
    if (!canonicalKey && !titleKey) return false;
    return !!await env.DB.prepare(
      "SELECT id FROM posts WHERE user_id=? AND status='published' AND (instr(content,?)>0 OR instr(content,?)>0) LIMIT 1"
    ).bind(admin.id, canonicalKey, titleKey).first();
  };
  const items = [];
  const seenCandidates = new Set();
  for (const item of rows) {
    const isWatch = (item.content_type || "article") !== "article" || !!item.embed_url;
    const section = isWatch ? "watch" : "pulse";
    if ((sectionMode === "watch" && !isWatch) || (sectionMode === "pulse" && isWatch)) continue;
    if (seenCandidates.has(section)) continue;
    seenCandidates.add(section);
    if (await alreadyPublished(item)) continue;
    items.push({item, section});
    if (items.length >= Math.max(1, Math.min(2, Number(maxPosts) || 2))) break;
  }
  for (const entry of items) {
    const item = entry.item;
    const snapshot = {
      section: entry.section,
      id: String(item.id || ""),
      title: String(item.title || "").slice(0, 240),
      summary: String(item.summary || "").slice(0, 1200),
      source_name: String(item.source_name || "GomoGie").slice(0, 120),
      image_url: String(item.image_url || item.thumbnail_url || "").slice(0, 2000),
      thumbnail_url: String(item.thumbnail_url || "").slice(0, 2000),
      canonical_url: String(item.canonical_url || "").slice(0, 2000),
      published_at: String(item.published_at || "").slice(0, 64),
      region_code: String(item.region_code || "").slice(0, 8),
      category: String(item.category || "").slice(0, 80),
      language: String(item.language || "").slice(0, 8),
      content_type: String(item.content_type || (entry.section === "watch" ? "video" : "article")).slice(0, 32),
      embed_url: String(item.embed_url || "").slice(0, 2000),
      video_url: String(item.video_url || "").slice(0, 2000),
      body_text: String(item.body_text || "").slice(0, 5000),
      trendScore: Number.isFinite(Number(item.trend_score)) ? Number(item.trend_score) : 0
    };
    if (!snapshot.id) continue;
    // Match the exact Share only composer format so the normal post renderer displays
    // the native Pulse/Watch card and deep-links back into GomoGie discovery.
    const encoded = encodeURIComponent(JSON.stringify(snapshot));
    const marker = "[[gomogie-discovery:" + encoded + "]]";
    // The candidate loop already checked canonical URL and headline against
    // existing posts, so different ingestion IDs cannot repost the same story.
    const id = uuid(), now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO posts (id,user_id,content,visibility,status,comments_enabled,created_at,updated_at) VALUES (?,?,?,'public','published',1,?,?)"
    ).bind(id, admin.id, marker, now, now).run();
    shared++;
  }
  return { admin: "GomoGie", shared, checked: items.length, format: "native_discovery_share" };
}

async function processAccountDeletionQueue(env) {
  const due = await env.DB.prepare(
    "SELECT user_id FROM gomogie_account_deletion_requests WHERE status='pending' AND scheduled_for<=? ORDER BY scheduled_for LIMIT 25"
  ).bind(new Date().toISOString()).all();
  let completed = 0, failed = 0;

  for (const item of due.results || []) {
    const userId = item.user_id;
    try {
      // Collect every object owned by this account before changing D1 ownership records.
      const [images, videos, messageFiles] = await Promise.all([
        env.DB.prepare("SELECT object_key FROM gomogie_media_assets WHERE owner_id=?").bind(userId).all(),
        env.DB.prepare("SELECT object_key FROM gomogie_video_assets WHERE owner_id=?").bind(userId).all(),
        env.DB.prepare("SELECT object_key FROM gomogie_message_files WHERE owner_id=?").bind(userId).all()
      ]);
      const objectKeys = [...new Set([
        ...(images.results || []),
        ...(videos.results || []),
        ...(messageFiles.results || [])
      ].map(asset => asset.object_key).filter(Boolean))];

      // Fail closed: if R2 is unavailable or any delete fails, keep D1 ownership rows
      // and the deletion request pending so the scheduled retry can safely continue.
      if (objectKeys.length && !env.MEDIA_BUCKET) throw new Error("R2_MEDIA_BUCKET_UNAVAILABLE");
      for (const key of objectKeys) await env.MEDIA_BUCKET.delete(key);

      const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
      const erasedPassword = await passwordHash(crypto.randomUUID() + crypto.randomUUID());
      const now = new Date().toISOString();

      // Remove account-authored and account-linked data explicitly. Keep the user row
      // as a non-identifiable tombstone so retained foreign keys cannot block cleanup.
      await env.DB.batch([
        env.DB.prepare("DELETE FROM posts WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM comments WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM reactions WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM follows WHERE follower_id=? OR following_id=?").bind(userId, userId),
        env.DB.prepare("DELETE FROM friend_requests WHERE requester_id=? OR recipient_id=?").bind(userId, userId),
        env.DB.prepare("DELETE FROM notifications WHERE recipient_id=? OR actor_id=?").bind(userId, userId),
        env.DB.prepare("DELETE FROM messages WHERE sender_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_message_requests WHERE requester_id=? OR recipient_id=?").bind(userId, userId),
        env.DB.prepare("DELETE FROM conversation_members WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM conversations WHERE NOT EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=conversations.id)"),
        env.DB.prepare("DELETE FROM gomogie_news_preferences WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_saved_posts WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_push_subscriptions WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_oauth_identities WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_oauth_handoffs WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_message_files WHERE owner_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_media_assets WHERE owner_id=?").bind(userId),
        env.DB.prepare("DELETE FROM gomogie_video_assets WHERE owner_id=?").bind(userId),
        env.DB.prepare("DELETE FROM community_members WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM community_events WHERE creator_id=?").bind(userId),
        env.DB.prepare("DELETE FROM community_reports WHERE reporter_id=?").bind(userId),
        env.DB.prepare("UPDATE community_reports SET reviewed_by=NULL WHERE reviewed_by=?").bind(userId),
        env.DB.prepare("DELETE FROM communities WHERE owner_id=?").bind(userId),
        env.DB.prepare("UPDATE profiles SET display_name='Deleted member',bio='',avatar_url=NULL,cover_url=NULL,website='',location='',is_private=1,updated_at=? WHERE user_id=?").bind(now, userId),
        env.DB.prepare("UPDATE users SET email=?,username=?,password_hash=?,status='deleted',session_version=session_version+1,updated_at=? WHERE id=?").bind("deleted+" + suffix + "@deleted.invalid", "deleted_" + suffix, erasedPassword, now, userId),
        env.DB.prepare("UPDATE gomogie_account_deletion_requests SET status='completed' WHERE user_id=?").bind(userId)
      ]);
      completed++;
    } catch (error) {
      failed++;
      console.error("Account deletion failed; request remains pending for retry", userId, error);
    }
  }
  return { checked: (due.results || []).length, completed, failed };
}

function pushB64(bytes){return b64url(bytes)}
function pushUnb64(value){return fromB64url(value)}
async function hkdfBits(ikm,salt,info,length){
 const key=await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
 return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,length*8));
}
async function sendWebPush(subscription,payload,env){
 if(!env.VAPID_PRIVATE_JWK||!env.VAPID_PUBLIC_KEY||!env.VAPID_SUBJECT)return false;
 const endpoint=new URL(subscription.endpoint),audience=endpoint.origin,now=Math.floor(Date.now()/1000);
 const header=pushB64(encoder.encode(JSON.stringify({typ:"JWT",alg:"ES256"})));
 const claims=pushB64(encoder.encode(JSON.stringify({aud:audience,exp:now+43200,sub:env.VAPID_SUBJECT})));
 const signingInput=header+"."+claims;
 const vapidKey=await crypto.subtle.importKey("jwk",JSON.parse(env.VAPID_PRIVATE_JWK),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},vapidKey,encoder.encode(signingInput)));
 const receiver=pushUnb64(subscription.p256dh),auth=pushUnb64(subscription.auth_secret);
 const serverPair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const serverPublic=new Uint8Array(await crypto.subtle.exportKey("raw",serverPair.publicKey));
 const receiverKey=await crypto.subtle.importKey("raw",receiver,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiverKey},serverPair.privateKey,256));
 const keyInfo=new Uint8Array([...encoder.encode("WebPush: info\0"),...receiver,...serverPublic]);
 const ikm=await hkdfBits(shared,auth,keyInfo,32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const cek=await hkdfBits(ikm,salt,encoder.encode("Content-Encoding: aes128gcm\0"),16);
 const nonce=await hkdfBits(ikm,salt,encoder.encode("Content-Encoding: nonce\0"),12);
 const plain=encoder.encode(JSON.stringify(payload));
 const record=new Uint8Array(plain.length+1);record.set(plain);record[plain.length]=2;
 const aes=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},aes,record));
 const body=new Uint8Array(16+4+1+serverPublic.length+encrypted.length),view=new DataView(body.buffer);
 body.set(salt,0);view.setUint32(16,4096);body[20]=serverPublic.length;body.set(serverPublic,21);body.set(encrypted,21+serverPublic.length);
 const response=await fetch(subscription.endpoint,{method:"POST",headers:{
  "TTL":String(Number.isInteger(payload.ttl)?Math.max(0,Math.min(payload.ttl,86400)):86400),"Urgency":["very-low","low","normal","high"].includes(payload.urgency)?payload.urgency:"normal","Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",
  "Authorization":"vapid t="+signingInput+"."+pushB64(signature)+", k="+env.VAPID_PUBLIC_KEY
 },body});
 if(response.status===404||response.status===410)return "expired";
 if(!response.ok)throw new Error("Web Push endpoint returned "+response.status);
 return true;
}
function notificationDeepLink(notification){
 const params=new URLSearchParams();params.set("gomogieNotification",notification.type||"");
 if(["message","message_request_accepted","call","call_answered","call_declined","call_missed","call_ended"].includes(notification.type))params.set("entity",notification.conversationId||notification.entityId||notification.id||"");
 else if(["new_post","reaction","comment","mention"].includes(notification.type)){params.set("post",notification.postId||notification.entityId||notification.id||"");if(notification.commentId)params.set("comment",notification.commentId);}
 else if(["follow","friend_accepted"].includes(notification.type))params.set("actor",notification.actorId||"");
 else if(notification.type==="listen_together_invite")params.set("entity",notification.entityId||"");
 else if(String(notification.type||"").startsWith("marketplace_order")){params.set("marketplace","orders");params.set("order",notification.orderId||notification.entityId||"");}
 else if(["marketplace_bid_received","marketplace_outbid","marketplace_live_bid_received","marketplace_live_outbid","marketplace_auction_won","marketplace_auction_ended","marketplace_live_auction_won","marketplace_live_auction_ended"].includes(notification.type)){params.set("marketplace",notification.marketplaceType||"auction");params.set("listing",notification.entityId||"");}
 return "./?"+params.toString();
}
async function notifyPushDevices(env,userId,notification){
 if(!env.VAPID_PRIVATE_JWK||!env.VAPID_PUBLIC_KEY||!env.VAPID_SUBJECT)return;
 const rows=await env.DB.prepare("SELECT id,endpoint,p256dh,auth_secret FROM gomogie_push_subscriptions WHERE user_id=?").bind(userId).all();
 const actor=notification.actorId?await env.DB.prepare("SELECT u.username,p.display_name FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(notification.actorId).first():null;
 const name=actor?.display_name||actor?.username||"Someone",preview=String(notification.preview||"").replace(/\\s+/g," ").trim().slice(0,110);
 const messages={
  reaction:{title:"New reaction",body:name+" reacted to your post."},
  comment:{title:notification.isReply?"New reply":"New comment",body:notification.isReply?name+" replied to your comment: "+(preview||"Open the conversation to see the reply."):name+" commented: "+(preview||"Open the post to see the comment.")},
  mention:{title:"You were mentioned",body:name+" mentioned you"+(preview?": "+preview:" in a post.")},
  follow:{title:"New follower",body:name+" started following you."},
  friend_request:{title:"Friend request",body:name+" sent you a friend request."},
  friend_accepted:{title:"Friend request accepted",body:name+" accepted your friend request."},
  new_post:{title:"New post from "+name,body:preview||"Your followed account shared a new post."},
  message:{title:"New message from "+name,body:preview||"You received a new message."},
  message_request:{title:"Message request from "+name,body:preview||"You received a message request."},
  message_request_accepted:{title:"Message request accepted",body:name+" accepted your message request."},
  call:{title:"Incoming "+(notification.mediaType==="video"?"video":"voice")+" call",body:name+" is calling you on GomoGie. Tap to open and answer."},
  conference_invite:{title:"Incoming GomoGie Conference",body:name+" invited you to a meeting. Tap Accept to join or Decline to dismiss."},
  listen_together_invite:{title:"Listen Together invitation",body:name+" invited you to listen to a playlist together on GomoGie Music."},
  call_answered:{title:"Call answered",body:name+" answered your call."},
  call_declined:{title:"Call declined",body:name+" declined your call."},
  call_missed:{title:"Missed "+(notification.mediaType==="video"?"video":"voice")+" call",body:"You missed a call from "+name+"."},
  call_ended:{title:"Call ended",body:name+" ended the call."},
  marketplace_order:{title:"Marketplace order update",body:"Your GomoGie Marketplace order has a new update. Open My orders to review it."},
  marketplace_order_accepted:{title:"Order accepted",body:"The seller accepted your order request. Message the seller to arrange payment in My Orders."},
  marketplace_order_declined:{title:"Order declined",body:"The seller declined your order request. Review the update in My Orders."},
  marketplace_order_payment_received:{title:"Payment confirmed",body:"The seller marked payment as received. Check the fulfilment update in My Orders."},
  marketplace_order_dispatched:{title:"Your item is on the way",body:"The seller marked your order as dispatched. Confirm receipt in My Orders only after it arrives."},
  marketplace_order_ready_for_collection:{title:"Item ready for collection",body:"The seller marked your order ready for collection. Confirm collection in My Orders after you collect it."},
  marketplace_order_completed:{title:"Order completed",body:"The buyer confirmed receipt. Your Marketplace order is complete."},
  marketplace_order_cancelled:{title:"Order cancelled",body:"The Marketplace order was cancelled. Review the status in My Orders."},
  marketplace_order_auction_won:{title:"You won the auction",body:"You are the highest bidder. Your order is in My Orders and payment is due within 24 hours. Contact the seller to arrange payment."},
  marketplace_order_auction_sold:{title:"Auction winner confirmed",body:"Your auction ended with a winner. An order has been created in My Orders. Contact the buyer to arrange payment."},
  marketplace_order_auction_payment_reminder:{title:"Auction payment reminder",body:"Your auction win is reserved. Arrange payment with the seller within the 24-hour window."},
  marketplace_order_auction_payment_final_reminder:{title:"Final auction payment reminder",body:"Your 24-hour payment window ends in about one hour. Contact the seller now."},
  marketplace_order_auction_payment_expired:{title:"Auction payment window expired",body:"The winner did not complete payment within 24 hours. The order has expired."},
  marketplace_order_second_chance_offer:{title:"Second-chance auction offer",body:"The original winner did not complete payment. You can accept the item at the winning bid price within 24 hours."},
  marketplace_order_second_chance_accepted:{title:"Second-chance offer accepted",body:"Your second-chance offer was accepted. Contact the seller and arrange payment within 24 hours."},
  marketplace_order_second_chance_declined:{title:"Second-chance offer declined",body:"The next bidder declined the second-chance offer."},
  marketplace_order_request:{title:"New Marketplace order",body:name+" sent you an order request. Open My orders to review it."},
  marketplace_bid_received:{title:"New Marketplace bid",body:name+" placed a bid on "+(preview||"your listing")+". Open Marketplace to review it."},
  marketplace_live_bid_received:{title:"New Live Auction bid",body:name+" placed a live bid on "+(preview||"your listing")+". Open Live Auction to review it."},
  marketplace_outbid:{title:"You have been outbid",body:name+" placed a higher bid on "+(preview||"the item")+". Place another bid if you are still interested."},
  marketplace_live_outbid:{title:"Live Auction: you have been outbid",body:name+" placed a higher live bid on "+(preview||"the item")+". Place another bid if you are still interested."},
  marketplace_auction_won:{title:"You won the auction",body:"You are the highest bidder for "+(preview||"the item")+". Contact the seller to arrange the next steps."},
  marketplace_live_auction_won:{title:"You won the Live Auction",body:"You are the highest bidder for "+(preview||"the item")+". Contact the seller to arrange the next steps."},
  marketplace_auction_ended:{title:"Your auction has ended",body:"The auction for "+(preview||"your listing")+" has ended. Review the result in Marketplace."},
  marketplace_live_auction_ended:{title:"Your Live Auction has ended",body:"The Live Auction for "+(preview||"your listing")+" has ended. Review the result in Marketplace."}
 };
 const copy=messages[notification.type]||{title:"GomoGie",body:name+" has an update for you."};
 for(const row of rows.results||[]){try{const result=await sendWebPush(row,{title:copy.title,body:copy.body,type:notification.type||"notification",callId:notification.type==="call"?(notification.callId||String(notification.id||"").replace(/^call-/,"")||null):null,conferenceId:notification.type==="conference_invite"?(notification.conferenceId||notification.groupCallId||null):null,url:notification.url||notificationDeepLink(notification),tag:notification.id||"gomogie",ttl:notification.ttl,urgency:notification.urgency,actions:["call","conference_invite"].includes(notification.type)?[{action:"answer",title:"Accept"},{action:"decline",title:"Decline"}]:[]},env);if(result==="expired")await env.DB.prepare("DELETE FROM gomogie_push_subscriptions WHERE id=?").bind(row.id).run()}catch(error){console.error("Push delivery failed",row.id,error)}}
}

function validPostMusic(input){
 if(!input||typeof input!=="object")return null;
 const stream=String(input.stream||"");
 let url;try{url=new URL(stream)}catch{return null}
 const allowedAudioHosts=new Set(["archive.org","www.archive.org","upload.wikimedia.org","mp3d.jamendo.com","cdn.freesound.org","freesound.org","www.freesound.org","freemusicarchive.org","files.freemusicarchive.org","ccmixter.org","dig.ccmixter.org","ccmixter.com"]);
 if(url.protocol!=="https:"||!allowedAudioHosts.has(url.hostname.toLowerCase()))return null;
 const rawLicense=String(input.license||"").trim().replace(/\s+/g," ").toUpperCase();
 let license="";
 if(/^(?:PUBLIC DOMAIN|PDM|CC0)(?:\s|$)/.test(rawLicense))license=rawLicense.startsWith("CC0")?"CC0":"Public domain";
 else if(/^CC BY-SA(?:\s|$)/.test(rawLicense))license=rawLicense.slice(0,80);
 else if(/^CC BY(?:\s|$)/.test(rawLicense))license=rawLicense.slice(0,80);
 if(!license)return null;
 const title=String(input.title||"").trim().slice(0,180),artist=String(input.artist||"").trim().slice(0,180);
 if(!title||!artist)return null;
 const safeAsset=value=>{try{const u=new URL(String(value||""));return u.protocol==="https:"?u.href.slice(0,500):""}catch{return ""}};
 return {id:String(input.id||"").slice(0,180),title,artist,art:safeAsset(input.art),stream:url.href,license,source:String(input.source||"").slice(0,80),sourceUrl:safeAsset(input.sourceUrl)};
}
function postMusicPayload(row){
 if(!row)return null;
 if(row.music_type==="playlist")return {type:"playlist",shareToken:row.playlist_share_token,title:row.playlist_title||row.title,artist:row.playlist_owner_username||row.artist,art:row.playlist_cover_url||row.art_url,trackCount:Number(row.playlist_track_count||0),source:"GomoGie"};
 return {type:"track",id:row.track_id,title:row.title,artist:row.artist,art:row.art_url,stream:row.stream_url,license:row.license,source:row.source,sourceUrl:row.source_url};
}
async function resolvePublicMusicPlaylist(env,shareToken){
 const token=String(shareToken||"");
 if(!/^plshare-[a-f0-9]{36}$/.test(token))return null;
 const row=await env.DB.prepare(
  "SELECT pp.user_id,pp.playlist_id,pp.share_token,mp.playlists_json,u.username FROM music_playlist_privacy pp JOIN music_playlists mp ON mp.user_id=pp.user_id JOIN music_playlist_ownership po ON po.playlist_id=pp.playlist_id AND po.owner_user_id=pp.user_id AND po.ownership_status='verified' JOIN users u ON u.id=pp.user_id AND u.status='active' WHERE pp.visibility='public' AND pp.share_token=?"
 ).bind(token).first();
 if(!row)return null;
 let playlists=[];try{playlists=JSON.parse(row.playlists_json||"[]")}catch{return null}
 const playlist=Array.isArray(playlists)?playlists.find(item=>item?.id===row.playlist_id):null;
 if(!playlist||!Array.isArray(playlist.tracks))return null;
 const cover=playlist.tracks.find(track=>typeof track?.art==="string"&&/^https:\/\//i.test(track.art))?.art||"";
 return {type:"playlist",shareToken:token,title:String(playlist.name||"Shared playlist").slice(0,80),artist:String(row.username||"member").slice(0,24),art:cover,trackCount:playlist.tracks.length};
}


async function broadcastMusicPlaylistChange(env,ownerId,reason="tracks"){
  if(!env.MESSAGE_ROOMS)return {delivered:0};
  const roomId=env.MESSAGE_ROOMS.idFromName("public-music-playlists");
  const response=await env.MESSAGE_ROOMS.get(roomId).fetch("https://message-room/broadcast",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({type:"music.playlists.changed",ownerId:String(ownerId||"").slice(0,64),reason})
  });
  if(!response.ok)throw new Error("Music playlist realtime broadcast failed: "+response.status);
  return response.json();
}
async function broadcastConversationEvent(env,conversationId,event){
  if(!env.MESSAGE_ROOMS)return {delivered:0};
  const roomId=env.MESSAGE_ROOMS.idFromName(conversationId);
  const response=await env.MESSAGE_ROOMS.get(roomId).fetch("https://message-room/broadcast",{
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({...event,conversationId})
  });
  if(!response.ok)throw new Error("Messenger realtime broadcast failed: "+response.status);
  return response.json();
}

export class GomoGieMessageRoom {
  constructor(state, env) { this.state = state; this.env = env; }
  broadcast(payload, exceptSocket = null) {
    const encoded = JSON.stringify(payload);
    let delivered = 0;
    for (const socket of this.state.getWebSockets()) {
      if (socket === exceptSocket) continue;
      try { socket.send(encoded); delivered++; }
      catch { try { socket.close(1011, "delivery_failed"); } catch {} }
    }
    return delivered;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if(url.pathname==="/listen-together/end"&&request.method==="POST"){
      const roomId=request.headers.get("x-gomogie-room-id")||"";
      if(!text(roomId,64))return new Response("Invalid room",{status:400});
      this.broadcast({type:"room.ended",roomId,at:Date.now()});
      for(const socket of this.state.getWebSockets()){try{socket.close(1000,"room_ended")}catch{}}
      await this.state.storage.delete("listen-together:state");
      return Response.json({ended:true});
    }
    if(url.pathname==="/listen-together"&&request.method==="GET"&&request.headers.get("Upgrade")?.toLowerCase()==="websocket"){
      const roomId=request.headers.get("x-gomogie-room-id")||"",userId=request.headers.get("x-gomogie-user-id")||"",hostUserId=request.headers.get("x-gomogie-host-user-id")||"",role=request.headers.get("x-gomogie-room-role")||"";
      if(!text(roomId,64)||!text(userId,64)||!text(hostUserId,64)||!["host","listener"].includes(role))return new Response("Invalid Listen Together identity",{status:401});
      const row=await this.env.DB.prepare("SELECT host_user_id,status,expires_at,playlist_id,playlist_name,tracks_json,current_track_id,current_track_index,playback_state,position_seconds,server_updated_at,revision FROM gomogie_music_listen_rooms WHERE room_id=?").bind(roomId).first();
      if(!row||row.status!=="active"||row.expires_at<=new Date().toISOString()||row.host_user_id!==hostUserId||(role==="host")!==(userId===hostUserId))return new Response("Listen Together room unavailable",{status:403});
      if(role==="listener"){
        const friend=await this.env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(hostUserId,userId,userId,hostUserId).first();
        if(!friend)return new Response("Friends only",{status:403});
      }
      let roomState=await this.state.storage.get("listen-together:state");
      if(!roomState){
        let tracks=[];try{tracks=JSON.parse(row.tracks_json||"[]")}catch{}
        roomState={roomId,hostUserId,playlistId:row.playlist_id,playlistName:row.playlist_name,tracks,currentTrackId:row.current_track_id,currentTrackIndex:Number(row.current_track_index||0),playbackState:row.playback_state,positionSeconds:Number(row.position_seconds||0),serverUpdatedAt:Number(row.server_updated_at||Date.now()),revision:Number(row.revision||1),status:"active"};
        await this.state.storage.put("listen-together:state",roomState);
      }
      const activeSockets=this.state.getWebSockets().filter(peer=>peer.deserializeAttachment()?.roomId===roomId);
      if(role==="listener"&&activeSockets.length>=50)return new Response("Listen Together room is full",{status:429});
      const profile=await this.env.DB.prepare("SELECT u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id=?").bind(userId).first();
      const participant={userId,username:profile?.username||"",displayName:profile?.displayName||"GomoGie Friend",avatarUrl:profile?.avatarUrl||"",role,status:"listening"};
      const pair=new WebSocketPair(),client=pair[0],server=pair[1];
      this.state.acceptWebSocket(server);
      server.serializeAttachment({roomId,userId,hostUserId,role,username:participant.username,displayName:participant.displayName,avatarUrl:participant.avatarUrl});
      const roomSockets=this.state.getWebSockets().filter(peer=>peer.deserializeAttachment()?.roomId===roomId);
      const participantIds=[...new Set(roomSockets.map(peer=>peer.deserializeAttachment()?.userId).filter(Boolean))];
      const placeholders=participantIds.map(()=>"?").join(",");
      const profiles=participantIds.length?await this.env.DB.prepare("SELECT u.id AS userId,u.username,COALESCE(p.display_name,u.username) AS displayName,p.avatar_url AS avatarUrl FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.id IN ("+placeholders+")").bind(...participantIds).all():{results:[]};
      const profileById=new Map((profiles.results||[]).map(item=>[item.userId,item]));
      const participants=roomSockets.map(peer=>{const item=peer.deserializeAttachment()||{},details=profileById.get(item.userId)||{};return {userId:item.userId,username:details.username||item.username||"",displayName:details.displayName||item.displayName||"GomoGie Friend",avatarUrl:details.avatarUrl||item.avatarUrl||"",role:item.role,status:"listening"}});
      const onlineCount=participants.length;
      server.send(JSON.stringify({type:"room.snapshot",room:{...roomState,onlineCount,participants},at:Date.now()}));
      this.broadcast({type:"room.listener.joined",roomId,participant,onlineCount,at:Date.now()},server);
      return new Response(null,{status:101,webSocket:client});
    }
    if (url.pathname === "/music" && request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const userId = request.headers.get("x-gomogie-user-id") || "";
      const conversationId = request.headers.get("x-gomogie-conversation-id") || "";
      if (userId !== "public-listener" || conversationId !== "public-music-playlists") return new Response("Invalid public playlist listener", { status: 401 });
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ userId, conversationId });
      server.send(JSON.stringify({ type: "realtime.ready", channel: "public-music-playlists", at: new Date().toISOString() }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if(url.pathname==="/conference/end"&&request.method==="POST"){
      const conferenceId=request.headers.get("x-gomogie-conference-id")||"";
      if(!text(conferenceId,64))return new Response("Invalid conference", {status:400});
      const payload=JSON.stringify({type:"conference.ended",conferenceId,at:new Date().toISOString()});
      const sockets=this.state.getWebSockets().filter(peer=>peer.deserializeAttachment()?.conferenceId===conferenceId);
      for(const peer of sockets){try{peer.send(payload)}catch{}}
      for(const peer of sockets){try{peer.close(1000,"conference_ended")}catch{}}
      return Response.json({ended:true,notified:sockets.length});
    }
    if(url.pathname==="/conference"&&request.method==="GET"&&request.headers.get("Upgrade")?.toLowerCase()==="websocket"){
      const userId=request.headers.get("x-gomogie-user-id")||"",conversationId=request.headers.get("x-gomogie-conversation-id")||"",conferenceId=request.headers.get("x-gomogie-conference-id")||"";
      if(!text(userId,64)||!text(conversationId,64)||!text(conferenceId,64)||conversationId!=="conference-"+conferenceId)return new Response("Invalid Conference identity",{status:401});
      const existingSockets=this.state.getWebSockets();
      const onlineBefore=new Set(existingSockets.map(peer=>peer.deserializeAttachment()).filter(item=>item?.conferenceId===conferenceId&&item.userId!==userId).map(item=>item.userId));
      const alreadyConnected=existingSockets.some(peer=>peer.deserializeAttachment()?.conferenceId===conferenceId&&peer.deserializeAttachment()?.userId===userId);
      const pair=new WebSocketPair(),client=pair[0],server=pair[1];this.state.acceptWebSocket(server);
      server.serializeAttachment({userId,conversationId,conferenceId});
      server.send(JSON.stringify({type:"realtime.ready",channel:"conference",conferenceId,at:new Date().toISOString()}));
      for(const peer of existingSockets){const attachment=peer.deserializeAttachment();if(attachment?.conferenceId===conferenceId&&attachment.userId!==userId)server.send(JSON.stringify({type:"conference.participant.online",conferenceId,userId:attachment.userId,connectionId:attachment.connectionId||null,at:new Date().toISOString()}));}
      const connectionId=uuid();server.serializeAttachment({userId,conversationId,conferenceId,connectionId});
      if(!alreadyConnected)this.broadcast({type:"conference.participant.online",conferenceId,userId,connectionId,at:new Date().toISOString()},server);
      // Drain short-lived SDP/ICE signals that arrived before this participant's socket.
      // Delete atomically before delivery so concurrent signals are not lost or replayed twice.
      const pendingKey="conference-signals:"+userId;
      try{
        const pending=await this.state.storage.transaction(async()=>{
          const queued=await this.state.storage.get(pendingKey);
          await this.state.storage.delete(pendingKey);
          return Array.isArray(queued)?queued:[];
        });
        const now=Date.now();
        for(const item of pending){
          if(!item?.event||!Number.isFinite(item.queuedAt)||now-item.queuedAt>20000)continue;
          try{server.send(JSON.stringify(item.event))}
          catch(error){console.warn("Conference queued signal delivery failed",conferenceId,userId,item.event?.type,error?.name||"send_failed")}
        }
      }catch(error){console.warn("Conference signal mailbox read failed",conferenceId,userId,error?.name||"storage_failed")}
      return new Response(null,{status:101,webSocket:client});
    }
    if (request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const userId = request.headers.get("x-gomogie-user-id") || "";
      const conversationId = request.headers.get("x-gomogie-conversation-id") || "";
      if (!text(userId, 64) || !text(conversationId, 64)) return new Response("Authenticated conversation identity required", { status: 401 });
      const pair = new WebSocketPair();
      const client = pair[0], server = pair[1];
      this.state.acceptWebSocket(server);
      server.serializeAttachment({ userId, conversationId });
      const peers = this.state.getWebSockets().filter(socket => socket !== server);
      const onlinePeers = new Set();
      for (const peer of peers) {
        const attachment = peer.deserializeAttachment();
        if (attachment?.userId && attachment.userId !== userId) onlinePeers.add(attachment.userId);
      }
      for (const peerId of onlinePeers) {
        server.send(JSON.stringify({ type: "presence.online", conversationId, userId: peerId, at: new Date().toISOString() }));
      }
      if (!peers.some(socket => socket.deserializeAttachment()?.userId === userId)) {
        this.broadcast({ type: "presence.online", conversationId, userId, at: new Date().toISOString() }, server);
      }
      server.send(JSON.stringify({ type: "realtime.ready", at: new Date().toISOString() }));
      // Group-call SDP/ICE can arrive while a participant is opening the conversation.
      // Drain the short-lived mailbox on normal conversation sockets too, so accepted
      // calls do not lose their first negotiation messages during navigation/reconnect.
      const pendingKey = "conference-signals:" + userId;
      try {
        const pending = await this.state.storage.transaction(async () => {
          const queued = await this.state.storage.get(pendingKey);
          await this.state.storage.delete(pendingKey);
          return Array.isArray(queued) ? queued : [];
        });
        const now = Date.now();
        for (const item of pending) {
          const event = item?.event;
          if (!event || !Number.isFinite(item.queuedAt) || now - item.queuedAt > 20000) continue;
          if (event.conversationId !== conversationId || event.targetUserId !== userId) continue;
          try { server.send(JSON.stringify(event)); }
          catch (error) { console.warn("Group-call queued signal delivery failed", conversationId, userId, event.callId, event.type, error?.name || "send_failed"); }
        }
      } catch (error) {
        console.warn("Group-call signal mailbox read failed", conversationId, userId, error?.name || "storage_failed");
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const event = await request.json().catch(() => null);
      const validBase=event&&text(event.conversationId,64);
      const validCreated=event?.type==="message.created"&&text(event.messageId,64)&&text(event.senderId,64);
      const validDelivered=event?.type==="message.delivered"&&text(event.recipientId,64)&&text(event.deliveredAt,40);
      const validRead=event?.type==="message.read"&&text(event.readerId,64)&&text(event.readAt,40);
      const validCallHistory=event?.type==="call.history"&&text(event.callId,64)&&["answered","declined","missed","ended"].includes(event.status);
      const validCallEnd=event?.type==="call.end"&&validBase&&text(event.callId,64)&&text(event.userId,64);
      const validGroupCallEnd=event?.type==="group.call.end"&&validBase&&text(event.callId,64)&&text(event.userId,64)&&(!event.conferenceId||text(event.conferenceId,64));
      const validConferenceStarted=event?.type==="conference.started"&&text(event.conferenceId,64)&&text(event.sourceCallId,64)&&["audio","video"].includes(event.mediaType)&&text(event.initiatorId,64);
      const validConferenceChat=event?.type==="conference.chat.message"&&text(event.conferenceId,64)&&text(event.messageId,64)&&text(event.senderId,64)&&text(event.body,4000)&&text(event.createdAt,40)&&text(event.displayName,100);
      const validMusicPlaylistChange=event?.type==="music.playlists.changed"&&text(event.ownerId,64)&&["tracks","visibility"].includes(event.reason);
      if(!(validMusicPlaylistChange||validConferenceStarted||validConferenceChat||(validBase&&(validCreated||validDelivered||validRead||validCallHistory||validCallEnd||validGroupCallEnd))))return Response.json({error:"invalid_event"},{status:400});
      const payload=validMusicPlaylistChange?{type:event.type,ownerId:event.ownerId,reason:event.reason,at:new Date().toISOString()}:validConferenceStarted?{type:event.type,conversationId:event.conversationId,conferenceId:event.conferenceId,sourceCallId:event.sourceCallId,mediaType:event.mediaType,initiatorId:event.initiatorId}:validConferenceChat?{type:event.type,conversationId:event.conversationId,conferenceId:event.conferenceId,messageId:event.messageId,senderId:event.senderId,body:event.body,createdAt:event.createdAt,displayName:event.displayName}:{type:event.type,conversationId:event.conversationId};
      for(const key of ["messageId","senderId","recipientId","readerId","createdAt","deliveredAt","readAt","callId","status","userId","conferenceId"]){
        if(event[key]!==undefined&&text(String(event[key]),160))payload[key]=String(event[key]);
      }
      const delivered=this.broadcast(payload);
      return Response.json({delivered});
    }
    return new Response("Not found", { status: 404 });
  }
  async webSocketMessage(socket, message) {
    if (typeof message !== "string") { try { socket.close(1008, "unsupported_message"); } catch {} return; }
    if (message.length > 20000) { try { socket.close(1009, "message_too_large"); } catch {} return; }
    try {
      const payload = JSON.parse(message);
      const attachment = socket.deserializeAttachment();
      if(attachment?.roomId){
        const activeRoom=await this.env.DB.prepare("SELECT status,expires_at FROM gomogie_music_listen_rooms WHERE room_id=?").bind(attachment.roomId).first();
        if(!activeRoom||activeRoom.status!=="active"||activeRoom.expires_at<=new Date().toISOString()){socket.send(JSON.stringify({type:"room.ended",roomId:attachment.roomId,at:Date.now()}));try{socket.close(1000,"room_expired")}catch{}return}
        if(payload?.type==="ping"){if(attachment.role==="listener"){const friend=await this.env.DB.prepare("SELECT 1 AS ok FROM friend_requests WHERE status='accepted' AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) LIMIT 1").bind(attachment.hostUserId,attachment.userId,attachment.userId,attachment.hostUserId).first();if(!friend){socket.send(JSON.stringify({type:"room.error",code:"listen_together_friends_only"}));try{socket.close(1008,"friendship_revoked")}catch{}return}}socket.send(JSON.stringify({type:"pong",at:Date.now()}));return}
        if(attachment.role!=="host"||attachment.userId!==attachment.hostUserId){
          socket.send(JSON.stringify({type:"room.error",code:"listen_together_host_only",message:"Only the host can control music."}));return;
        }
        const state=await this.state.storage.get("listen-together:state");
        if(!state||state.status!=="active"){socket.send(JSON.stringify({type:"room.error",code:"room_ended"}));return}
        const tracks=Array.isArray(state.tracks)?state.tracks:[];
        const currentDuration=Math.max(0,Number(tracks[state.currentTrackIndex]?.duration||0));
        const command=payload?.type;
        if(!["playback.play","playback.pause","playback.seek","playback.next","playback.previous","playback.selectTrack"].includes(command)){socket.send(JSON.stringify({type:"room.error",code:"invalid_playback_command"}));return}
        if(command==="playback.play")state.playbackState="playing";
        if(command==="playback.pause"){state.playbackState="paused";const position=Number(payload.positionSeconds);if(Number.isFinite(position)&&position>=0)state.positionSeconds=Math.min(currentDuration||86400,position)}
        if(command==="playback.seek"){
          const position=Number(payload.positionSeconds);
          if(!Number.isFinite(position)||position<0){socket.send(JSON.stringify({type:"room.error",code:"invalid_position"}));return}
          state.positionSeconds=Math.min(currentDuration||86400,position);
        }
        if(command==="playback.selectTrack"){
          const index=tracks.findIndex(track=>track.id===payload.trackId);
          if(index<0){socket.send(JSON.stringify({type:"room.error",code:"track_not_in_room_queue"}));return}
          state.currentTrackIndex=index;state.currentTrackId=tracks[index].id;state.positionSeconds=0;
        }
        if(command==="playback.next"||command==="playback.previous"){
          let index=Number(state.currentTrackIndex||0)+(command==="playback.next"?1:-1);
          if(command==="playback.previous"&&Number(state.positionSeconds||0)>3){state.positionSeconds=0;index=state.currentTrackIndex}
          else index=Math.max(0,Math.min(tracks.length-1,index));
          if(!tracks[index]){socket.send(JSON.stringify({type:"room.error",code:"track_not_in_room_queue"}));return}
          state.currentTrackIndex=index;state.currentTrackId=tracks[index].id;state.positionSeconds=0;
        }
        state.serverUpdatedAt=Date.now();state.revision=Number(state.revision||0)+1;
        await this.state.storage.put("listen-together:state",state);
        await this.env.DB.prepare("UPDATE gomogie_music_listen_rooms SET current_track_id=?,current_track_index=?,playback_state=?,position_seconds=?,server_updated_at=?,revision=?,updated_at=? WHERE room_id=? AND host_user_id=? AND status='active'").bind(state.currentTrackId,state.currentTrackIndex,state.playbackState,state.positionSeconds,state.serverUpdatedAt,state.revision,new Date().toISOString(),attachment.roomId,attachment.hostUserId).run();
        this.broadcast({type:"room.state",room:state,command,at:state.serverUpdatedAt});
        return;
      }
      if (payload?.type === "ping") {
        socket.send(JSON.stringify({ type: "pong", at: new Date().toISOString() }));
        return;
      }
      if (payload?.type === "typing.start" || payload?.type === "typing.stop") {
        if (!attachment?.userId || !attachment?.conversationId) { socket.close(1008, "client_messages_not_supported"); return; }
        this.broadcast({ type: payload.type, conversationId: attachment.conversationId, userId: attachment.userId, at: new Date().toISOString() }, socket);
        return;
      }
      if (attachment?.conferenceId && !String(payload?.type || "").startsWith("group.call.")) { socket.close(1008, "conference_signal_required"); return; }
      if (!["call.offer", "call.answer", "call.ice", "call.end", "call.reject", "call.busy", "group.call.invite", "group.call.offer", "group.call.answer", "group.call.ice", "group.call.join", "group.call.leave", "group.call.end"].includes(payload?.type)) { socket.close(1008, "client_messages_not_supported"); return; }
      if (!attachment?.userId || !attachment?.conversationId) { socket.close(1008, "unauthenticated_socket"); return; }
      // A Conference socket is bound to exactly one conference; reject cross-session signals.
      if (attachment.conferenceId && payload?.callId !== attachment.conferenceId) { socket.close(1008, "conference_call_mismatch"); return; }
      const callId = typeof payload?.callId === "string" && /^[a-z0-9-]{16,64}$/i.test(payload.callId);
      const validSdp = value => typeof value === "string" && value.length <= 12000 && value.includes("v=0");
      const validOffer = payload?.type === "call.offer" && callId && ["audio", "video"].includes(payload.mediaType) && validSdp(payload.sdp);
      const validAnswer = payload?.type === "call.answer" && callId && validSdp(payload.sdp);
      const validCandidate = payload?.type === "call.ice" && callId && payload.candidate && typeof payload.candidate.candidate === "string" && payload.candidate.candidate.length <= 4000;
      const validEnd = ["call.end", "call.reject", "call.busy"].includes(payload?.type) && callId;
      const groupType = typeof payload?.type === "string" && payload.type.startsWith("group.call.");
      const groupTarget = text(payload?.targetUserId, 64) && text(payload?.peerUserId, 64) && payload.targetUserId !== attachment?.userId;
      const validGroupOffer = payload?.type === "group.call.offer" && callId && groupTarget && ["audio", "video"].includes(payload.mediaType) && validSdp(payload.sdp);
      const validGroupAnswer = payload?.type === "group.call.answer" && callId && groupTarget && validSdp(payload.sdp);
      const validGroupCandidate = payload?.type === "group.call.ice" && callId && groupTarget && payload.candidate && typeof payload.candidate.candidate === "string" && payload.candidate.candidate.length <= 4000;
      const validGroupInvite = payload?.type === "group.call.invite" && callId && groupTarget && ["audio", "video"].includes(payload.mediaType);
      const validGroupState = ["group.call.join", "group.call.leave", "group.call.end"].includes(payload?.type) && callId && groupTarget;
      if (!(validOffer || validAnswer || validCandidate || validEnd || validGroupOffer || validGroupAnswer || validGroupCandidate || validGroupInvite || validGroupState)) { socket.close(1008, "invalid_call_signal"); return; }
      const event = { type: payload.type, conversationId: attachment.conversationId, userId: attachment.userId, callId: payload.callId };
      if(attachment.conferenceId)event.conferenceId=attachment.conferenceId;
      if (validOffer) { event.mediaType = payload.mediaType; event.sdp = payload.sdp; }
      if (validAnswer) event.sdp = payload.sdp;
      if (groupType) { event.targetUserId = payload.targetUserId; event.peerUserId = payload.peerUserId; }
      if (validGroupInvite) event.mediaType = payload.mediaType;
      if (validGroupOffer) { event.mediaType = payload.mediaType; event.sdp = payload.sdp; }
      if (validGroupAnswer) event.sdp = payload.sdp;
      if (validGroupCandidate) {
        event.candidate = { candidate: payload.candidate.candidate, sdpMid: typeof payload.candidate.sdpMid === "string" ? payload.candidate.sdpMid.slice(0, 256) : null, sdpMLineIndex: Number.isInteger(payload.candidate.sdpMLineIndex) ? payload.candidate.sdpMLineIndex : null, usernameFragment: typeof payload.candidate.usernameFragment === "string" ? payload.candidate.usernameFragment.slice(0, 256) : null };
      }
      if (validCandidate) {
        event.candidate = {
          candidate: payload.candidate.candidate,
          sdpMid: typeof payload.candidate.sdpMid === "string" ? payload.candidate.sdpMid.slice(0, 256) : null,
          sdpMLineIndex: Number.isInteger(payload.candidate.sdpMLineIndex) ? payload.candidate.sdpMLineIndex : null,
          usernameFragment: typeof payload.candidate.usernameFragment === "string" ? payload.candidate.usernameFragment.slice(0, 256) : null
        };
      }
      if (groupType) {
        const signalType = payload.type;
        const callRow = await this.env.DB?.prepare(
          "SELECT initiator_id,status FROM gomogie_group_calls WHERE call_id=? AND conversation_id=?"
        ).bind(payload.callId, attachment.conversationId).first();
        const senderRow = await this.env.DB?.prepare(
          "SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?"
        ).bind(payload.callId, attachment.userId).first();
        const targetRow = await this.env.DB?.prepare(
          "SELECT status FROM gomogie_group_call_participants WHERE call_id=? AND user_id=?"
        ).bind(payload.callId, payload.targetUserId).first();
        const stateSignal = signalType === "group.call.leave" || signalType === "group.call.end";
        const validCallState = callRow && (callRow.status === "active" ||
          (signalType === "group.call.end" && callRow.status === "ended"));
        const validParticipants = !!senderRow && !!targetRow;
        const validSignalRole = signalType === "group.call.invite"
          ? callRow?.initiator_id === attachment.userId && senderRow?.status === "joined" && targetRow?.status === "invited"
          : ["group.call.offer", "group.call.answer", "group.call.ice", "group.call.join"].includes(signalType)
            ? senderRow?.status === "joined" && targetRow?.status === "joined"
            : signalType === "group.call.leave"
              ? ["joined", "left"].includes(senderRow?.status) && ["joined", "ended"].includes(targetRow?.status)
              : signalType === "group.call.end"
                ? callRow?.initiator_id === attachment.userId
                : false;
        if (!validCallState || !validParticipants || !validSignalRole || (!stateSignal && callRow.status !== "active")) {
          try { socket.close(1008, "group_call_not_authorized"); } catch {}
          return;
        }
        let delivered=0;
        for (const peer of this.state.getWebSockets()) {
          if (peer === socket) continue;
          const peerAttachment = peer.deserializeAttachment();
          if (peerAttachment?.conversationId !== attachment.conversationId || peerAttachment?.userId !== payload.targetUserId) continue;
          try { peer.send(JSON.stringify(event)); delivered++; }
          catch { try { peer.close(1011, "delivery_failed"); } catch {} }
        }
        // Durable Objects do not retain messages for sockets that have not connected yet.
        // Preserve only short-lived SDP/ICE negotiation messages; roster/state events are
        // deliberately not queued because they are refreshed from the authoritative API.
        if(delivered===0&&["group.call.offer","group.call.answer","group.call.ice"].includes(signalType)){
          const pendingKey="conference-signals:"+payload.targetUserId;
          const now=Date.now();
          try{
            await this.state.storage.transaction(async()=>{
              const queued=await this.state.storage.get(pendingKey);
              let pending=Array.isArray(queued)?queued.filter(item=>item?.event&&Number.isFinite(item.queuedAt)&&now-item.queuedAt<=20000):[];
              // A newer SDP description supersedes older queued negotiation from this sender.
              if(signalType==="group.call.offer"||signalType==="group.call.answer"){
                pending=pending.filter(item=>item.event?.userId!==attachment.userId);
              }
              pending.push({queuedAt:now,event});
              await this.state.storage.put(pendingKey,pending.slice(-96));
            });
            console.info("Conference signaling queued for offline participant",payload.callId,attachment.userId,payload.targetUserId,signalType);
          }catch(error){console.warn("Conference signaling mailbox write failed",payload.callId,payload.targetUserId,signalType,error?.name||"storage_failed")}
        }
      } else this.broadcast(event, socket);
    } catch { try { socket.close(1008, "invalid_message"); } catch {} }
  }
  webSocketClose(socket) {
    const attachment = socket.deserializeAttachment();
    if(attachment?.roomId){const peers=this.state.getWebSockets().filter(peer=>peer!==socket&&peer.deserializeAttachment()?.roomId===attachment.roomId);const sameUser=peers.some(peer=>peer.deserializeAttachment()?.userId===attachment.userId);if(!sameUser)this.broadcast({type:"room.listener.left",roomId:attachment.roomId,userId:attachment.userId,participant:{userId:attachment.userId,username:attachment.username||"",displayName:attachment.displayName||"GomoGie Friend",avatarUrl:attachment.avatarUrl||"",role:attachment.role,status:"left"},onlineCount:peers.length,at:Date.now()});return;}
    if (!attachment?.userId || !attachment?.conversationId) return;
    const peers = this.state.getWebSockets().filter(peer => peer !== socket);
    const sameUserStillConnected=peers.some(peer=>{
      const other=peer.deserializeAttachment();
      return other?.userId===attachment.userId&&other?.conversationId===attachment.conversationId;
    });
    if(attachment.conferenceId){
      if(!sameUserStillConnected)this.broadcast({type:"conference.participant.offline",conferenceId:attachment.conferenceId,userId:attachment.userId,connectionId:attachment.connectionId||null,at:new Date().toISOString()});
      return;
    }
    if (!sameUserStillConnected) {
      this.broadcast({ type: "presence.offline", conversationId: attachment.conversationId, userId: attachment.userId, at: new Date().toISOString() });
      this.broadcast({ type: "typing.stop", conversationId: attachment.conversationId, userId: attachment.userId, at: new Date().toISOString() });
    }
  }
  webSocketError(socket) { try { socket.close(1011, "socket_error"); } catch {} }
}

async function processMarketplaceAuctionClosures(env){
 const now=new Date().toISOString(),deadline=new Date(Date.now()+24*60*60*1000).toISOString();
 const expired=await env.DB.prepare("SELECT l.id,l.seller_id,l.title,l.listing_type,(SELECT b.id FROM gomogie_marketplace_bids b WHERE b.listing_id=l.id ORDER BY b.amount_sen DESC,b.created_at ASC,b.id ASC LIMIT 1) winner_bid_id,(SELECT b.bidder_id FROM gomogie_marketplace_bids b WHERE b.listing_id=l.id ORDER BY b.amount_sen DESC,b.created_at ASC,b.id ASC LIMIT 1) winner_id,(SELECT b.amount_sen FROM gomogie_marketplace_bids b WHERE b.listing_id=l.id ORDER BY b.amount_sen DESC,b.created_at ASC,b.id ASC LIMIT 1) winner_amount FROM gomogie_marketplace_listings l WHERE l.status='active' AND l.listing_type IN ('auction','live') AND l.ends_at IS NOT NULL AND l.ends_at<=?").bind(now).all();
 let processed=0,winners=0;
 for(const listing of expired.results||[]){
  const orderId=uuid();
  const batch=await env.DB.batch([
   env.DB.prepare("UPDATE gomogie_marketplace_listings SET status='ended',updated_at=?,auction_result_notified_at=? WHERE id=? AND status='active' AND auction_result_notified_at IS NULL AND ends_at<=?").bind(now,now,listing.id,now),
   env.DB.prepare("INSERT INTO gomogie_marketplace_orders(id,listing_id,buyer_id,seller_id,quantity,unit_price_sen,status,created_at,updated_at,payment_status,order_source,payment_deadline_at) SELECT ?,?,?,?,1,?,'accepted',?,?,'not_started','auction_winner',? WHERE ?<>'' AND EXISTS(SELECT 1 FROM gomogie_marketplace_listings WHERE id=? AND status='ended' AND auction_result_notified_at=?) AND NOT EXISTS(SELECT 1 FROM gomogie_marketplace_orders WHERE listing_id=? AND order_source='auction_winner')").bind(orderId,listing.id,listing.winner_id||"",listing.seller_id,Number(listing.winner_amount||0),now,now,deadline,listing.winner_id,listing.id,now,listing.id)
  ]);
  if(!Number(batch?.[0]?.meta?.changes||0))continue;
  processed++;
  const preview=String(listing.title||"Marketplace item").slice(0,100),live=listing.listing_type==="live";
  const sellerType=live?"marketplace_live_auction_ended":"marketplace_auction_ended";
  try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),listing.seller_id,listing.seller_id,sellerType,listing.id,now).run()}catch(error){console.warn("Marketplace auction-ended inbox notification deferred",listing.id,error)}
  try{await notifyPushDevices(env,listing.seller_id,{type:sellerType,entityId:listing.id,preview,marketplaceType:live?"live":"auction",url:"./?gomogieNotification="+sellerType+"&marketplace="+(live?"live":"auction")+"&listing="+encodeURIComponent(listing.id),id:"marketplace-"+listing.id+"-auction-ended"})}catch(error){console.error("Marketplace auction-ended push failed",listing.id,error)}
  if(listing.winner_id&&Number(batch?.[1]?.meta?.changes||0)){
   winners++;
   const winnerType="marketplace_order_auction_won";
   try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),listing.winner_id,listing.seller_id,winnerType,orderId,now).run()}catch(error){console.warn("Marketplace auction winner inbox notification deferred",listing.id,error)}
   try{await notifyPushDevices(env,listing.winner_id,{type:winnerType,actorId:listing.seller_id,orderId,entityId:orderId,preview,ttl:86400,urgency:"high",url:"./?gomogieNotification="+winnerType+"&marketplace=orders&order="+encodeURIComponent(orderId),id:"marketplace-"+listing.id+"-auction-winner-order"})}catch(error){console.error("Marketplace auction winner push failed",listing.id,error)}
   try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),listing.seller_id,listing.winner_id,"marketplace_order_auction_sold",orderId,now).run()}catch(error){console.warn("Marketplace seller auction order notification deferred",listing.id,error)}
   try{await notifyPushDevices(env,listing.seller_id,{type:"marketplace_order_auction_sold",actorId:listing.winner_id,orderId,entityId:orderId,preview,url:"./?gomogieNotification=marketplace_order_auction_sold&marketplace=orders&order="+encodeURIComponent(orderId),id:"marketplace-"+listing.id+"-auction-seller-order"})}catch(error){console.error("Marketplace seller auction order push failed",listing.id,error)}
  }
 }
 return {processed,winners,checked:(expired.results||[]).length};
}

async function processMarketplaceAuctionPaymentReminders(env){
 const nowDate=new Date(),now=nowDate.toISOString(),oneHour=new Date(nowDate.getTime()+60*60*1000).toISOString();
 const rows=await env.DB.prepare("SELECT o.id,o.listing_id,o.buyer_id,o.seller_id,o.payment_deadline_at,o.payment_reminder_12h_at,o.payment_reminder_final_at,l.title FROM gomogie_marketplace_orders o JOIN gomogie_marketplace_listings l ON l.id=o.listing_id WHERE o.order_source IN ('auction_winner','auction_second_chance') AND o.status='accepted' AND o.payment_status='not_started' AND o.payment_deadline_at IS NOT NULL AND o.payment_deadline_at>? AND (o.payment_reminder_12h_at IS NULL OR (o.payment_reminder_final_at IS NULL AND o.payment_deadline_at<=?))").bind(now,oneHour).all();
 let reminders=0,expired=0,offers=0;
 for(const order of rows.results||[]){
  const finalDue=String(order.payment_deadline_at)<=oneHour;
  const twelveDue=!order.payment_reminder_12h_at&&Date.parse(order.payment_deadline_at)-nowDate.getTime()<=12*60*60*1000;
  if(finalDue||twelveDue){
   const column=finalDue?"payment_reminder_final_at":"payment_reminder_12h_at";
   const changed=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET "+column+"=? WHERE id=? AND status='accepted' AND payment_status='not_started' AND "+column+" IS NULL").bind(now,order.id).run();
   if(Number(changed.meta?.changes||0)){
    reminders++;
    const type=finalDue?"marketplace_order_auction_payment_final_reminder":"marketplace_order_auction_payment_reminder";
    const body=finalDue?"Your 24-hour payment window ends in about one hour. Contact the seller now.":"Your auction win is reserved for you. Please contact the seller and arrange payment within 24 hours of winning.";
    try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),order.buyer_id,order.seller_id,type,order.id,now).run()}catch(error){console.warn("Marketplace payment reminder inbox deferred",order.id,error)}
    try{await notifyPushDevices(env,order.buyer_id,{type,actorId:order.seller_id,orderId:order.id,entityId:order.id,preview:order.title,urgency:"high",url:"./?gomogieNotification="+type+"&marketplace=orders&order="+encodeURIComponent(order.id),id:"marketplace-"+order.id+"-"+column})}catch(error){console.error("Marketplace payment reminder push failed",order.id,error)}
   }
  }
 }
 const due=await env.DB.prepare("SELECT o.id,o.listing_id,o.buyer_id,o.seller_id,o.unit_price_sen,l.title,l.listing_type,(SELECT b.bidder_id FROM gomogie_marketplace_bids b WHERE b.listing_id=o.listing_id AND b.bidder_id<>o.buyer_id ORDER BY b.amount_sen DESC,b.created_at ASC,b.id ASC LIMIT 1) second_bidder_id FROM gomogie_marketplace_orders o JOIN gomogie_marketplace_listings l ON l.id=o.listing_id WHERE o.order_source='auction_winner' AND o.status='accepted' AND o.payment_status='not_started' AND o.payment_deadline_at IS NOT NULL AND o.payment_deadline_at<=?").bind(now).all();
 for(const order of due.results||[]){
  const offerId=uuid(),offerDeadline=new Date(nowDate.getTime()+24*60*60*1000).toISOString();
  const updated=await env.DB.prepare("UPDATE gomogie_marketplace_orders SET status='cancelled',cancellation_reason='payment_expired',payment_expired_at=?,updated_at=? WHERE id=? AND order_source='auction_winner' AND status='accepted' AND payment_status='not_started' AND payment_deadline_at<=?").bind(now,now,order.id,now).run();
  if(!Number(updated.meta?.changes||0))continue;
  expired++;
  for(const recipientId of [order.buyer_id,order.seller_id]){
   const type="marketplace_order_auction_payment_expired";
   try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),recipientId,recipientId===order.buyer_id?order.seller_id:order.buyer_id,type,order.id,now).run()}catch(error){console.warn("Marketplace payment-expired inbox deferred",order.id,error)}
   try{await notifyPushDevices(env,recipientId,{type,orderId:order.id,entityId:order.id,preview:order.title,url:"./?gomogieNotification="+type+"&marketplace=orders&order="+encodeURIComponent(order.id),id:"marketplace-"+order.id+"-payment-expired-"+recipientId})}catch(error){console.error("Marketplace payment-expired push failed",order.id,error)}
  }
  if(order.second_bidder_id&&order.second_bidder_id!==order.buyer_id){
   const inserted=await env.DB.prepare("INSERT OR IGNORE INTO gomogie_marketplace_auction_offers(id,listing_id,buyer_id,seller_id,offer_price_sen,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,'pending',?,?,?)").bind(offerId,order.listing_id,order.second_bidder_id,order.seller_id,Number(order.unit_price_sen),offerDeadline,now,now).run();
   if(Number(inserted.meta?.changes||0)){
    offers++;
    const type="marketplace_order_second_chance_offer";
    try{await env.DB.prepare("INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)").bind(uuid(),order.second_bidder_id,order.seller_id,type,offerId,now).run()}catch(error){console.warn("Marketplace second-chance inbox deferred",offerId,error)}
    try{await notifyPushDevices(env,order.second_bidder_id,{type,actorId:order.seller_id,entityId:offerId,preview:order.title,ttl:86400,urgency:"high",url:"./?gomogieNotification="+type+"&marketplace=orders&offer="+encodeURIComponent(offerId),id:"marketplace-auction-offer-"+offerId})}catch(error){console.error("Marketplace second-chance push failed",offerId,error)}
   }
  }
 }
 const stale=await env.DB.prepare("UPDATE gomogie_marketplace_auction_offers SET status='expired',updated_at=? WHERE status='pending' AND expires_at<=?").bind(now,now).run();
 return {reminders,expired,offers,offersExpired:Number(stale.meta?.changes||0)};
}

export default {
  async scheduled(controller, env, ctx) { ctx.waitUntil((async()=>{try{const auctions=await processMarketplaceAuctionClosures(env);console.log("GomoGie marketplace auction closures",auctions)}catch(error){console.error("GomoGie marketplace auction closure failed",error)}try{const reminders=await processMarketplaceAuctionPaymentReminders(env);console.log("GomoGie marketplace auction payment reminders",reminders)}catch(error){console.error("GomoGie marketplace auction payment reminder processing failed",error)}if(controller.cron==="* * * * *"){try{const autoPosts=await runAdminAutoPost(env);if(autoPosts.shared)console.log("GomoGie scheduled admin discovery posts",JSON.stringify(autoPosts))}catch(error){console.error("GomoGie scheduled admin discovery publishing failed",error)}return}try{const sync=await syncNewsFeeds(env);console.log("GomoGie scheduled news sync",JSON.stringify(sync))}catch(error){console.error("GomoGie news sync failed",error)}try{const images=await hydrateRecentNewsImages(env,12);console.log("GomoGie scheduled news image hydration",images)}catch(error){console.error("GomoGie news image hydration failed",error)}try{const deletions=await processAccountDeletionQueue(env);console.log("GomoGie account deletion processing",deletions)}catch(error){console.error("GomoGie account deletion processing failed",error)}/* Stories do not expire. They remain until the owner deletes them. */})()); },
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    if (request.method === "OPTIONS") {
      if (!Object.keys(headers).length) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers });
    }
    try {
      const requestUrl = new URL(request.url);
      const isPublicFeed = false; // Always read feed from D1 so account status changes take effect immediately.
      const isPublicNews = request.method === "GET" && requestUrl.pathname === "/v1/news" &&
        requestUrl.searchParams.get("mode") !== "videos" && !request.headers.get("Authorization");
      const cacheable = isPublicFeed || isPublicNews;
      const cacheKey = cacheable ? new Request(requestUrl.toString(), { method: "GET" }) : null;
      if (cacheable) {
        const cached = await caches.default.match(cacheKey);
        if (cached) {
          const cachedHeaders = new Headers(cached.headers);
          cachedHeaders.set("x-gomogie-edge-cache", "HIT");
          for (const [key, value] of Object.entries(headers)) cachedHeaders.set(key, value);
          cachedHeaders.set("x-content-type-options", "nosniff");
          cachedHeaders.set("referrer-policy", "no-referrer");
          cachedHeaders.set("x-frame-options", "DENY");
          cachedHeaders.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
          return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers: cachedHeaders });
        }
      }
      const response = await route(request, env);
      if (cacheable && response.ok) {
        const cacheHeaders = new Headers(response.headers);
        cacheHeaders.set("cache-control", isPublicFeed ? "public, max-age=30" : "public, max-age=120");
        const cacheResponse = new Response(response.clone().body, {
          status: response.status, statusText: response.statusText, headers: cacheHeaders
        });
        await caches.default.put(cacheKey, cacheResponse);
      }
      const resultHeaders = new Headers(response.headers);
      if (cacheable) resultHeaders.set("x-gomogie-edge-cache", "MISS");
      for (const [key, value] of Object.entries(headers)) resultHeaders.set(key, value);
      resultHeaders.set("x-content-type-options", "nosniff");
      resultHeaders.set("referrer-policy", "no-referrer");
      resultHeaders.set("x-frame-options", "DENY");
      resultHeaders.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
      // Preserve Cloudflare WebSocket upgrade responses. Re-wrapping a 101 response
      // without its webSocket endpoint strips the upgrade and forces every client
      // into an endless reconnect loop.
      if (response.webSocket) {
        return new Response(null, { status: 101, webSocket: response.webSocket, headers: resultHeaders });
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: resultHeaders });
    } catch (error) {
      const requestId = crypto.randomUUID();
      console.error("GomoGie API error", { requestId, method: request.method, path: new URL(request.url).pathname, error });
      const detail = String(error?.message || "");
      if (/D1's free tier daily row read limit/i.test(detail)) {
        return json({ error: "d1_daily_read_limit", message: "The daily database read limit has been reached. Your data is safe; reads will resume when the limit resets at 00:00 UTC." }, 503, {
          "retry-after": "3600"
        });
      }
      if (/D1's free tier daily row write limit/i.test(detail)) {
        return json({ error: "d1_daily_write_limit", message: "The daily database write limit has been reached. Your data is safe; writes will resume when the limit resets at 00:00 UTC." }, 503, {
          "retry-after": "3600"
        });
      }
      return json({ error: "internal_error", message: "Server error. Please try again.", requestId }, 500, {
        ...headers,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY"
      });
    }
  }
};

// Saved posts are account-scoped in D1; no browser-local persistence is used.
