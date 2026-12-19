const LANGS = ["ko","ar","bn","de","en","es","fa","fr","hi","hu","id","it","ja","ms","nl","pl","pt","ru","sv","sw","ta","th","tl","tr","uk","ur","uz","vi","zh","zht"];

const PAGE_LABELS = {
  home: "IGDC Global Platform",
  networkhub: "IGDC Global Network Hub",
  distributionhub: "IGDC Global Distribution Hub",
  socialnetwork: "IGDC Global Social Network",
  mediahub: "IGDC Global Media Hub",
  tour: "IGDC Global Travel & Tour",
  donation: "IGDC Global Donation"
};

const PAGE_DESCRIPTIONS = {
  home: "IGDC Global Platform connects global distribution, content, social networks, media and regional services in one multilingual platform.",
  networkhub: "IGDC Global Network Hub connects global market, network and commerce discovery services.",
  distributionhub: "IGDC Global Distribution Hub connects products, suppliers, regions and global distribution opportunities.",
  socialnetwork: "IGDC Global Social Network connects selected creators, social content and global audiences.",
  mediahub: "IGDC Global Media Hub connects video, audio and media content discovery across regions and languages.",
  tour: "IGDC Global Travel & Tour connects travel, tourism, accommodation and regional discovery.",
  donation: "IGDC Global Donation provides global donation and support information within the IGDC platform."
};

// Existing reviewed localized platform guide descriptions; use only for the matching front families.
const LOCAL_PLATFORM_DESCRIPTIONS = {
  "ar": "منصة IGDC العالمية هي بوابة معلومات للمنتجات والتوزيع تربط الزوار بالمنتجات المنشورة وجهات البيع في أسواق مختلفة.",
  "bn": "IGDC Global Platform বিভিন্ন দেশের প্রকাশিত পণ্য ও বিক্রেতার তথ্য খুঁজে পেতে সহায়তা করে এমন একটি বৈশ্বিক বিতরণ তথ্যকেন্দ্র।",
  "de": "IGDC Global Platform ist eine internationale Informationsplattform, die veröffentlichte Produkte und Informationen zu Anbietern und Vertriebswegen verbindet.",
  "en": "IGDC Global Platform is a multilingual product discovery and distribution information hub connecting published product listings with verified seller destinations.",
  "es": "IGDC Global Platform es un centro internacional de información sobre distribución que conecta productos publicados con información de vendedores y fabricantes.",
  "fa": "IGDC Global Platform یک مرکز اطلاعات توزیع جهانی است که محصولات منتشرشده را به اطلاعات تولیدکنندگان و فروشندگان متصل می‌کند.",
  "fr": "IGDC Global Platform est un portail d’information sur la distribution mondiale reliant les produits publiés aux informations sur les fabricants et vendeurs.",
  "hi": "IGDC Global Platform एक वैश्विक वितरण सूचना केंद्र है जो प्रकाशित उत्पादों को निर्माताओं और विक्रेताओं की जानकारी से जोड़ता है।",
  "hu": "Az IGDC Global Platform nemzetközi forgalmazási információs központ, amely nyilvános termékeket köt össze gyártói és eladói információkkal.",
  "id": "IGDC Global Platform adalah pusat informasi distribusi global yang menghubungkan produk yang telah dipublikasikan dengan informasi produsen dan penjual.",
  "it": "IGDC Global Platform è un centro informativo sulla distribuzione globale che collega i prodotti pubblicati alle informazioni su produttori e venditori.",
  "ja": "IGDC Global Platformは、公開済みの商品と製造元・販売者の情報を結ぶ、世界の流通情報ハブです。",
  "ms": "IGDC Global Platform ialah hab maklumat pengedaran global yang menghubungkan produk diterbitkan dengan maklumat pengilang dan penjual.",
  "nl": "IGDC Global Platform is een wereldwijd informatieplatform voor distributie dat gepubliceerde producten koppelt aan informatie over fabrikanten en verkopers.",
  "pl": "IGDC Global Platform to międzynarodowe centrum informacji o dystrybucji, łączące opublikowane produkty z informacjami o producentach i sprzedawcach.",
  "pt": "IGDC Global Platform é um centro de informações de distribuição global que conecta produtos publicados a informações de fabricantes e vendedores.",
  "ru": "IGDC Global Platform — международный информационный центр дистрибуции, связывающий опубликованные товары со сведениями о производителях и продавцах.",
  "sv": "IGDC Global Platform är en internationell informationshubb för distribution som kopplar publicerade produkter till information om tillverkare och säljare.",
  "sw": "IGDC Global Platform ni kituo cha taarifa za usambazaji duniani kinachounganisha bidhaa zilizochapishwa na taarifa za watengenezaji na wauzaji.",
  "ta": "IGDC Global Platform என்பது வெளியிடப்பட்ட பொருட்களையும் உற்பத்தியாளர் மற்றும் விற்பனையாளர் தகவல்களையும் இணைக்கும் உலகளாவிய விநியோகத் தகவல் மையமாகும்.",
  "th": "IGDC Global Platform เป็นศูนย์กลางข้อมูลการจัดจำหน่ายทั่วโลกที่เชื่อมโยงสินค้าที่เผยแพร่กับข้อมูลผู้ผลิตและผู้ขาย",
  "tl": "Ang IGDC Global Platform ay pandaigdigang sentro ng impormasyon sa distribusyon na nag-uugnay ng mga nailathalang produkto sa impormasyon ng mga tagagawa at nagbebenta.",
  "tr": "IGDC Global Platform, yayımlanmış ürünleri üretici ve satıcı bilgileriyle buluşturan küresel bir dağıtım bilgi merkezidir.",
  "uk": "IGDC Global Platform — це міжнародний інформаційний центр дистрибуції, що поєднує опубліковані товари з інформацією про виробників і продавців.",
  "ur": "IGDC Global Platform عالمی تقسیم کی معلومات کا مرکز ہے جو شائع شدہ مصنوعات کو مینوفیکچررز اور فروخت کنندگان کی معلومات سے جوڑتا ہے۔",
  "uz": "IGDC Global Platform — e’lon qilingan mahsulotlarni ishlab chiqaruvchi va sotuvchilar haqidagi ma’lumotlar bilan bog‘lovchi xalqaro distribyutsiya axborot markazi.",
  "vi": "IGDC Global Platform là trung tâm thông tin phân phối toàn cầu, kết nối sản phẩm đã công bố với thông tin về nhà sản xuất và người bán.",
  "zh": "IGDC Global Platform 提供全球商品搜索、制造商及销售商信息与公开商品链接。按商品名称、品牌、型号探索 IGDC 已公开的商品。",
  "zht": "IGDC Global Platform 提供全球商品搜尋、製造商與銷售商資訊及已公開商品連結，可依商品名稱、品牌、型號查詢。",
  "ko": "IGDC Global Platform(IGDC 글로벌 플랫폼)은 전 세계 공개 유통상품과 제조사·판매처 정보를 탐색하고 연결하는 글로벌 유통 정보 허브입니다."
};

const BRAND_ALIASES = [
  "IGDC Global",
  "IGDC Platform",
  "IGDC Global Platform",
  "MARU Platform",
  "마루 플랫폼",
  "MARU",
  "마루"
];

function pageTypeFromPath(pathname) {
  const p=String(pathname||"").toLowerCase();
  if(p==="/"||p==="/index"||p==="/index.html")return "home";
  for(const key of Object.keys(PAGE_LABELS)){
    if(p===`/${key}`||p===`/${key}.html`)return key;
    for(const lang of LANGS){
      if(lang==="ko")continue;
      if(p===`/${lang}/${key}_${lang}`||p===`/${lang}/${key}_${lang}.html`)return key;
    }
  }
  return "";
}
function languageFromPath(pathname) {
  const seg=String(pathname||"").split("/").filter(Boolean)[0]?.toLowerCase()||"";
  return LANGS.includes(seg)?seg:"ko";
}

function localizedRoute(page, lang) {
  if (!page || !PAGE_LABELS[page]) return "/home";
  if (!lang || lang === "ko") return `/${page}`;
  return `/${lang}/${page}_${lang}`;
}


const ORIGIN = "https://igdcglobal.com";
const BOT_SKIP = ["/admin", "/assets/", "/netlify/", "/.netlify/", "/api/", "/data/", "/images/", "/fonts/", "/css/", "/js/"];


function esc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function cleanHead(html) {
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/<meta\s+[^>]*name=["']description["'][^>]*>/ig, "")
    .replace(/<link\s+[^>]*rel=["']canonical["'][^>]*>/ig, "")
    .replace(/<link\s+[^>]*rel=["']alternate["'][^>]*hreflang=["'][^"']+["'][^>]*>/ig, "")
    .replace(/<meta\s+[^>]*property=["']og:(?:title|description|url|type)["'][^>]*>/ig, "")
    .replace(/<meta\s+[^>]*name=["']twitter:(?:card|title|description)["'][^>]*>/ig, "")
    .replace(/<script\s+[^>]*id=["']igdc-search-schema["'][^>]*>[\s\S]*?<\/script>/ig, "");
}
function metadataBlock(url, page, lang, originalTitle, originalDescription) {
  const label = PAGE_LABELS[page];
  // Preserve meaningful translated HTML titles/descriptions for search crawlers.
  // Do not replace localized content with English-only boilerplate metadata.
  const defaultTitle = page === "home" ? `${label} | MARU Platform` : `${label} | IGDC Global Platform | MARU Platform`;
  const title = originalTitle && originalTitle.length>8 ? originalTitle.slice(0,145) : defaultTitle;
  const description = originalDescription && originalDescription.length>35
    ? originalDescription.slice(0,220) : ((lang!=="en"&&["home","distributionhub"].includes(page)&&LOCAL_PLATFORM_DESCRIPTIONS[lang]) || PAGE_DESCRIPTIONS[page] || PAGE_DESCRIPTIONS.home);
  const canonical = ORIGIN + localizedRoute(page, lang) + ".html";
  const hreflang = code => code === "ko" ? "ko-KR" : code === "zh" ? "zh-CN" : code === "zht" ? "zh-TW" : code;
  const alternates = LANGS.map(code => `<link rel="alternate" hreflang="${esc(hreflang(code))}" href="${esc(ORIGIN + localizedRoute(page, code) + ".html")}">`).join("\n");
  const schema = {
    "@context": "https://schema.org",
    "@type": page === "home" ? "WebSite" : "WebPage",
    name: label,
    alternateName: BRAND_ALIASES,
    url: canonical,
    inLanguage: lang,
    isPartOf: { "@type": "WebSite", name: "IGDC Global Platform", alternateName: BRAND_ALIASES, url: ORIGIN + "/home.html" }
  };
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    alternates,
    `<link rel="alternate" hreflang="x-default" href="${esc(ORIGIN + localizedRoute(page, "en") + ".html")}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    `<script type="application/ld+json" id="igdc-search-schema">${JSON.stringify(schema).replace(/</g, "\\u003c")}</script>`
  ].join("\n");
}

/*
 * First paint fast-path: ordinary visitors must not wait for the entire HTML
 * response (including >400 KB Home <head>) to be buffered and reserialized.
 * Crawlers and social preview agents keep the existing server-side SEO rewrite.
 * This changes no Snapshot/IP routing, country policy, Front Match or page code.
 */
function isInteractiveBrowserNavigation(request) {
  const h = request && request.headers;
  if (!h || typeof h.get !== "function") return false;
  const ua = String(h.get("user-agent") || "");
  // Exclude all recognized search/social agents even if they impersonate Chrome
  // and send ordinary browser navigation headers.
  if (/(?:bot|crawl|spider|slurp|preview|facebookexternalhit|linkedin|telegram|whatsapp|discord|applebot|yandex|semrush|ahrefs|pinterest|google-inspectiontool)/i.test(ua)) return false;
  const mode = String(h.get("sec-fetch-mode") || "").toLowerCase();
  const dest = String(h.get("sec-fetch-dest") || "").toLowerCase();
  if (mode === "navigate" && (dest === "document" || dest === "iframe")) return true;
  // Older Safari/embedded desktop/mobile browsers may omit Fetch Metadata.
  // Only recognize actual browser-shaped user agents, not generic clients.
  return /Mozilla\/5\.0/i.test(ua) &&
    /(?:Chrome\/|CriOS\/|Firefox\/|FxiOS\/|Safari\/|Edg\/|OPR\/)/i.test(ua);
}

function variantHeaders(response){
  const headers=new Headers(response.headers);
  const keys=(headers.get("vary")||"").split(",").map(v=>v.trim()).filter(Boolean);
  if(!keys.includes("*")){const map=new Map(keys.concat(["User-Agent","Sec-Fetch-Mode","Sec-Fetch-Dest"]).map(v=>[v.toLowerCase(),v]));headers.set("vary",[...map.values()].join(", "));}
  return headers;
}

export default async function handler(request, context) {
  if (request.method !== "GET" && request.method !== "HEAD") return context.next();
  const url = new URL(request.url);
  if (BOT_SKIP.some(p => url.pathname.startsWith(p))) return context.next();
  if (/\/(?:search|content)(?:\.html)?\/?$/i.test(url.pathname) || (/^\/igdc-amplify-search(?:\.html)?\/?$/i.test(url.pathname) && url.searchParams.has("q"))) {
    const response = await context.next();
    const headers = new Headers(response.headers);
    headers.set("x-robots-tag", "noindex, follow");
    headers.set("x-igdc-search-meta", "central-v2:search:noindex");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  const page = pageTypeFromPath(url.pathname);
  if (!page) return context.next();
  // Browser navigation and iframe navigation remain streaming; never call
  // response.text(), so first paint is not blocked by SEO metadata rewriting.
  if (isInteractiveBrowserNavigation(request)) {
    const response=await context.next();
    if(!response.ok||!String(response.headers.get("content-type")||"").toLowerCase().includes("text/html"))return response;
    // Both variants advertise the same Vary dimensions; body remains untouched/streaming.
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers:variantHeaders(response)});
  }

  const response = await context.next();
  const type = String(response.headers.get("content-type") || "").toLowerCase();
  if (!response.ok || request.method==="HEAD" || !type.includes("text/html")) return response;
  const html = await response.text();
  if (!/<head[\s>]/i.test(html)) return new Response(html, response);

  const lang = languageFromPath(url.pathname, url.searchParams);
  const originalTitle=(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||"";
  const originalDescription=(html.match(/<meta\b(?=[^>]*name=["']description["'])[^>]*content=["']([^"']*)/i)||[])[1]||"";
  const injected = html.replace(/(<head[^>]*>)([\s\S]*?)(<\/head>)/i,
    (_match,opening,head,closing)=>opening+"\n"+metadataBlock(url,page,lang,originalTitle.replace(/<[^>]*>/g," ").trim(),originalDescription.trim())+"\n"+cleanHead(head)+closing);
  const headers = variantHeaders(response);
  headers.delete("content-length");
  headers.set("x-igdc-search-meta", `central-v3:${page}:${lang}`);
  return new Response(injected, { status: response.status, statusText: response.statusText, headers });
}
