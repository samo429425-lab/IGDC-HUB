"use strict";

/*
 * Distribution Hub automatic seller/product collector.
 * - Reads SearchBank reservoir first.
 * - When a country/region does not have enough verified candidates, asks the
 *   existing Sanmaru engine to search its authorised provider lanes.
 * - Performs bounded public-page evidence inspection before publication.
 * - Returns an in-memory snapshot; never rewrites SearchBank, Snapshot Engine,
 *   or generic search output from a visitor request.
 */

const Core=require("./lib/regional-brokerage-autoselection.core.v1");
const ProductRanking=require("./lib/commerce-product-ranking.v1");
const SupplierSourceGuard=require("./lib/commerce-supplier-source-guard.v1");
const CommercialLanding=require("./lib/commerce-commercial-landing-guard.v1");
const CountryLogistics=require("./lib/commerce-country-logistics-evidence.v1");
let SupplierResearchPlan=null;
try{SupplierResearchPlan=require("./lib/commerce-supplier-research-plan.v1");}catch(_e){SupplierResearchPlan=null;}
const VERSION="regional-brokerage-autoselector-v2.10.3-comparison-supplier-guard";
const CACHE_TTL=5*60*1000;
function envInt(name,fallback,min,max){
  const value=Number(process.env[name]);
  return Number.isFinite(value)?Math.max(min,Math.min(max,Math.round(value))):fallback;
}
// Quality-first defaults. Optional environment overrides exist, but no setup is required.
const DISCOVERY_TIMEOUT=envInt("IGDC_COUNTRY_DISCOVERY_TIMEOUT_MS",20000,8000,45000);
const PROVIDER_FETCH_TIMEOUT=envInt("IGDC_COUNTRY_PROVIDER_TIMEOUT_MS",20000,8000,45000);
const PAGE_CHECK_TIMEOUT=envInt("IGDC_COUNTRY_PAGE_CHECK_TIMEOUT_MS",8000,3000,20000);
const MAX_LIVE_QUERIES=envInt("IGDC_COUNTRY_SANMARU_QUERIES",6,2,8);
const MAX_PROVIDER_CALLS=envInt("IGDC_COUNTRY_PROVIDER_CALLS",6,2,8);
const MAX_PAGE_CHECKS=envInt("IGDC_COUNTRY_PAGE_CHECKS",14,4,20);
const CACHE=globalThis.__IGDC_REGIONAL_BROKERAGE_CACHE__||(globalThis.__IGDC_REGIONAL_BROKERAGE_CACHE__=new Map());
const COUNTRY_LOCALES=Object.freeze({AD:"ca",AE:"ar,en",AF:"fa,ps",AG:"en",AI:"en",AL:"sq",AM:"hy,ru",AO:"pt",AQ:"en",AR:"es",AS:"sm,en",AT:"de",AU:"en",AW:"nl,pap",AX:"sv",AZ:"az,ru",BA:"bs,sr",BB:"en",BD:"bn",BE:"nl,fr",BF:"fr",BG:"bg",BH:"ar,en",BI:"rn,fr",BJ:"fr",BL:"fr",BM:"en",BN:"ms,en",BO:"es,qu",BQ:"nl",BR:"pt",BS:"en",BT:"dz",BV:"no",BW:"en,tn",BY:"be,ru",BZ:"en",CA:"en,fr",CC:"en",CD:"fr",CF:"sg,fr",CG:"fr",CH:"de,fr",CI:"fr",CK:"en",CL:"es",CM:"fr,en",CN:"zh-Hans",CO:"es",CR:"es",CU:"es",CV:"pt",CW:"pap,nl",CX:"en",CY:"el,tr",CZ:"cs",DE:"de",DJ:"fr,ar",DK:"da",DM:"en",DO:"es",DZ:"ar,fr",EC:"es,qu",EE:"et,ru",EG:"ar,en",EH:"ar",ER:"ti,en",ES:"es,ca",ET:"am,en",FI:"fi,sv",FJ:"en,fj",FK:"en",FM:"en",FO:"fo",FR:"fr",GA:"fr",GB:"en",GD:"en",GE:"ka,en",GF:"fr",GG:"en",GH:"en",GI:"en",GL:"kl",GM:"en",GN:"fr",GP:"fr",GQ:"es,fr",GR:"el",GS:"en",GT:"es",GU:"en,ch",GW:"pt",GY:"en",HK:"zh-Hant,en",HM:"en",HN:"es",HR:"hr",HT:"ht,fr",HU:"hu",ID:"id",IE:"en,ga",IL:"he,ar",IM:"en,gv",IN:"hi,en",IO:"en",IQ:"ar",IR:"fa",IS:"is",IT:"it",JE:"en",JM:"en",JO:"ar,en",JP:"ja",KE:"sw,en",KG:"ky,ru",KH:"km",KI:"en,gil",KM:"ar,zdj",KN:"en",KR:"ko",KW:"ar,en",KY:"en",KZ:"kk,ru",LA:"lo",LB:"ar,fr",LC:"en",LI:"de,gsw",LK:"si,ta",LR:"en",LS:"st,en",LT:"lt,ru",LU:"fr,de",LV:"lv,ru",LY:"ar",MA:"ar,fr",MC:"fr",MD:"ro,ru",ME:"sr",MF:"fr",MG:"mg,fr",MH:"en,mh",MK:"mk",ML:"fr",MM:"my",MN:"mn",MO:"zh-Hant,pt",MP:"en",MQ:"fr",MR:"ar",MS:"en",MT:"mt,en",MU:"en,fr",MV:"dv",MW:"en,ny",MX:"es",MY:"ms,en",MZ:"pt",NA:"en",NC:"fr",NE:"fr",NF:"en",NG:"en",NI:"es",NL:"nl",NO:"nb",NP:"ne",NR:"en,na",NU:"en,niu",NZ:"en,mi",OM:"ar,en",PA:"es",PE:"es,qu",PF:"fr,ty",PG:"en,tpi",PH:"fil,en",PK:"ur,en",PL:"pl",PM:"fr",PN:"en",PR:"es,en",PS:"ar",PT:"pt",PW:"pau,en",PY:"es,gn",QA:"ar,en",RE:"fr",RO:"ro",RS:"sr",RU:"ru",RW:"rw,en",SA:"ar,en",SB:"en",SC:"en,fr",SD:"ar,en",SE:"sv",SG:"en,zh-Hans",SH:"en",SI:"sl",SJ:"nb",SK:"sk",SL:"en",SM:"it",SN:"wo,fr",SO:"so,ar",SR:"nl",SS:"en",ST:"pt",SV:"es",SX:"en,nl",SY:"ar",SZ:"en,ss",TC:"en",TD:"ar,fr",TF:"fr",TG:"fr",TH:"th",TJ:"tg,ru",TK:"tkl,en",TL:"pt,tet",TM:"tk,ru",TN:"ar,fr",TO:"to,en",TR:"tr",TT:"en",TV:"tvl,en",TW:"zh-Hant",TZ:"sw,en",UA:"uk",UG:"en,sw",UM:"en",US:"en",UY:"es",UZ:"uz,ru",VA:"it",VC:"en",VE:"es",VG:"en",VI:"en",VN:"vi",VU:"bi,en",WF:"fr",WS:"sm,en",XK:"sq,sr",YE:"ar",YT:"fr",ZA:"en,af",ZM:"en",ZW:"sn,en"});

// Official languages alone do not describe how commerce is actually searched.
// These overrides add widely used trade, diaspora, regional, and English bridge
// languages for multilingual markets. The full portfolio is rotated across runs.
const COUNTRY_COMMERCE_LOCALE_OVERRIDES=Object.freeze({
  AE:"ar,en,hi,ur",AF:"fa,ps,uz,tk,en",BE:"nl,fr,de,en",BO:"es,qu,ay,en",BY:"be,ru,en",
  CA:"en,fr",CH:"de,fr,it,rm,en",CN:"zh-Hans,en",CY:"el,tr,en",DZ:"ar,fr,en",EE:"et,ru,en",
  EG:"ar,en",ER:"ti,ar,en",ES:"es,ca,eu,gl,en",ET:"am,om,ti,en",FJ:"en,fj,hi",FI:"fi,sv,en",
  GB:"en,cy,gd",GE:"ka,ru,en",GH:"en,ak",HK:"zh-Hant,en",ID:"id,en",IE:"en,ga",IL:"he,ar,en",
  IN:"hi,en,bn,ta,te,mar,gu,kn,ml,pa,ur",IQ:"ar,ku,en",IR:"fa,az,ku,en",KE:"sw,en",KG:"ky,ru,en",
  KZ:"kk,ru,en",LB:"ar,fr,en",LK:"si,ta,en",LU:"lb,fr,de,en",MA:"ar,fr,en",MD:"ro,ru,en",
  MK:"mk,sq,en",MM:"my,en",MO:"zh-Hant,pt,en",MU:"en,fr,mfe",MY:"ms,en,zh-Hans,ta",
  NG:"en,ha,yo,ig",NL:"nl,en",NO:"nb,nn,en",NP:"ne,en",NZ:"en,mi",PH:"fil,en,ceb",
  PK:"ur,en,pa,sd,ps",PR:"es,en",RU:"ru,en",SG:"en,zh-Hans,ms,ta",SI:"sl,en",SO:"so,ar,en",
  SS:"en,ar",SZ:"en,ss",TJ:"tg,ru,en",TM:"tk,ru,en",TN:"ar,fr,en",TR:"tr,en",UA:"uk,ru,en",
  UG:"en,sw",UZ:"uz,ru,en",ZA:"en,af,zu,xh,st,tn",ZW:"sn,en,nd"
});
const MAX_COUNTRY_LANGUAGE_PORTFOLIO=12;
const CATEGORY_KEYS=Object.freeze(["local_products","manufacturer_brands","food_household_essentials","beauty_personal_care","fashion","electronics_accessories","home_appliances_living","baby_family_education","agriculture_fishery_forestry","travel_local_services"]);

const LOCAL_QUERY_PACKS=Object.freeze({
  en:{commerce:"official online store products buy delivery returns customer service",categories:["producer cooperative local products","manufacturer brand products","food groceries household essentials","beauty personal care products","clothing shoes bags","electronics accessories","home kitchen appliances","baby family education products","agricultural fishery forestry products","local travel products booking"]},
  ko:{commerce:"공식 온라인몰 상품 구매 배송 반품 고객센터",categories:["생산자 협동조합 지역 특산품","제조사 브랜드 상품","식품 식료품 생활용품","화장품 개인용품","의류 신발 가방","전자제품 액세서리","가전 주방 생활제품","유아 가족 교육용품","농산물 수산물 임산물","지역 여행상품 예약"]},
  ja:{commerce:"公式 オンラインストア 商品 購入 配送 返品 カスタマーサポート",categories:["生産者 協同組合 地域商品","メーカー ブランド商品","食品 食料品 日用品","化粧品 パーソナルケア","衣料品 靴 バッグ","電子機器 アクセサリー","家電 キッチン 生活用品","ベビー 家族 教育用品","農産物 水産物 林産物","地域 旅行商品 予約"]},
  "zh-Hans":{commerce:"官方 网上商城 商品 购买 配送 退货 客服",categories:["生产者 合作社 地方产品","制造商 品牌产品","食品 杂货 日用品","美容 个护产品","服装 鞋 包","电子产品 配件","家电 厨房 家居用品","母婴 家庭 教育用品","农产品 水产品 林产品","本地 旅游产品 预订"]},
  "zh-Hant":{commerce:"官方 網上商店 商品 購買 配送 退貨 客服",categories:["生產者 合作社 地方產品","製造商 品牌產品","食品 雜貨 日用品","美容 個人護理產品","服裝 鞋 バッグ","電子產品 配件","家電 廚房 家居用品","母嬰 家庭 教育用品","農產品 水產品 林產品","本地 旅遊產品 預訂"]},
  es:{commerce:"tienda oficial en línea productos comprar envío devoluciones atención al cliente",categories:["productor cooperativa productos locales","fabricante productos de marca","alimentos comestibles artículos del hogar","belleza cuidado personal","ropa zapatos bolsos","electrónica accesorios","electrodomésticos cocina hogar","bebé familia educación","productos agrícolas pesqueros forestales","productos turísticos locales reservas"]},
  pt:{commerce:"loja oficial online produtos comprar entrega devoluções atendimento ao cliente",categories:["produtor cooperativa produtos locais","fabricante produtos de marca","alimentos mercearia artigos domésticos","beleza cuidados pessoais","roupas sapatos bolsas","eletrônicos acessórios","eletrodomésticos cozinha casa","bebê família educação","produtos agrícolas pesqueiros florestais","produtos turísticos locais reservas"]},
  fr:{commerce:"boutique officielle en ligne produits acheter livraison retours service client",categories:["producteur coopérative produits locaux","fabricant produits de marque","alimentation épicerie articles ménagers","beauté soins personnels","vêtements chaussures sacs","électronique accessoires","électroménager cuisine maison","bébé famille éducation","produits agricoles halieutiques forestiers","produits touristiques locaux réservation"]},
  de:{commerce:"offizieller Onlineshop Produkte kaufen Lieferung Rückgabe Kundenservice",categories:["Erzeuger Genossenschaft lokale Produkte","Hersteller Markenprodukte","Lebensmittel Haushaltswaren","Schönheit Körperpflege","Kleidung Schuhe Taschen","Elektronik Zubehör","Haushaltsgeräte Küche Wohnen","Baby Familie Bildung","Agrar Fischerei Forstprodukte","lokale Reiseprodukte Buchung"]},
  it:{commerce:"negozio online ufficiale prodotti acquistare spedizione resi assistenza clienti",categories:["produttore cooperativa prodotti locali","produttore prodotti di marca","alimentari generi domestici","bellezza cura personale","abbigliamento scarpe borse","elettronica accessori","elettrodomestici cucina casa","bambini famiglia istruzione","prodotti agricoli ittici forestali","prodotti turistici locali prenotazione"]},
  nl:{commerce:"officiële webshop producten kopen levering retourneren klantenservice",categories:["producent coöperatie lokale producten","fabrikant merkproducten","voeding boodschappen huishoudartikelen","schoonheid persoonlijke verzorging","kleding schoenen tassen","elektronica accessoires","huishoudelijke apparaten keuken wonen","baby gezin onderwijs","landbouw visserij bosbouwproducten","lokale reisproducten boeken"]},
  ru:{commerce:"официальный интернет-магазин товары купить доставка возврат поддержка клиентов",categories:["производитель кооператив местные товары","производитель брендовые товары","продукты питания товары для дома","красота личный уход","одежда обувь сумки","электроника аксессуары","бытовая техника кухня дом","детские семейные образовательные товары","сельскохозяйственные рыбные лесные товары","местные туристические продукты бронирование"]},
  uk:{commerce:"офіційний інтернет-магазин товари купити доставка повернення підтримка клієнтів",categories:["виробник кооператив місцеві товари","виробник брендові товари","продукти харчування товари для дому","краса особистий догляд","одяг взуття сумки","електроніка аксесуари","побутова техніка кухня дім","дитячі сімейні освітні товари","сільськогосподарські рибні лісові товари","місцеві туристичні продукти бронювання"]},
  ar:{commerce:"متجر رسمي عبر الإنترنت منتجات شراء توصيل إرجاع خدمة العملاء",categories:["منتج تعاونية منتجات محلية","مصنع منتجات العلامة التجارية","أغذية بقالة مستلزمات منزلية","جمال عناية شخصية","ملابس أحذية حقائب","إلكترونيات ملحقات","أجهزة منزلية مطبخ منزل","أطفال أسرة تعليم","منتجات زراعية سمكية غابية","منتجات سياحية محلية حجز"]},
  tr:{commerce:"resmi çevrimiçi mağaza ürün satın al teslimat iade müşteri hizmetleri",categories:["üretici kooperatif yerel ürünler","üretici marka ürünleri","gıda market ev ihtiyaçları","güzellik kişisel bakım","giyim ayakkabı çanta","elektronik aksesuarlar","ev aletleri mutfak yaşam","bebek aile eğitim ürünleri","tarım balıkçılık ormancılık ürünleri","yerel turizm ürünleri rezervasyon"]},
  hi:{commerce:"आधिकारिक ऑनलाइन स्टोर उत्पाद खरीदें डिलीवरी वापसी ग्राहक सेवा",categories:["उत्पादक सहकारी स्थानीय उत्पाद","निर्माता ब्रांड उत्पाद","खाद्य किराना घरेलू सामान","सौंदर्य व्यक्तिगत देखभाल","कपड़े जूते बैग","इलेक्ट्रॉनिक्स सहायक उपकरण","घरेलू उपकरण रसोई घर","शिशु परिवार शिक्षा उत्पाद","कृषि मत्स्य वन उत्पाद","स्थानीय यात्रा उत्पाद बुकिंग"]},
  bn:{commerce:"অফিসিয়াল অনলাইন স্টোর পণ্য কিনুন ডেলিভারি ফেরত গ্রাহক সেবা",categories:["উৎপাদক সমবায় স্থানীয় পণ্য","প্রস্তুতকারক ব্র্যান্ড পণ্য","খাদ্য মুদি গৃহস্থালি পণ্য","সৌন্দর্য ব্যক্তিগত যত্ন","পোশাক জুতা ব্যাগ","ইলেকট্রনিক্স আনুষাঙ্গিক","গৃহস্থালি যন্ত্র রান্নাঘর","শিশু পরিবার শিক্ষা পণ্য","কৃষি মৎস্য বনজ পণ্য","স্থানীয় ভ্রমণ পণ্য বুকিং"]},
  ur:{commerce:"آفیشل آن لائن اسٹور مصنوعات خریدیں ڈیلیوری واپسی کسٹمر سروس",categories:["پروڈیوسر کوآپریٹو مقامی مصنوعات","مینوفیکچرر برانڈ مصنوعات","خوراک گروسری گھریلو سامان","خوبصورتی ذاتی نگہداشت","کپڑے جوتے بیگ","الیکٹرانکس لوازمات","گھریلو آلات باورچی خانہ","بچے خاندان تعلیمی مصنوعات","زرعی ماہی گیری جنگلاتی مصنوعات","مقامی سفری مصنوعات بکنگ"]},
  id:{commerce:"toko online resmi produk beli pengiriman pengembalian layanan pelanggan",categories:["produsen koperasi produk lokal","produsen produk merek","makanan bahan pokok rumah tangga","kecantikan perawatan pribadi","pakaian sepatu tas","elektronik aksesori","peralatan rumah dapur","bayi keluarga pendidikan","produk pertanian perikanan kehutanan","produk wisata lokal pemesanan"]},
  ms:{commerce:"kedai dalam talian rasmi produk beli penghantaran pemulangan khidmat pelanggan",categories:["pengeluar koperasi produk tempatan","pengilang produk jenama","makanan barangan runcit rumah","kecantikan penjagaan diri","pakaian kasut beg","elektronik aksesori","perkakas rumah dapur","bayi keluarga pendidikan","produk pertanian perikanan perhutanan","produk pelancongan tempatan tempahan"]},
  vi:{commerce:"cửa hàng trực tuyến chính thức sản phẩm mua giao hàng đổi trả chăm sóc khách hàng",categories:["nhà sản xuất hợp tác xã sản phẩm địa phương","nhà sản xuất sản phẩm thương hiệu","thực phẩm tạp hóa đồ gia dụng","làm đẹp chăm sóc cá nhân","quần áo giày túi","điện tử phụ kiện","đồ gia dụng nhà bếp","trẻ em gia đình giáo dục","sản phẩm nông lâm ngư nghiệp","sản phẩm du lịch địa phương đặt chỗ"]},
  th:{commerce:"ร้านค้าออนไลน์ทางการ สินค้า ซื้อ จัดส่ง คืนสินค้า บริการลูกค้า",categories:["ผู้ผลิต สหกรณ์ สินค้าท้องถิ่น","ผู้ผลิต สินค้าแบรนด์","อาหาร ของชำ ของใช้ในบ้าน","ความงาม ของใช้ส่วนบุคคล","เสื้อผ้า รองเท้า กระเป๋า","อิเล็กทรอนิกส์ อุปกรณ์เสริม","เครื่องใช้ไฟฟ้า ห้องครัว บ้าน","เด็ก ครอบครัว การศึกษา","สินค้าเกษตร ประมง ป่าไม้","สินค้าท่องเที่ยวท้องถิ่น จอง"]},
  sw:{commerce:"duka rasmi mtandaoni bidhaa nunua usafirishaji marejesho huduma kwa wateja",categories:["mzalishaji ushirika bidhaa za eneo","mtengenezaji bidhaa za chapa","chakula mboga vifaa vya nyumbani","urembo huduma binafsi","nguo viatu mifuko","elektroniki vifaa","vifaa vya nyumbani jikoni","mtoto familia elimu","bidhaa za kilimo uvuvi misitu","bidhaa za utalii wa eneo kuhifadhi"]}
});


const GOOGLE_LOCALE_ALIASES=Object.freeze({"zh-Hans":"zh-CN","zh-Hant":"zh-TW",nb:"no",fil:"tl"});
const COMMERCE_TEXT_RX=/(shop|store|product|buy|price|cart|catalog|mall|shopping|official store|online store|쇼핑|상품|구매|가격|스토어|온라인몰|ショップ|商品|購入|通販|商店|商品|購買|網上商店|网上商城|tienda|producto|comprar|loja|produto|comprar|boutique|produit|acheter|onlineshop|produkt|kaufen|negozio|prodotto|acquistare|webshop|producten|kopen|магазин|товар|купить|інтернет-магазин|товари|متجر|منتج|شراء|ऑनलाइन स्टोर|उत्पाद|खरीद|অনলাইন স্টোর|পণ্য|কিনুন|آن لائن اسٹور|مصنوعات|خریدیں|toko|produk|beli|kedai|cửa hàng|sản phẩm|mua|ร้านค้า|สินค้า|ซื้อ|duka|bidhaa|nunua)/i;
const NON_COMMERCE_TEXT_RX=/(\.pdf\b|\bpdf\b|report|research|study|journal|paper|proceedings|conference|symposium|whitepaper|statistics|policy brief|trade agreement|free trade agreement|trade barriers|news article|press release|working paper|annual report|보고서|연구|논문|학술|통계|협정|기사|보도자료|報告書|研究|論文|統計|協定|ニュース|报告|研究|论文|统计|协定|新闻|rapport|recherche|étude|journal|conférence|informe|investigación|estudio|revista|conferencia|relatório|pesquisa|estudo|conferência|bericht|forschung|studie|konferenz|отчет|исследование|доклад|конференция|تقرير|بحث|دراسة|مؤتمر)/i;
const BLOCKED_DOCUMENT_EXT_RX=/\.(pdf|docx?|pptx?|xlsx?|odt|ods|odp|rtf|csv|zip|rar|7z)(?:$|[?#])/i;
const BLOCKED_REFERENCE_HOST_RX=/(^|\.)(wikipedia\.org|wikimedia\.org|namu\.wiki|researchgate\.net|academia\.edu|semanticscholar\.org|sciencedirect\.com|springer\.com|jstor\.org)$/i;
const SUPPLIER_ROLE_TERMS=Object.freeze({
  en:"manufacturer producer cooperative responsible seller local distributor official store",
  ko:"제조사 생산자 협동조합 책임 판매업체 지역 유통업체 공식 판매처",
  ja:"メーカー 生産者 協同組合 責任販売事業者 地域流通業者 公式販売店",
  "zh-Hans":"制造商 生产者 合作社 责任销售商 地方经销商 官方商店",
  "zh-Hant":"製造商 生產者 合作社 責任銷售商 地區經銷商 官方商店",
  es:"fabricante productor cooperativa vendedor responsable distribuidor local tienda oficial",
  pt:"fabricante produtor cooperativa vendedor responsável distribuidor local loja oficial",
  fr:"fabricant producteur coopérative vendeur responsable distributeur local boutique officielle",
  de:"Hersteller Erzeuger Genossenschaft verantwortlicher Verkäufer lokaler Händler offizieller Shop",
  it:"produttore cooperativa venditore responsabile distributore locale negozio ufficiale",
  nl:"fabrikant producent coöperatie verantwoordelijke verkoper lokale distributeur officiële winkel",
  ru:"производитель поставщик кооператив ответственный продавец местный дистрибьютор официальный магазин",
  uk:"виробник постачальник кооператив відповідальний продавець місцевий дистриб'ютор офіційний магазин",
  ar:"مصنع منتج تعاونية بائع مسؤول موزع محلي متجر رسمي",
  hi:"निर्माता उत्पादक सहकारी जिम्मेदार विक्रेता स्थानीय वितरक आधिकारिक स्टोर",
  bn:"প্রস্তুতকারক উৎপাদক সমবায় দায়িত্বশীল বিক্রেতা স্থানীয় পরিবেশক অফিসিয়াল স্টোর",
  ur:"مینوفیکچرر پروڈیوسر کوآپریٹو ذمہ دار فروخت کنندہ مقامی ڈسٹری بیوٹر آفیشل اسٹور",
  id:"produsen koperasi penjual bertanggung jawab distributor lokal toko resmi",
  ms:"pengeluar koperasi penjual bertanggungjawab pengedar tempatan kedai rasmi",
  vi:"nhà sản xuất hợp tác xã người bán chịu trách nhiệm nhà phân phối địa phương cửa hàng chính thức",
  th:"ผู้ผลิต สหกรณ์ ผู้ขายที่รับผิดชอบ ผู้จัดจำหน่ายท้องถิ่น ร้านค้าอย่างเป็นทางการ",
  tr:"üretici kooperatif sorumlu satıcı yerel distribütör resmi mağaza",
  sw:"mtengenezaji mzalishaji ushirika muuzaji anayewajibika msambazaji wa eneo duka rasmi"
});
const SUPPLIER_TEXT_RX=/(manufacturer|producer|cooperative|supplier|authorized distributor|local distributor|responsible seller|official store|제조사|생산자|협동조합|책임 판매|지역 유통|공식 판매처|メーカー|生産者|協同組合|責任販売|地域流通|製造商|制造商|生產者|生产者|合作社|責任銷售|责任销售|經銷商|经销商|fabricante|productor|coopérative|producteur|hersteller|erzeuger|genossenschaft|produttore|producent|производитель|поставщик|кооператив|مصنع|منتج|تعاونية|निर्माता|उत्पादक|सहकारी|প্রস্তুতকারক|উৎপাদক|সমবায়|مینوفیکچرر|پروڈیوسر|کوآپریٹو|produsen|koperasi|pengeluar|nhà sản xuất|hợp tác xã|ผู้ผลิต|สหกรณ์|üretici|kooperatif|mtengenezaji|mzalishaji|ushirika)/i;
const DIRECT_SALE_TEXT_RX=/(add to cart|buy now|checkout|shop now|online store|catalog|products|장바구니|바로구매|구매하기|온라인몰|상품목록|カート|購入|オンラインストア|购物车|立即购买|網上商店|网上商城|añadir al carrito|comprar ahora|cesta|loja online|acheter maintenant|panier|jetzt kaufen|warenkorb|acquista ora|carrello|winkelwagen|купить сейчас|корзина|اشتر الآن|سلة|अभी खरीदें|कार्ट|এখনই কিনুন|কার্ট|ابھی خریدیں|ٹوکری|beli sekarang|keranjang|mua ngay|giỏ hàng|ซื้อเลย|ตะกร้า|hemen al|sepet)/i;
const PAYMENT_TEXT_RX=/(payment|pay by|credit card|debit card|visa|mastercard|paypal|결제|신용카드|카드결제|支払い|決済|付款|支付|pago|paiement|zahlung|pagamento|betaling|оплата|الدفع|भुगतान|পেমেন্ট|ادائیگی|pembayaran|thanh toán|ชำระเงิน|ödeme)/i;
const LEGAL_IDENTITY_TEXT_RX=/(company registration|business registration|registered office|legal notice|terms and conditions|사업자등록|통신판매업|회사소개|법적 고지|特定商取引法|会社概要|企業信息|企业信息|工商信息|aviso legal|registro mercantil|mentions légales|impressum|registro imprese|bedrijfsgegevens|регистрац|реквизит|السجل التجاري|company profile)/i;
const REFUND_TEXT_RX=/(refund(?:s| policy)?|money[- ]back|환불|退款|返金|reembolso|remboursement|erstattung|rimborso|terugbetaling|возврат средств|استرداد|रिफंड|রিফান্ড|ریفنڈ|pengembalian dana|hoàn tiền|คืนเงิน|para iade)/i;
const EXCHANGE_TEXT_RX=/(exchange(?:s| policy)?|replacement|교환|交換|换货|換貨|cambio|échange|umtausch|sostituzione|omruilen|обмен|استبدال|विनिमय|বদল|تبدیلی|penukaran|đổi hàng|เปลี่ยนสินค้า|değişim)/i;
const WARRANTY_TEXT_RX=/(warranty|guarantee|after[- ]sales|service center|repair service|보증|품질보증|AS센터|애프터서비스|保証|售后|售後|garantía|garantie|garantiebedingungen|garanzia|garantie|гарантия|ضمان|वारंटी|ওয়ারেন্টি|وارنٹی|garansi|bảo hành|รับประกัน|garanti)/i;
const TRACKING_TEXT_RX=/(order tracking|track(?:ing)? number|shipment tracking|배송조회|운송장|배송 추적|追跡|配送追蹤|配送追踪|seguimiento del pedido|rastreamento|suivi de commande|sendungsverfolgung|tracciamento|track en trace|отслеживание|تتبع الشحنة|ऑर्डर ट्रैकिंग|অর্ডার ট্র্যাকিং|آرڈر ٹریکنگ|pelacakan pesanan|theo dõi đơn hàng|ติดตามคำสั่งซื้อ|sipariş takibi)/i;
const DELIVERY_COMMITMENT_TEXT_RX=/(estimated delivery|delivery time|ships within|business days|영업일 이내|배송 예정|도착 예정|お届け予定|発送予定|预计送达|預計送達|plazo de entrega|prazo de entrega|délai de livraison|lieferzeit|tempi di consegna|levertijd|срок доставки|موعد التسليم|डिलीवरी समय|ডেলিভারি সময়|ترسیل کا وقت|waktu pengiriman|thời gian giao hàng|ระยะเวลาจัดส่ง|teslimat süresi)/i;
const CONTACT_CHANNEL_TEXT_RX=/(mailto:|tel:|customer service|customer support|contact us|live chat|help desk|고객센터|문의하기|전화 상담|채팅 상담|お問い合わせ|客服|客戶服務|atención al cliente|service client|kundenservice|assistenza clienti|klantenservice|поддержка клиентов|خدمة العملاء|ग्राहक सेवा|কাস্টমার সেবা|کسٹمر سروس|layanan pelanggan|chăm sóc khách hàng|บริการลูกค้า|müşteri hizmetleri)/i;
const TERMS_PRIVACY_TEXT_RX=/(privacy policy|terms of service|terms and conditions|consumer terms|개인정보처리방침|이용약관|구매약관|プライバシーポリシー|利用規約|隐私政策|隱私政策|服务条款|服務條款|política de privacidad|termos e condições|politique de confidentialité|conditions générales|datenschutz|allgemeine geschäftsbedingungen|informativa sulla privacy|algemene voorwaarden|политика конфиденциальности|شروط الاستخدام|سياسة الخصوصية|गोपनीयता नीति|শর্তাবলী|شرائط و ضوابط|kebijakan privasi|chính sách bảo mật|นโยบายความเป็นส่วนตัว|gizlilik politikası)/i;
const AFFILIATE_TEXT_RX=/(affiliate|partner program|referral program|dealer program|wholesale inquiry|제휴|파트너스|추천인|도매문의|販売パートナー|提携|联盟计划|聯盟計畫|programa de afiliados|programme d'affiliation|partnerprogramm|programma di affiliazione|партнерская программа|برنامج الشركاء|सहबद्ध कार्यक्रम|অ্যাফিলিয়েট|افیلیئیٹ|program afiliasi|chương trình liên kết|โปรแกรมพันธมิตร|ortaklık programı)/i;
const CATALOG_BREADTH_TEXT_RX=/(all categories|shop by category|product categories|catalog|collections|전체 카테고리|상품 카테고리|제품군|カテゴリー|商品一覧|全部分类|全部分類|categorías|catálogo|catégories|catalogue|kategorien|produktkatalog|categorie|collecties|каталог|الفئات|الكتالوج|श्रेणियाँ|ক্যাটাগরি|زمرہ جات|kategori produk|danh mục sản phẩm|หมวดหมู่สินค้า|ürün kategorileri)/i;
const POLICY_LINK_TEXT_RX=/(return|refund|exchange|shipping|delivery|warranty|support|contact|terms|privacy|legal|반품|환불|교환|배송|보증|고객|문의|약관|개인정보|返品|返金|配送|保証|お問い合わせ|利用規約|退货|退款|配送|售后|客服|条款|隐私|devoluci|reembols|envío|entrega|garant|contact|privacidad|retour|rembourse|livraison|garantie|kundenservice|rückgabe|lieferung|datenschutz|resi|rimborso|spedizione|garanzia|возврат|доставка|гарантия|إرجاع|استرداد|توصيل|ضمان|वापसी|रिफंड|डिलीवरी|वारंटी|ফেরত|রিফান্ড|ডেলিভারি|واپسی|ریفنڈ|ترسیل|pengembalian|pengiriman|garansi|đổi trả|hoàn tiền|giao hàng|bảo hành|คืนสินค้า|คืนเงิน|จัดส่ง|รับประกัน|iade|teslimat|garanti)/i;
const PRODUCT_DETAIL_URL_RX=/\/(?:product|products|item|items|goods|detail|p|dp)\/[A-Za-z0-9._~-]+(?:\/|$|[?#])/i;


function text(v){return v==null?"":String(v).trim();}
function lower(v){return text(v).toLowerCase();}
function array(v){return Array.isArray(v)?v:[];}
function plain(v){return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function first(){for(const v of arguments){const t=text(v);if(t)return t;}return "";}
function withTimeout(promise,ms){return new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Object.assign(new Error("timeout"),{code:"TIMEOUT"})),ms);Promise.resolve(promise).then(v=>{clearTimeout(t);resolve(v);},e=>{clearTimeout(t);reject(e);});});}
function policyList(value,limit){const out=[];for(const raw of Array.isArray(value)?value:[]){const item=text(raw).replace(/\s+/g," ").slice(0,260);if(item&&!out.some(row=>row.toLowerCase()===item.toLowerCase()))out.push(item);if(out.length>=(limit||30))break;}return out;}
function policyHints(value){const raw=value&&typeof value==="object"&&!Array.isArray(value)?value:{};return{priorityDirections:policyList(raw.priorityDirections,12),avoidDirections:policyList(raw.avoidDirections,12),manualPriorityTargets:policyList(raw.manualPriorityTargets,30),manualBlockedTargets:policyList(raw.manualBlockedTargets,30),finalDecision:text(raw.finalDecision).replace(/\s+/g," ").slice(0,1200)};}
function cacheKey(geo,mode){const weights=CATEGORY_KEYS.map(key=>Number(geo&&geo.categoryWeights&&geo.categoryWeights[key])||0).join(","),hints=policyHints(geo&&geo.policyHints),policyKey=JSON.stringify(hints).slice(0,2400);return [VERSION,geo.country,geo.region||"-",mode||"front",text(geo&&geo.signalPlanVersion),weights,policyKey].join(":");}
function getCache(key){const row=CACHE.get(key);if(!row||Date.now()-row.at>(row.ttl||CACHE_TTL)){CACHE.delete(key);return null;}return row.value;}
function setCache(key,value){CACHE.set(key,{at:Date.now(),ttl:value&&value.snapshot?CACHE_TTL:90000,value});if(CACHE.size>120){const firstKey=CACHE.keys().next().value;CACHE.delete(firstKey);}return value;}
function extractItems(result){if(!result)return[];if(Array.isArray(result))return result;if(Array.isArray(result.items))return result.items;if(Array.isArray(result.results))return result.results;if(result.data&&Array.isArray(result.data.items))return result.data.items;return[];}

function stableOffset(value,size){
  let hash=0;for(const ch of String(value||""))hash=((hash<<5)-hash+ch.charCodeAt(0))|0;
  return size?Math.abs(hash)%size:0;
}
function localeList(country){
  const raw=text(COUNTRY_COMMERCE_LOCALE_OVERRIDES[country]||COUNTRY_LOCALES[country]||"en");
  const out=[];
  for(const value of raw.split(",").map(value=>value.trim()).filter(Boolean)){
    if(!out.some(existing=>existing.toLowerCase()===value.toLowerCase()))out.push(value);
  }
  // English is a bridge language, never a replacement for the country's local languages.
  if(!out.some(locale=>baseLocale(locale)==="en"))out.push("en");
  return out.slice(0,MAX_COUNTRY_LANGUAGE_PORTFOLIO);
}
function rotateList(values,offset){
  const list=(values||[]).slice();if(list.length<2)return list;
  const start=Math.abs(Number(offset)||0)%list.length;return list.slice(start).concat(list.slice(0,start));
}
function languagePriorityPlan(geo,locales){
  const all=(locales||[]).slice();const primary=all[0]||"en";
  const english=all.find(locale=>baseLocale(locale)==="en")||null;
  const additional=all.filter(locale=>locale!==primary&&(!english||locale!==english));
  const day=Math.floor(Date.now()/86400000);
  const rotating=rotateList(additional,stableOffset([geo.country,geo.region||"NATIONWIDE",day,"languages"].join("|"),additional.length));
  const ordered=[];const add=locale=>{if(locale&&!ordered.some(row=>row.toLowerCase()===locale.toLowerCase()))ordered.push(locale);};
  add(primary);
  add(rotating[0]);
  if(english&&english!==primary)add(english);
  add(rotating[1]);
  rotating.slice(2).forEach(add);
  all.forEach(add);
  return ordered.slice(0,Math.max(3,MAX_PROVIDER_CALLS));
}
function baseLocale(locale){return text(locale).split("-")[0].toLowerCase()||"en";}
function googleLocale(locale){return GOOGLE_LOCALE_ALIASES[locale]||locale||"en";}
const FOCUSED_CATEGORY_SUFFIXES=Object.freeze({
  en:Object.freeze({
    beauty_personal_care:"skincare serum ampoule essence toner moisturizer cream lotion cleanser sunscreen mask makeup cosmetics foundation cushion BB CC lipstick lip tint lip balm mascara eyeliner eyebrow eyeshadow blush concealer powder fragrance perfume nail manicure hair care body care grooming electric shaver hair straightener hair styler beauty device LED mask galvanic facial massager scalp care",
    electronics_accessories:"small electronics portable speaker bluetooth speaker earbuds earphones headphones microphone tablet USB hub flash drive cable charger power bank webcam",
    home_appliances_living:"small home appliances portable fan desk fan handheld fan circulator electric kettle toaster blender mixer coffee maker humidifier dehumidifier air purifier vacuum hair dryer"
  }),
  ko:Object.freeze({
    beauty_personal_care:"스킨케어 세럼 앰플 에센스 토너 보습제 크림 로션 클렌저 선크림 마스크팩 메이크업 화장품 파운데이션 쿠션 BB CC 립스틱 립틴트 립밤 마스카라 아이라이너 아이브로우 아이섀도 블러셔 컨실러 파우더 향수 네일 매니큐어 헤어케어 바디케어 그루밍 전동면도기 고데기 헤어스타일러 미용기기 LED마스크 갈바닉 피부마사지 두피관리",
    electronics_accessories:"소형 전자제품 스피커 블루투스 스피커 이어버드 블루투스 이어폰 헤드폰 마이크 태블릿 USB 허브 USB 메모리 케이블 충전기 보조배터리 웹캠",
    home_appliances_living:"소형가전 선풍기 휴대용 선풍기 탁상용 선풍기 핸디 선풍기 써큘레이터 전기포트 토스터 블렌더 믹서 커피메이커 가습기 제습기 공기청정기 청소기 헤어드라이어"
  }),
  ja:Object.freeze({
    beauty_personal_care:"スキンケア 美容液 アンプル エッセンス 化粧水 保湿 クリーム ローション クレンザー 日焼け止め マスク メイク 化粧品 ヘアケア ボディケア",
    electronics_accessories:"小型電子機器 スピーカー Bluetoothスピーカー イヤホン ヘッドホン マイク タブレット USBハブ USBメモリ ケーブル 充電器 モバイルバッテリー ウェブカメラ",
    home_appliances_living:"小型家電 電気ケトル トースター ブレンダー ミキサー コーヒーメーカー 加湿器 除湿機 空気清浄機 掃除機 ヘアドライヤー"
  }),
  "zh-hans":Object.freeze({
    beauty_personal_care:"护肤 精华 安瓶 爽肤水 保湿 乳霜 乳液 洁面 防晒 面膜 彩妆 化妆品 护发 身体护理",
    electronics_accessories:"小型电子产品 音箱 蓝牙音箱 耳机 蓝牙耳机 头戴耳机 麦克风 平板电脑 USB集线器 U盘 数据线 充电器 充电宝 摄像头",
    home_appliances_living:"小家电 电热水壶 烤面包机 搅拌机 咖啡机 加湿器 除湿机 空气净化器 吸尘器 吹风机"
  }),
  "zh-hant":Object.freeze({
    beauty_personal_care:"護膚 精華 安瓶 化妝水 保濕 乳霜 乳液 潔面 防曬 面膜 彩妝 化妝品 護髮 身體護理",
    electronics_accessories:"小型電子產品 音箱 藍牙音箱 耳機 藍牙耳機 頭戴耳機 麥克風 平板電腦 USB集線器 隨身碟 數據線 充電器 行動電源 網路攝影機",
    home_appliances_living:"小家電 電熱水壺 烤麵包機 攪拌機 咖啡機 加濕器 除濕機 空氣清淨機 吸塵器 吹風機"
  })
});
function focusedCategorySuffix(locale,key){
  const pack=FOCUSED_CATEGORY_SUFFIXES[locale]||FOCUSED_CATEGORY_SUFFIXES[baseLocale(locale)]||FOCUSED_CATEGORY_SUFFIXES.en;
  return text(pack&&pack[key]);
}
function packForLocale(locale){
  const base=LOCAL_QUERY_PACKS[locale]||LOCAL_QUERY_PACKS[baseLocale(locale)]||null;
  if(!base)return null;
  const categories=base.categories.map((value,index)=>{
    const key=CATEGORY_KEYS[index],suffix=focusedCategorySuffix(locale,key);
    return suffix?(value+" "+suffix).replace(/\s+/g," ").trim():value;
  });
  return{commerce:base.commerce,categories};
}
function supplierRoleTerms(locale){return SUPPLIER_ROLE_TERMS[locale]||SUPPLIER_ROLE_TERMS[baseLocale(locale)]||SUPPLIER_ROLE_TERMS.en;}
function localCountryName(country,locale,fallback){
  try{const names=new Intl.DisplayNames([locale],{type:"region"});return text(names.of(country))||fallback||country;}catch(_e){return fallback||country;}
}
function queryCategories(geo){
  const day=Math.floor(Date.now()/86400000),size=LOCAL_QUERY_PACKS.en.categories.length;
  const offset=stableOffset([geo.country,geo.region||"NATIONWIDE",day].join("|"),size);
  const rotated=Array.from({length:size},(_,step)=>(offset+step)%size);
  const weights=geo&&geo.categoryWeights&&typeof geo.categoryWeights==="object"?geo.categoryWeights:{};
  const ranked=rotated.slice().sort((a,b)=>{const aw=Number(weights[CATEGORY_KEYS[a]])||0,bw=Number(weights[CATEGORY_KEYS[b]])||0;return bw-aw||rotated.indexOf(a)-rotated.indexOf(b);});
  const positive=ranked.filter(index=>(Number(weights[CATEGORY_KEYS[index]])||0)>0);
  const defaultFocus=["beauty_personal_care","electronics_accessories","home_appliances_living"]
    .map(key=>CATEGORY_KEYS.indexOf(key))
    .filter(index=>index>=0&&(Number(weights[CATEGORY_KEYS[index]])||0)>=0);
  const neutral=ranked.filter(index=>(Number(weights[CATEGORY_KEYS[index]])||0)>=0);
  const chosen=[];
  for(const index of positive.concat(defaultFocus,neutral,ranked)){
    if(!chosen.includes(index))chosen.push(index);
    if(chosen.length>=5)break;
  }
  while(chosen.length<5&&chosen.length<size){const index=(offset+chosen.length)%size;if(!chosen.includes(index))chosen.push(index);else break;}
  return chosen;
}
async function queriesForLocale(geo,locale,indices){
  const fallbackName=geo.countryName||geo.country;const localName=localCountryName(geo.country,locale,fallbackName);
  const locality=[geo.region&&geo.region!=="NATIONWIDE"?geo.region:"",localName].filter(Boolean).join(" ");
  const pack=packForLocale(locale);
  if(pack){
    return{locale,localName,origin:"static-local-pack",error:null,queries:indices.map(index=>`${locality} ${pack.categories[index%pack.categories.length]} ${supplierRoleTerms(locale)} ${pack.commerce}`.replace(/\s+/g," ").trim())};
  }
  // Distribution supplier research never spends OpenAI credits implicitly.
  // Existing static local-language packs are preferred above; for unsupported
  // locales use the predefined English bridge instead. Administrator-approved
  // one-time assistance has its own guarded API and is not called here.
  const ai={queries:[],origin:"english-language-fallback",error:"automatic_ai_query_disabled_by_policy"};
  const english=LOCAL_QUERY_PACKS.en;const englishName=localCountryName(geo.country,"en",fallbackName);
  const englishLocality=[geo.region&&geo.region!=="NATIONWIDE"?geo.region:"",englishName].filter(Boolean).join(" ");
  return{locale:"en",localName:englishName,origin:"english-language-fallback",error:ai.error,queries:indices.map(index=>`${englishLocality} ${english.categories[index]} ${supplierRoleTerms("en")} ${english.commerce}`.replace(/\s+/g," ").trim())};
}
function safePolicyTargetUrl(value){try{const u=new URL(text(value));if(!["https:","http:"].includes(u.protocol)||u.username||u.password||!u.hostname)return"";u.hash="";return u.toString();}catch(_e){return"";}}
function manualPolicySeeds(geo){const hints=policyHints(geo&&geo.policyHints),out=[];for(const target of hints.manualPriorityTargets){const url=safePolicyTargetUrl(target);if(!url)continue;let title="";try{title=new URL(url).hostname.replace(/^www\./,"");}catch(_e){}out.push({title:title||target,name:title||target,url,link:url,source:"administrator_policy_manual_seed",provider:"administrator",type:"site",payload:{source:"administrator_policy_manual_seed",country:geo.country,region:geo.region||"NATIONWIDE",manualPriority:true}});}return out.slice(0,12);}
function blockedByAdministratorPolicy(item,geo){const hints=policyHints(geo&&geo.policyHints),hay=[item&&item.title,item&&item.name,item&&item.url,item&&item.link,item&&item.supplierOfficialUrl].map(text).join(" ").toLowerCase();if(!hay)return false;return hints.manualBlockedTargets.concat(hints.avoidDirections).some(raw=>{const target=text(raw).toLowerCase();if(!target)return false;const url=safePolicyTargetUrl(target);if(url){try{return hay.includes(new URL(url).hostname.toLowerCase());}catch(_e){return false;}}return target.length>=3&&hay.includes(target);});}

async function discoveryQueryPlan(geo){
  const locales=localeList(geo.country);const indices=queryCategories(geo);
  const selectedLocales=languagePriorityPlan(geo,locales);
  let researchPlan={rows:[],seeds:[],diagnostics:null,version:null};
  if(SupplierResearchPlan&&typeof SupplierResearchPlan.buildPlan==="function"){
    try{researchPlan=SupplierResearchPlan.buildPlan({geo,locales,maxQueries:MAX_PROVIDER_CALLS,seedLimit:Math.min(20,MAX_PAGE_CHECKS)});}catch(_e){researchPlan={rows:[],seeds:[],diagnostics:{error:"research_plan_failed"},version:SupplierResearchPlan.VERSION||null};}
  }
  const bundles=await Promise.all(selectedLocales.map((locale,position)=>{
    const rotated=[indices[position%indices.length],indices[(position+1)%indices.length],indices[(position+2)%indices.length]];
    return queriesForLocale(geo,locale,rotated);
  }));
  const fallbackRows=[];const seen=new Set();
  const addRow=(bundle,queryIndex)=>{
    if(!bundle)return;const query=bundle.queries[queryIndex]||bundle.queries[0];if(!query)return;
    const key=bundle.locale.toLowerCase()+"|"+query.toLowerCase();if(seen.has(key))return;seen.add(key);
    fallbackRows.push({query,locale:bundle.locale,origin:bundle.origin,localName:bundle.localName,localizationError:bundle.error||null});
  };
  bundles.forEach(bundle=>addRow(bundle,0));
  let round=1;
  while(fallbackRows.length<MAX_PROVIDER_CALLS&&round<4){
    for(const bundle of bundles){addRow(bundle,round);if(fallbackRows.length>=MAX_PROVIDER_CALLS)break;}
    round+=1;
  }
  const guidedRows=array(researchPlan&&researchPlan.rows).map(row=>({query:text(row&&row.query),locale:text(row&&row.locale)||locales[0]||"en",origin:text(row&&row.origin)||"searchbank-psom-policy-plan",localName:text(row&&row.localName)||geo.countryName||geo.country,localizationError:text(row&&row.localizationError)||null})).filter(row=>row.query);
  const rows=geo.country==="KR"?guidedRows.concat(fallbackRows):guidedRows.slice(0,2).concat(fallbackRows,guidedRows.slice(2));
  const hints=policyHints(geo&&geo.policyHints),primaryBundle=bundles[0],priorityText=hints.manualPriorityTargets.filter(value=>!safePolicyTargetUrl(value)).concat(hints.priorityDirections).slice(0,3).join(" ");
  if(priorityText){const baseQuery=(guidedRows[0]&&guidedRows[0].query)||(primaryBundle&&primaryBundle.queries[0])||"";const policyQuery=(baseQuery+" "+priorityText).replace(/\s+/g," ").slice(0,900);rows.unshift({query:policyQuery,locale:(guidedRows[0]&&guidedRows[0].locale)||(primaryBundle&&primaryBundle.locale)||locales[0]||"en",origin:"administrator-policy-priority",localName:(guidedRows[0]&&guidedRows[0].localName)||(primaryBundle&&primaryBundle.localName)||geo.countryName||geo.country,localizationError:null});}
  const uniqueRows=[],rowSeen=new Set();for(const row of rows){const key=(row.locale+"|"+row.query).toLowerCase();if(rowSeen.has(key))continue;rowSeen.add(key);uniqueRows.push(row);if(uniqueRows.length>=MAX_PROVIDER_CALLS)break;}
  return{rows:uniqueRows,locales,selectedLocales:uniqueRows.map(row=>row.locale),primaryLocale:locales[0]||"en",categoryIndices:indices,categoryKeys:indices.map(index=>CATEGORY_KEYS[index]),categoryWeights:Object.assign({},geo.categoryWeights||{}),snapshotSeeds:array(researchPlan&&researchPlan.seeds),researchPlanVersion:text(researchPlan&&researchPlan.version)||null,researchDiagnostics:plain(researchPlan&&researchPlan.diagnostics),administratorPolicy:{active:!!(priorityText||hints.manualBlockedTargets.length),priorityTargets:hints.manualPriorityTargets,blockedTargets:hints.manualBlockedTargets,priorityDirections:hints.priorityDirections,avoidDirections:hints.avoidDirections}};
}
function envFirst(){
  for(const name of arguments){const value=text(process.env[name]);if(value)return value;}
  return "";
}
function stripHtml(value){return text(value).replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/\s+/g," ").trim();}
function providerErrorCode(error){
  const code=lower(error&&error.code||error&&error.name||error&&error.message||"provider_error");
  if(/abort|timeout/.test(code))return "timeout";
  const http=code.match(/http[_-]?(\d{3})/);if(http)return "http_"+http[1];
  return code.slice(0,80)||"provider_error";
}
function providerErrorDetail(error){return text(error&&error.detail||error&&error.message).slice(0,240)||null;}
function retryableProviderStatus(value){
  const code=lower(value||"");
  return /^(?:timeout|network_error|fetch_failed|unavailable)$/.test(code)||/^http_(?:401|403|408|409|425|429|5\d\d)$/.test(code)||/(?:econnreset|etimedout|eai_again|socket|network|fetch)/.test(code);
}
function boundedResearchTimeout(value,fallback,min,max){
  const n=Number(value);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
}
function retryableProviderError(error){
  const code=lower(error&&error.code||error&&error.name||error&&error.message||"");
  return /abort|timeout|http[_-]?(401|403|408|409|425|429|5\d\d)/.test(code);
}
function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function fetchJson(url,options,timeoutMs){
  const wait=Math.max(3000,timeoutMs||PROVIDER_FETCH_TIMEOUT);let lastError=null;
  for(let attempt=0;attempt<2;attempt+=1){
    const controller=typeof AbortController!=="undefined"?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),wait):null;
    try{
      const response=await fetch(url,Object.assign({},options||{},{signal:controller?controller.signal:undefined}));
      const raw=await response.text();let body={};try{body=raw?JSON.parse(raw):{};}catch(_e){body={raw:raw.slice(0,500)};}
      if(!response||!response.ok){
        const error=new Error("HTTP_"+(response&&response.status||0));error.code="HTTP_"+(response&&response.status||0);
        error.detail=text(body&&body.error&&body.error.message||body&&body.message||body&&body.error_description||body&&body.raw).slice(0,240);throw error;
      }
      return body;
    }catch(error){
      lastError=error;if(attempt===0&&retryableProviderError(error)){await delay(500);continue;}throw error;
    }finally{if(timer)clearTimeout(timer);}
  }
  throw lastError||new Error("provider_error");
}
function googleKeys(){return{key:envFirst("GOOGLE_CUSTOM_SEARCH_API_KEY","GOOGLE_SEARCH_API_KEY","GOOGLE_API_KEY","GOOGLE_CLOUD_API_KEY"),cx:envFirst("GOOGLE_CSE_ID","GOOGLE_CX","GOOGLE_SEARCH_ENGINE_ID","GOOGLE_CUSTOM_SEARCH_ENGINE_ID","GOOGLE_PROGRAMMABLE_SEARCH_ENGINE_ID")};}
function naverKeys(){return{id:envFirst("NAVER_API_KEY","NAVER_CLIENT_ID","NAVER_SEARCH_CLIENT_ID","NAVER_OPENAPI_CLIENT_ID"),secret:envFirst("NAVER_CLIENT_SECRET","NAVER_API_SECRET","NAVER_SEARCH_CLIENT_SECRET","NAVER_OPENAPI_CLIENT_SECRET")};}
function resultText(item){return [item&&item.title,item&&item.name,item&&item.summary,item&&item.snippet,item&&item.url,item&&item.link].map(text).join(" ");}
function obviousNonCommerceReason(item){
  const rawUrl=first(item&&item.url,item&&item.link);const u=safeHttpUrl(rawUrl);
  if(!u)return "invalid_url";
  const supplierSourceProblem=SupplierSourceGuard.reason(u.toString());
  if(supplierSourceProblem)return supplierSourceProblem;
  if(BLOCKED_DOCUMENT_EXT_RX.test(u.pathname+u.search))return "document_file";
  if(BLOCKED_REFERENCE_HOST_RX.test(u.hostname))return "reference_or_research_host";
  if(CommercialLanding.isComparisonHost(u.toString()))return "price_comparison_service_not_responsible_seller";
  if(Core.isMarketplace(item,u.toString()))return "major_marketplace_or_aggregator";
  const hay=resultText(item);
  if(/\/(?:attachment|tag|author|category|archives?)\//i.test(u.pathname)||/wp-auto-importer|featured-image|첨부파일|꿈\s*해몽|fortune|horoscope/i.test(hay))return "blog_attachment_or_generated_page";
  if(/\/(?:blog|news|article|post|board|bbs)\//i.test(u.pathname)&&!SUPPLIER_TEXT_RX.test(hay)&&!COMMERCE_TEXT_RX.test(hay))return "article_or_blog_page";
  if(NON_COMMERCE_TEXT_RX.test(hay)&&!COMMERCE_TEXT_RX.test(hay))return "non_commerce_document";
  return "";
}
function commerceHeuristicScore(item){
  const rawUrl=first(item&&item.url,item&&item.link);const u=safeHttpUrl(rawUrl);if(!u)return-100;
  const hay=resultText(item);let score=0;
  if(SUPPLIER_TEXT_RX.test(hay))score+=14;
  if(COMMERCE_TEXT_RX.test(hay))score+=5;
  if(/\/(about|company|brand|manufacturer|producer|cooperative|wholesale|distribution|store|shop|catalog)(?:\/|$|[?#])/i.test(u.pathname+u.search))score+=7;
  if(DIRECT_SALE_TEXT_RX.test(hay))score+=5;
  if(PAYMENT_TEXT_RX.test(hay))score+=3;
  if(PRODUCT_DETAIL_URL_RX.test(u.pathname+u.search))score-=8;
  if(obviousNonCommerceReason(item))score-=50;
  return score;
}
function commerceFirst(items){return (items||[]).filter(item=>!obviousNonCommerceReason(item)).sort((a,b)=>commerceHeuristicScore(b)-commerceHeuristicScore(a));}
function guidedResearchResult(item){
  const payload=plain(item&&item.payload),origin=lower([payload.queryOrigin,payload.source,item&&item.source,item&&item.provider,item&&item.generatedBy].filter(Boolean).join(" "));
  // Wikidata and OSM are genuine no-key PUBLIC DIRECTORY sources. Keep their
  // unverified official-site leads available for private evidence inspection
  // after search, never silently promote them to approved responsible sellers.
  return /searchbank-psom-policy-plan|country_discovery|searchbank_snapshot|administrator-policy|sanmaru|wikidata_official_website|osm_mapped_business_official_website|public-business-website-lead|public-company-official-site/.test(origin);
}
function researchFirst(items){
  return (items||[]).filter(item=>{
    const reason=obviousNonCommerceReason(item);
    if(!reason)return true;
    if(!guidedResearchResult(item))return false;
    if(SupplierSourceGuard.reason(first(item&&item.url,item&&item.link)))return false;
    return !["invalid_url","document_file","reference_or_research_host","major_marketplace_or_aggregator"].includes(reason);
  }).sort((a,b)=>commerceHeuristicScore(b)-commerceHeuristicScore(a));
}
async function googleCountrySearch(planRow,geo,limit){
  const query=planRow&&planRow.query||text(planRow);const locale=planRow&&planRow.locale||"en";
  const keys=googleKeys();if(!keys.key||!keys.cx)return{provider:"google",query,locale,status:"not_configured",detail:"GOOGLE_API_KEY_or_GOOGLE_CSE_ID_missing",items:[]};
  const googleLang=googleLocale(locale);const negative=" -filetype:pdf -filetype:doc -filetype:ppt -filetype:xls -wikipedia -wiki -report -research -news";
  const params=new URLSearchParams({key:keys.key,cx:keys.cx,q:(query+negative).slice(0,900),num:String(Math.max(1,Math.min(10,limit||10))),start:"1",safe:"active",filter:"1",hl:googleLang,lr:"lang_"+googleLang});
  if(/^[A-Z]{2}$/.test(geo.country||"")){params.set("gl",geo.country.toLowerCase());params.set("cr","country"+geo.country);}
  try{
    let data;
    try{data=await fetchJson("https://www.googleapis.com/customsearch/v1?"+params.toString(),null,PROVIDER_FETCH_TIMEOUT);}
    catch(error){
      // Some Google language-restrict codes are narrower than real market usage.
      // Keep the local-language query and country scope, but retry once without lr.
      if(providerErrorCode(error)==="http_400"&&params.has("lr")){params.delete("lr");data=await fetchJson("https://www.googleapis.com/customsearch/v1?"+params.toString(),null,PROVIDER_FETCH_TIMEOUT);}
      else throw error;
    }
    const items=researchFirst((Array.isArray(data.items)?data.items:[]).map(row=>{
      const map=row&&row.pagemap||{};const thumb=first(map.cse_image&&map.cse_image[0]&&map.cse_image[0].src,map.cse_thumbnail&&map.cse_thumbnail[0]&&map.cse_thumbnail[0].src);
      return{title:stripHtml(row&&row.title),url:text(row&&row.link),link:text(row&&row.link),summary:stripHtml(row&&row.snippet),snippet:stripHtml(row&&row.snippet),source:"google_country_discovery",provider:"google",type:"web",thumbnail:thumb,image:thumb,payload:{source:"google",country:geo.country,query,queryLocale:locale,queryOrigin:planRow&&planRow.origin||"unknown"}};
    }).filter(row=>row.title&&row.url));
    return{provider:"google",query,locale,status:items.length?"ok":"empty",detail:null,items};
  }catch(error){return{provider:"google",query,locale,status:providerErrorCode(error),detail:providerErrorDetail(error),items:[]};}
}
async function naverCountrySearch(planRow,geo,limit){
  const query=planRow&&planRow.query||text(planRow);const locale=planRow&&planRow.locale||"ko";
  const keys=naverKeys();if(!keys.id||!keys.secret)return{provider:"naver",query,locale,status:"not_configured",detail:"NAVER_API_KEY_or_NAVER_CLIENT_SECRET_missing",items:[]};
  const params=new URLSearchParams({query,display:String(Math.max(1,Math.min(100,limit||20))),start:"1"});
  try{
    const data=await fetchJson("https://openapi.naver.com/v1/search/webkr.json?"+params.toString(),{headers:{"X-Naver-Client-Id":keys.id,"X-Naver-Client-Secret":keys.secret}},PROVIDER_FETCH_TIMEOUT);
    const items=researchFirst((Array.isArray(data.items)?data.items:[]).map(row=>({title:stripHtml(row&&row.title),url:text(row&&row.link),link:text(row&&row.link),summary:stripHtml(row&&row.description),snippet:stripHtml(row&&row.description),source:"naver_country_discovery",provider:"naver",type:"web",payload:{source:"naver",country:geo.country,query,queryLocale:locale,queryOrigin:planRow&&planRow.origin||"unknown"}})).filter(row=>row.title&&row.url));
    return{provider:"naver",query,locale,status:items.length?"ok":"empty",detail:null,items};
  }catch(error){return{provider:"naver",query,locale,status:providerErrorCode(error),detail:providerErrorDetail(error),items:[]};}
}
async function runDirectProviderDiscovery(geo,targetLimit,queryPlan){
  const rows=queryPlan&&queryPlan.rows||[];const tasks=[];const limit=Math.max(1,Math.min(50,Number(targetLimit||20)||20));
  function add(task){if(tasks.length<MAX_PROVIDER_CALLS)tasks.push(task);}
  if(geo.country==="KR"){
    const koreanRows=rows.filter(row=>baseLocale(row&&row.locale)==="ko");
    const bridgeRows=rows.filter(row=>baseLocale(row&&row.locale)!=="ko");
    const naverRows=(koreanRows.length?koreanRows:rows).slice(0,Math.min(4,MAX_PROVIDER_CALLS));
    for(const row of naverRows)add(naverCountrySearch(row,geo,Math.min(20,Math.max(limit,20))));
    // Direct/legacy preview must not bypass country paid-search reservations.
    // Use explicit staged research for Google after the free search rounds.
    void bridgeRows;
  }else{
    // Offshore direct previews use Sanmaru free sources and existing snapshots;
    // Google is only allowed via searchSupplierResearchStep with budget guard.
  }
  if(!tasks.length)return{items:[],trace:[{source:"country-provider",status:"paid_google_deferred_to_budgeted_research",count:0,timeoutMs:PROVIDER_FETCH_TIMEOUT,locales:queryPlan&&queryPlan.locales||[]}]} ;
  const settled=await Promise.all(tasks);
  return{items:researchFirst(settled.flatMap(row=>row.items||[])),trace:settled.map(row=>({source:row.provider,query:row.query,queryLocale:row.locale,queryOrigin:rows.find(plan=>plan.query===row.query&&plan.locale===row.locale)&&rows.find(plan=>plan.query===row.query&&plan.locale===row.locale).origin||"unknown",status:row.status,detail:row.detail||null,count:(row.items||[]).length,timeoutMs:PROVIDER_FETCH_TIMEOUT}))};
}
async function runSanmaruDiscovery(event,geo,targetLimit){
  const queryPlan=await discoveryQueryPlan(geo);let Sanmaru=null;try{Sanmaru=require("./sanmaru_engine_v2");}catch(_e){}
  const providerPromise=runDirectProviderDiscovery(geo,targetLimit,queryPlan);
  const snapshotSeeds=array(queryPlan&&queryPlan.snapshotSeeds);
  const researchTrace={source:"searchbank-psom-policy-plan",status:"ok",count:snapshotSeeds.length,queries:array(queryPlan&&queryPlan.rows).length,version:text(queryPlan&&queryPlan.researchPlanVersion)||null,detail:plain(queryPlan&&queryPlan.researchDiagnostics)};
  if(!Sanmaru||typeof Sanmaru.runEngine!=="function"){
    const provider=await providerPromise,seeds=manualPolicySeeds(geo),items=researchFirst(seeds.concat(snapshotSeeds,provider.items||[])).filter(item=>!blockedByAdministratorPolicy(item,geo));
    return{items,trace:[{source:"administrator-policy",status:seeds.length?"seeded":"empty",count:seeds.length},researchTrace,{source:"sanmaru",status:"unavailable",count:0,locales:queryPlan.locales,selectedLocales:queryPlan.selectedLocales,primaryLocale:queryPlan.primaryLocale}].concat(provider.trace)};
  }
  const tasks=queryPlan.rows.slice(0,MAX_LIVE_QUERIES).map(async row=>{
    const q=row.query;
    try{
      const result=await withTimeout(Sanmaru.runEngine(event||{}, {
        q,query:q,country:geo.country,region:geo.region||undefined,limit:18,candidatePool:48,language:row.locale,locale:row.locale,
        type:"site",channel:"commerce",entity:"supplier",external:"off",directExternal:"0",noExternal:"1",noMedia:"1",deep:"0",timeoutMs:Math.max(8000,DISCOVERY_TIMEOUT-1500),
        from:"regional-brokerage-autoselector",source:"regional-brokerage-autoselector",
        regionalBrokerageSupply:"1",noAnalytics:"1",noRevenue:"1",readOnly:"1",noWrite:"1",noSync:"1",writeMode:"readonly"
      }),DISCOVERY_TIMEOUT);
      const items=researchFirst(extractItems(result));return{row,items,status:items.length?"ok":"empty"};
    }catch(error){return{row,items:[],status:providerErrorCode(error),detail:providerErrorDetail(error)};}
  });
  const [settled,provider]=await Promise.all([Promise.all(tasks),providerPromise]),seeds=manualPolicySeeds(geo);
  const items=researchFirst(seeds.concat(snapshotSeeds,settled.flatMap(x=>x.items||[]),provider.items||[])).filter(item=>!blockedByAdministratorPolicy(item,geo));
  return{items,trace:[{source:"administrator-policy",status:seeds.length?"seeded":"empty",count:seeds.length,blockedTargets:policyHints(geo&&geo.policyHints).manualBlockedTargets.length},researchTrace].concat(settled.map(x=>({source:"sanmaru",query:x.row.query,queryLocale:x.row.locale,queryOrigin:x.row.origin,status:x.status,detail:x.detail||x.row.localizationError||null,count:(x.items||[]).length,timeoutMs:DISCOVERY_TIMEOUT})),provider.trace||[])};
}

function safeHttpUrl(raw){
  try{
    const u=new URL(raw);
    if(u.protocol!=="https:"&&u.protocol!=="http:")return null;
    if(u.username||u.password||!["","80","443"].includes(u.port))return null;
    const host=u.hostname.toLowerCase().replace(/\.$/,"");
    // IP literals (including alternative numeric IPv4 notations), internal
    // domains and metadata endpoints must never be requested by the collector.
    if(!host||host==="localhost"||/(?:^|\.)(?:localhost|local|internal|test|invalid|onion)$/.test(host)||
       /^\d{1,3}(\.\d{1,3}){3}$/.test(host)||host.includes(":")||host==="metadata.google.internal")return null;
    return u;
  }catch(_e){return null;}
}
async function guardedSupplierFetch(url,controller,userAgent){
  let current=safeHttpUrl(url),initial=current;
  if(!current)throw new Error("SUPPLIER_URL_NOT_PUBLIC");
  for(let hop=0;hop<4;hop+=1){
    const response=await fetch(current.toString(),{redirect:"manual",signal:controller.signal,headers:{"user-agent":userAgent}});
    if(![301,302,303,307,308].includes(response.status))return response;
    const location=response.headers.get("location");
    let next=null;try{next=safeHttpUrl(new URL(location,current).toString());}catch(_e){}
    if(!next||!sameSite(initial.toString(),next.toString())||
       (current.protocol==="https:"&&next.protocol!=="https:"))throw new Error("SUPPLIER_REDIRECT_UNSAFE");
    current=next;
  }
  throw new Error("SUPPLIER_REDIRECT_LIMIT");
}
function htmlTextScore(value){
  const t=String(value||"");
  return{
    shipping:/(shipping|delivery|ship to|dispatch|배송|배달|출고|配達|配送|発送|送貨|送货|envío|entrega|livraison|expédition|lieferung|versand|spedizione|bezorging|доставка|توصيل|شحن|डिलीवरी|वितरण|ডেলিভারি|ترسیل|pengiriman|penghantaran|giao hàng|จัดส่ง|usafirishaji)/i.test(t),
    returns:/(return(?:s| policy)?|exchange(?:s)?|반품|교환|返品|交換|退貨|退货|devoluciones|retours|rückgabe|resi|retourneren|возврат|обмен|إرجاع|वापसी|ফেরত|واپسی|pengembalian|pemulangan|đổi trả|คืนสินค้า|marejesho)/i.test(t),
    refund:REFUND_TEXT_RX.test(t),
    exchange:EXCHANGE_TEXT_RX.test(t),
    warranty:WARRANTY_TEXT_RX.test(t),
    tracking:TRACKING_TEXT_RX.test(t),
    deliveryCommitment:DELIVERY_COMMITMENT_TEXT_RX.test(t),
    service:/(customer service|customer support|contact us|support center|help desk|고객센터|고객 지원|문의|カスタマーサービス|お問い合わせ|客服|客戶服務|atención al cliente|servicio al cliente|service client|kundenservice|assistenza clienti|klantenservice|поддержка клиентов|خدمة العملاء|ग्राहक सेवा|কাস্টমার সেবা|کسٹمر سروس|layanan pelanggan|khidmat pelanggan|chăm sóc khách hàng|บริการลูกค้า|huduma kwa wateja)/i.test(t),
    contactChannel:CONTACT_CHANNEL_TEXT_RX.test(t),
    payment:PAYMENT_TEXT_RX.test(t),
    securePayment:/(secure checkout|secure payment|ssl payment|3d secure|pci dss|안전결제|보안결제|安全な支払い|安全支付|pago seguro|paiement sécurisé|sichere zahlung|pagamento sicuro|veilige betaling|безопасная оплата|دفع آمن|सुरक्षित भुगतान|নিরাপদ পেমেন্ট|محفوظ ادائیگی|pembayaran aman|thanh toán an toàn|ชำระเงินปลอดภัย|güvenli ödeme)/i.test(t),
    directSales:DIRECT_SALE_TEXT_RX.test(t),
    legalIdentity:LEGAL_IDENTITY_TEXT_RX.test(t),
    termsPrivacy:TERMS_PRIVACY_TEXT_RX.test(t),
    affiliatePotential:AFFILIATE_TEXT_RX.test(t),
    catalogBreadth:CATALOG_BREADTH_TEXT_RX.test(t),
    supplierRole:SUPPLIER_TEXT_RX.test(t),
    manufacturer:/(manufacturer|factory|제조사|제조업체|メーカー|製造商|制造商|fabricante|fabricant|hersteller|produttore|производитель|مصنع|निर्माता|প্রস্তুতকারক|مینوفیکچرر|produsen|pengeluar|nhà sản xuất|ผู้ผลิต|üretici|mtengenezaji)/i.test(t),
    producer:/(producer|grower|farm|생산자|농장|양식장|生産者|農場|生產者|生产者|productor|producteur|erzeuger|produttore|производитель|منتج|उत्पादक|উৎপাদক|پروڈیوسر|produsen|nhà sản xuất|ผู้ผลิต|mzalishaji)/i.test(t),
    cooperative:/(cooperative|co-op|협동조합|농협|축협|수협|協同組合|合作社|cooperativa|coopérative|genossenschaft|кооператив|تعاونية|सहकारी|সমবায়|کوآپریٹو|koperasi|hợp tác xã|สหกรณ์|kooperatif|ushirika)/i.test(t),
    distributor:/(authorized distributor|local distributor|wholesale distributor|총판|공식 유통|지역 유통|대리점|卸売|販売代理店|經銷商|经销商|distribuidor|distributeur|händler|distributore|distributeur|дистрибьютор|موزع|वितरक|পরিবেশক|ڈسٹری بیوٹر|distributor|pengedar|nhà phân phối|ผู้จัดจำหน่าย|distribütör|msambazaji)/i.test(t),
    retailer:/(responsible seller|official seller|official store|책임 판매|공식 판매처|직영몰|公式販売店|公式ストア|官方商店|vendedor responsable|boutique officielle|offizieller shop|negozio ufficiale|officiële winkel|официальный магазин|بائع مسؤول|متجر رسمي|जिम्मेदार विक्रेता|অফিসিয়াল স্টোর|ذمہ دار فروخت کنندہ|toko resmi|kedai rasmi|cửa hàng chính thức|ร้านค้าอย่างเป็นทางการ|sorumlu satıcı|duka rasmi)/i.test(t),
    official:/(official|authorized|company profile|about us|공식|회사소개|법인|公式|会社概要|官方|企業信息|企业信息|oficial|officiel|offiziell|ufficiale|officieel|официальный|رسمي|आधिकारिक|অফিসিয়াল|آفیشل|resmi|rasmi|chính thức|ทางการ)/i.test(t)
  };
}
function policyPageUrls(html,baseUrl){
  const base=safeHttpUrl(baseUrl);if(!base)return[];
  const out=[],seen=new Set();const rx=/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;let m;
  const shipping=/shipping|delivery|dispatch|배송|配達|配送|livraison|lieferung|env[ií]o|送貨|giao|จัดส่ง|teslimat/i;
  const returns=/returns?|refund|exchange|반품|환불|返品|返金|退貨|退款|devoluc|reembolso|retour|rückgabe|rimborso|استرداد|वापसी|ফেরত|คืนเงิน|iade/i;
  const support=/support|contact|customer|service|고객|문의|客服|お問い合わせ|kundenservice|assistenza|поддержка|دعم|ग्राहक|layan|khách|บริการลูกค้า/i;
  while((m=rx.exec(String(html||"")))){
    const label=stripHtml(m[2]);const href=text(m[1]);if(!POLICY_LINK_TEXT_RX.test(label+" "+href))continue;
    let u;try{u=new URL(href,base.toString());}catch(_e){continue;}
    if(!sameSite(base.toString(),u.toString())||!["http:","https:"].includes(u.protocol))continue;
    u.hash="";const key=u.toString();if(seen.has(key)||key===base.toString())continue;seen.add(key);
    const hay=label+" "+u.pathname;
    out.push({url:key,kind:shipping.test(hay)?"shipping":returns.test(hay)?"returns":support.test(hay)?"support":"other"});
    if(out.length>=30)break;
  }
  // Do not let four privacy/legal pages hide the actual delivery/refund/help
  // policies from the bounded automated check.
  const selected=[],used=new Set();for(const kind of ["shipping","returns","support","other"]){
    const match=out.find(row=>row.kind===kind&&!used.has(row.url));if(match){selected.push(match.url);used.add(match.url);}
  }
  for(const item of out){if(selected.length>=4)break;if(!used.has(item.url)){selected.push(item.url);used.add(item.url);}}
  return selected.slice(0,4);
}
async function fetchPolicyText(url,controller){
  try{
    const response=await guardedSupplierFetch(url,controller,"IGDC-MARU-BrokerageVerifier/1.2 (+https://igdcglobal.com)");
    if(!response.ok)return null;
    const type=String(response.headers.get("content-type")||"");if(!/text\/html|application\/xhtml\+xml/i.test(type))return null;
    const length=Number(response.headers.get("content-length")||0);if(length>250000)return null;
    const html=(await response.text()).slice(0,250000), content=stripHtml(html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi," ")).replace(/\s+/g," ").trim();
    // A live policy link is observable; it is not evidence that the merchant
    // actually honours the policy. Do not treat HTTP errors or thin placeholders
    // as a successfully checked policy.
    return content.length>=100 ? {url:safeHttpUrl(response.url||url).toString(),content} : null;
  }catch(_e){return null;}
}
function publicSellerPolicyChecks(pages, supplierUrl, rawSource){
  const results={shipping:null,returns:null,refund:null,support:null};
  const checks={
    shipping:/shipping|delivery|dispatch|fulfil|ship[-_ ]?to|배송|배달|出荷|発送|配送|送貨|送货|env[ií]o|entrega|livraison|lieferung|versand|spedizione|bezorging|доставка|شحن|توصيل|डिलीवरी|বিতরণ|pengiriman|giao|จัดส่ง|teslimat|usafirishaji/i,
    returns:/return|exchange|refund|cancell|반품|환불|교환|返品|返金|退貨|退款|devoluci|reembolso|retour|remboursement|rückgabe|erstattung|rimborso|возврат|استرداد|إرجاع|वापसी|रिफंड|ফেরত|pengembalian|hoàn|คืนสินค้า|คืนเงิน|iade|marejesho/i,
    refund:/refund|reimburse|환불|返金|退款|reembolso|remboursement|erstattung|rimborso|возмещени|استرداد|रिफंड|ফেরত|pengembalian|hoàn tiền|คืนเงิน|geri.?ödeme/i,
    support:/support|contact|help|customer|service|고객|문의|客服|お問い合わせ|atenci[oó]n|service client|kundendienst|kundenservice|assistenza|klantenservice|поддержка|دعم|خدمة العملاء|ग्राहक|সহায়তা|layanan pelanggan|khách hàng|บริการลูกค้า|müşteri|huduma/i
  };
  for(const page of pages){
    if(!page||!sameSite(supplierUrl,page.url))continue;
    const urlText=new URL(page.url).pathname.replace(/[-_]+/g," ");
    const words=htmlTextScore(page.content);
    for(const kind of Object.keys(results)){
      const relevant=checks[kind].test(urlText);
      // Inspect actual fetched policy body, not just a search snippet or
      // one 'refund' keyword on the merchant homepage.
      const hasDetails=kind==="shipping"?words.shipping&&(/(?:days?|hours?|weeks?|business|domestic|international|country|region|dispatch|shipping cost|배송비|기간|지역|送料|手数料|entrega|d[ií]as|jours|Tage|дней|أيام|दिन|hari|ngày|วัน)/i.test(page.content))
        :kind==="returns"?words.returns&&words.refund
        :kind==="refund"?words.refund&&words.returns
        :words.service&&words.contactChannel;
      if(relevant&&hasDetails&&!results[kind])results[kind]=page.url;
    }
  }
  const source=plain(rawSource);
  const directoryUrl=safeHttpUrl(source.directoryUrl);
  // A directory bridge must have been produced by our real live directory
  // extraction, not by a merchant's self-declared registry flag.
  const directoryCorroborated=source.source==="official_directory_bridge" && !!directoryUrl &&
    !sameSite(directoryUrl.toString(),supplierUrl);
  return {schema:"public-seller-checks.v1",method:"automatic_public_page_inspection",sellerDocumentsRequested:false,
    policyPagesInspected:pages.length,checkedPolicyUrls:pages.map(x=>x.url),
    shippingPolicyUrl:results.shipping,returnsPolicyUrl:results.returns,refundPolicyUrl:results.refund,supportPolicyUrl:results.support,
    externalDirectoryLink:directoryCorroborated?directoryUrl.toString():null,
    sellerIdentityEvidence:directoryCorroborated?"external_public_directory_link":"seller_site_claims_only",
    fraudHistoryStatus:"unverified_not_cleared",performanceStatus:"unverified_not_guaranteed",
    unknownRiskMustRemainPending:true};
}
function flattenJsonLd(value,out){if(!value)return;if(Array.isArray(value)){value.forEach(v=>flattenJsonLd(v,out));return;}if(typeof value!=="object")return;out.push(value);if(Array.isArray(value["@graph"]))flattenJsonLd(value["@graph"],out);}
function jsonLdEvidence(html,geo){
  const nodes=[];const rx=/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;let m;
  while((m=rx.exec(html))){try{flattenJsonLd(JSON.parse(m[1]),nodes);}catch(_e){}}
  let org=false,product=false,offer=false,matchCountry=false,matchRegion=false,detectedCountry="",detectedRegion="",orgName="",orgUrl="",orgType="";
  for(const node of nodes){
    const type=Array.isArray(node["@type"])?node["@type"].join(" "):String(node["@type"]||"");
    if(/Organization|LocalBusiness|Store|Farm|WholesaleStore|OnlineStore|Corporation|Brand/i.test(type)){
      org=true;orgType=orgType||type;orgName=orgName||text(node.name||node.legalName);orgUrl=orgUrl||text(node.url||node.sameAs&&node.sameAs[0]);
    }
    if(/Product|ItemList/i.test(type))product=true;
    if(/Offer|AggregateOffer/i.test(type)||node.offers)offer=true;
    const address=node.address||{};
    const addressCountry=address&&typeof address.addressCountry==="object"?address.addressCountry.name||address.addressCountry.code:address.addressCountry;
    const areaCountry=node.areaServed&&typeof node.areaServed==="object"?node.areaServed.name||node.areaServed.addressCountry:node.areaServed;
    const country=Core.normalizeCountry(addressCountry||areaCountry||node.countryOfOrigin||"");
    const region=Core.normalizeRegion(address.addressRegion||node.areaServedRegion||"",country||geo.country);
    if(country){detectedCountry=detectedCountry||country;if(geo.country&&country===geo.country)matchCountry=true;}
    if(region){detectedRegion=detectedRegion||region;if(geo.region&&region===geo.region)matchRegion=true;}
  }
  return{org,product,offer,matchCountry,matchRegion,country:detectedCountry,region:detectedRegion,orgName,orgUrl,orgType};
}
function sameSite(left,right){
  const a=safeHttpUrl(left),b=safeHttpUrl(right);if(!a||!b)return false;
  const ah=a.hostname.toLowerCase().replace(/^www\./,""),bh=b.hostname.toLowerCase().replace(/^www\./,"");
  return ah===bh||ah.endsWith("."+bh)||bh.endsWith("."+ah);
}
function supplierType(words,ld){
  if(words.cooperative)return"cooperative";
  if(words.producer||/Farm/i.test(ld.orgType||""))return"producer";
  if(words.manufacturer)return"manufacturer";
  if(words.distributor||/Wholesale/i.test(ld.orgType||""))return"regional_distributor";
  if(words.retailer||/Store|LocalBusiness|OnlineStore/i.test(ld.orgType||""))return"responsible_seller";
  return ld.org?"responsible_business":"unclassified";
}
function supplierLandingUrl(finalUrl,ld){
  if(ld.orgUrl&&sameSite(finalUrl.toString(),ld.orgUrl)){const official=safeHttpUrl(ld.orgUrl);if(official)return official.toString();}
  return finalUrl.origin+"/";
}
function researchMissingEvidence(evidence){
  const ev=plain(evidence);const required=[
    ["official_business",ev.official],["responsible_entity",ev.responsibleEntity],["direct_sales",ev.directSales],
    ["supplier_payment",ev.payment],["secure_transport",ev.secureTransport],["shipping_policy",ev.shipping],
    ["return_policy",ev.returns],["refund_policy",ev.refund],["customer_support",ev.service],
    ["contact_channel",ev.contactChannel],["legal_identity",ev.legalIdentity]
  ];
  return required.filter(row=>row[1]!==true).map(row=>row[0]);
}
function researchCandidateShell(item,geo,status,error){
  const originalUrl=Core.externalUrl(item),u=safeHttpUrl(originalUrl);if(!u)return item;
  const sourceBlock=SupplierSourceGuard.reason(u.toString());
  const marketplace=Core.isMarketplace(item,u.toString());const hay=resultText(item);
  const supplierSignal=SUPPLIER_TEXT_RX.test(hay);const commerceSignal=COMMERCE_TEXT_RX.test(hay)||commerceHeuristicScore(item)>=5;
  const researchEligible=!sourceBlock&&!marketplace&&!obviousNonCommerceReason(item)&&(supplierSignal||commerceSignal||guidedResearchResult(item));
  const secureTransport=u.protocol==="https:";const detectedCountry=Core.normalizeCountry(item&&item.distributionMarketCountry||item&&item.sellerMarketCountry||item&&item.marketCountry||item&&item.country||item&&item.geo&&item.geo.country);
  const detectedRegion=Core.normalizeRegion(item&&item.distributionMarketRegion||item&&item.sellerRegion||item&&item.region||item&&item.geo&&item.geo.state,detectedCountry||geo.country);
  const evidence=Object.assign({},item&&item.brokerageVerification||{}, {
    automated:true,inspectedAt:new Date().toISOString(),discoveredFromUrl:originalUrl,inspectedUrl:null,supplierOfficialUrl:u.toString(),
    official:/official|공식|직영|본사|회사소개|사업자/i.test(hay),responsibleEntity:supplierSignal,directSales:commerceSignal,payment:false,secureTransport,
    shipping:/배송|택배|delivery|shipping|출고/i.test(hay),returns:/반품|교환|return|exchange/i.test(hay),refund:/환불|refund/i.test(hay),
    service:/고객센터|문의|customer service|support|contact/i.test(hay),contactChannel:/전화|이메일|문의|contact|고객센터/i.test(hay),legalIdentity:/사업자|법인|회사|corporation|company/i.test(hay),
    marketplace,majorPlatform:marketplace,supplierSourceBlockReason:sourceBlock||null,supplierType:supplierSignal?"research_supplier":(guidedResearchResult(item)?"query_guided_research":"unclassified"),
    supplierReviewEligible:false,supplierResearchEligible:researchEligible,trustEvidenceReady:false,provisionalTrustScore:researchEligible?Math.max(20,Math.min(55,commerceHeuristicScore(item)+28)):0,
    researchStatus:text(status)||"page_check_pending",researchError:text(error).slice(0,180)||null,policyPagesInspected:0,policyUrls:[],
    legalVerificationComplete:false,contractVerificationComplete:false,deliveryPerformanceVerified:false,returnRefundPerformanceVerified:false,supportPerformanceVerified:false,
    publicDirectoryCorroborated:false,publicCountryScopeCorroborated:false,publicShippingPolicyVerified:false,publicReturnRefundPolicyVerified:false,publicCustomerSupportVerified:false,
    publicPolicyChecks:{schema:"public-seller-checks.v1",method:"automatic_public_page_inspection",sellerDocumentsRequested:false,
      sellerIdentityEvidence:"unverified",fraudHistoryStatus:"unverified_not_cleared",performanceStatus:"unverified_not_guaranteed"},
    evidenceGrade:"unverified_public_claims",independentSellerVerified:false,
    privateQueueOnly:true,publicEligible:false
  });
  evidence.researchMissingEvidence=researchMissingEvidence(evidence);
  const title=first(item&&item.supplierName,item&&item.organizationName,item&&item.title,item&&item.name,u.hostname.replace(/^www\./,""));
  const profile={name:title,type:evidence.supplierType,officialUrl:u.toString(),targetCountry:geo.country,targetRegion:geo.region||"NATIONWIDE",detectedCountry:detectedCountry||null,detectedRegion:detectedRegion||null,directSales:evidence.directSales,handlesPayment:false,handlesShipping:evidence.shipping,handlesReturns:evidence.returns,handlesRefunds:evidence.refund,handlesCustomerSupport:evidence.service,responsibleForTransaction:true,adminVerificationRequired:true,performanceVerificationRequired:true,productCatalogImportAllowed:false,researchStatus:evidence.researchStatus};
  return Object.assign({},item,{title,name:title,url:u.toString(),link:u.toString(),supplierOfficialUrl:u.toString(),distributionMarketCountry:detectedCountry||undefined,distributionMarketRegion:detectedRegion||undefined,officialSource:evidence.official,sellerVerified:false,igdcSupplierCandidate:true,igdcProductCandidate:false,supplierProfile:profile,brokerageVerification:evidence,sourceTrust:Math.max(Number(item&&item.sourceTrust||0),Number(evidence.provisionalTrustScore||0)/100)});
}
async function inspectCandidate(item,geo,params){
  const discoveredUrl=Core.externalUrl(item);if(!discoveredUrl)return item;
  const u=safeHttpUrl(discoveredUrl);if(!u)return item;
  const blockedSource=SupplierSourceGuard.reason(u.toString());
  if(blockedSource)return researchCandidateShell(item,geo,"supplier_source_blocked",blockedSource);
  let timer=null;
  try{
    const timeoutMs=boundedResearchTimeout(params&&params.timeoutMs,PAGE_CHECK_TIMEOUT,3500,9000),controller=new AbortController();timer=setTimeout(()=>controller.abort(),timeoutMs);
    const response=await guardedSupplierFetch(u.toString(),controller,"IGDC-MARU-BrokerageVerifier/1.3 (+https://igdcglobal.com)");
    if(isAccessChallengeUrl(response.url||u.toString()))return researchCandidateShell(item,geo,"supplier_access_challenge",null);
    if(!response.ok)return researchCandidateShell(item,geo,"page_http_"+response.status,null);
    const finalUrl=safeHttpUrl(response.url||u.toString());if(!finalUrl)return researchCandidateShell(item,geo,"redirect_url_invalid",null);
    if(SupplierSourceGuard.reason(finalUrl.toString()))return researchCandidateShell(Object.assign({},item,{url:finalUrl.toString(),link:finalUrl.toString()}),geo,"discovery_host_redirect_blocked",null);
    const type=String(response.headers.get("content-type")||"");if(!/text\/html|application\/xhtml\+xml/i.test(type))return researchCandidateShell(item,geo,"non_html_page",type);
    const length=Number(response.headers.get("content-length")||0);if(length>550000)return researchCandidateShell(item,geo,"page_too_large",String(length));
    const html=(await response.text()).slice(0,550000);
    if(isRestrictedProductHtml(html))return researchCandidateShell(item,geo,"supplier_access_restricted_html",null);
    const policyUrls=policyPageUrls(html,finalUrl.toString());
    const policyPages=(await Promise.all(policyUrls.map(url=>fetchPolicyText(url,controller)))).filter(Boolean);
    const policyCheck=publicSellerPolicyChecks(policyPages,finalUrl.toString(),item&&item.payload);
    const logisticsEvidence=CountryLogistics.assess(geo.country,policyPages,finalUrl.toString());
    const combinedHtml=[html].concat(policyPages.map(page=>page.content)).join("\n");
    const words=htmlTextScore(combinedHtml),ld=jsonLdEvidence(html,geo),marketplace=Core.isMarketplace(item,finalUrl.toString());
    logisticsEvidence.sellerAddressCountryClaim=ld.country||null; logisticsEvidence.sellerAddressRegionClaim=ld.region||null;
    const responsibleEntity=(words.supplierRole||ld.org)&&(words.official||ld.org);
    const directSales=words.directSales||ld.product||ld.offer;
    const secureTransport=finalUrl.protocol==="https:";
    const searchText=resultText(item);
    const researchEligible=!marketplace&&!obviousNonCommerceReason(item)&&((responsibleEntity||words.supplierRole||ld.org||SUPPLIER_TEXT_RX.test(searchText))&&(directSales||COMMERCE_TEXT_RX.test(combinedHtml)||COMMERCE_TEXT_RX.test(searchText)));
    const reviewEligible=researchEligible&&responsibleEntity&&directSales&&words.shipping&&(words.returns||words.refund)&&words.service&&(words.payment||words.legalIdentity||ld.org);
    const trustEvidenceReady=reviewEligible&&words.payment&&words.refund&&words.legalIdentity&&words.contactChannel&&secureTransport;
    const detectedCountry=ld.country||Core.normalizeCountry(item.distributionMarketCountry||item.sellerMarketCountry||item.marketCountry||item.country||item.geo&&item.geo.country);
    const detectedRegion=ld.region||Core.normalizeRegion(item.distributionMarketRegion||item.sellerRegion||item.region||item.geo&&item.geo.state,detectedCountry);
    const officialUrl=supplierLandingUrl(finalUrl,ld),typeCode=supplierType(words,ld),now=new Date().toISOString();
    const provisionalTrustScore=Math.max(0,Math.min(100,Math.round(
      (words.official||ld.org?8:0)+(responsibleEntity?14:0)+(directSales?10:0)+(words.payment?8:0)+(secureTransport?5:0)+
      (words.shipping?8:0)+(words.tracking?5:0)+(words.deliveryCommitment?4:0)+(words.returns?8:0)+(words.refund?8:0)+
      (words.service?8:0)+(words.contactChannel?5:0)+(words.legalIdentity||ld.org?7:0)+(words.termsPrivacy?4:0)+(words.warranty?3:0)+
      (detectedCountry&&detectedCountry===geo.country?3:0)-(marketplace?100:0)
    )));
    const provenance=plain(item.payload);
    const publicDirectorySource=
      ((lower(item.provider)==='wikidata'||lower(provenance.source)==='wikidata') &&
        /^https:\/\/www\.wikidata\.org\/entity\/Q\d+$/.test(text(provenance.entity))) ||
      ((lower(item.provider)==='osm'||lower(provenance.source)==='osm') &&
        /^(?:node|way|relation)\/\d+$/.test(text(provenance.osmId)));
    // A linked public directory is corroboration of a WEBSITE LISTING only,
    // NOT legal ownership, inventory, country eligibility or operator approval.
    const corroboratedSource=publicDirectorySource && sameSite(discoveredUrl,officialUrl);
    const evidence=Object.assign({},item.brokerageVerification||{}, {
      automated:true,inspectedAt:now,discoveredFromUrl:discoveredUrl,inspectedUrl:finalUrl.toString(),supplierOfficialUrl:officialUrl,
      official:words.official||ld.org,responsibleEntity,directSales,payment:words.payment,secureTransport,securePaymentSignal:words.securePayment,
      shipping:words.shipping,tracking:words.tracking,deliveryCommitment:words.deliveryCommitment,returns:words.returns,refund:words.refund,exchange:words.exchange,
      service:words.service,contactChannel:words.contactChannel,warranty:words.warranty,termsPrivacy:words.termsPrivacy,legalIdentity:words.legalIdentity||ld.org,
      affiliatePotential:words.affiliatePotential,catalogBreadth:words.catalogBreadth,policyPagesInspected:policyPages.length,policyUrls:policyPages.map(page=>page.url),
      publicPolicyChecks:policyCheck,countryLogistics:logisticsEvidence,
      sellerMarketEvidence:{schema:"igdc-seller-market-claim.v1",targetCountry:geo.country,
        sellerAddressCountryClaim:ld.country||null,verifiedLegalAddress:false,
        crossBorderDeliveryIndependentlyVerified:false,ipBasedMarketAssumption:false},publicDirectoryCorroborated:!!policyCheck.externalDirectoryLink||corroboratedSource,
      publicDirectoryEvidenceType:corroboratedSource?'self_editable_public_website_listing_unverified':(policyCheck.externalDirectoryLink?'linked_directory_unverified':null),
      publicCountryScopeCorroborated:ld.matchCountry===true,
      publicShippingPolicyVerified:!!policyCheck.shippingPolicyUrl,publicReturnRefundPolicyVerified:!!(policyCheck.returnsPolicyUrl&&policyCheck.refundPolicyUrl),
      publicCustomerSupportVerified:!!policyCheck.supportPolicyUrl,
      marketplace,majorPlatform:marketplace,jsonLdOrganization:ld.org,jsonLdProduct:ld.product,jsonLdOffer:ld.offer,supplierType:typeCode,
      supplierReviewEligible:reviewEligible,supplierResearchEligible:researchEligible,trustEvidenceReady,provisionalTrustScore,
      researchStatus:reviewEligible?"evidence_ready_for_review":"evidence_incomplete",researchError:null,
      legalVerificationComplete:false,contractVerificationComplete:false,deliveryPerformanceVerified:false,returnRefundPerformanceVerified:false,supportPerformanceVerified:false,
      evidenceGrade:policyPages.length?"public_policy_pages_checked_claims_unconfirmed":"site_claims_only",independentSellerVerified:false,
      privateQueueOnly:true,publicEligible:false
    });
    evidence.researchMissingEvidence=researchMissingEvidence(evidence);
    const profile={
      name:ld.orgName||first(item&&item.supplierName,item&&item.organizationName,item&&item.title,item&&item.name),type:typeCode,officialUrl,
      targetCountry:geo.country,targetRegion:geo.region||"NATIONWIDE",detectedCountry:detectedCountry||null,detectedRegion:detectedRegion||null,
      directSales,handlesPayment:words.payment,handlesShipping:words.shipping,handlesReturns:words.returns,handlesRefunds:words.refund,handlesCustomerSupport:words.service,
      offersTracking:words.tracking,statesDeliveryCommitment:words.deliveryCommitment,offersWarrantyOrAfterSales:words.warranty,
      catalogBreadthSignal:words.catalogBreadth,affiliatePotential:words.affiliatePotential,countryLogistics:logisticsEvidence,
      responsibleForTransaction:true,adminVerificationRequired:true,performanceVerificationRequired:true,productCatalogImportAllowed:false,
      researchStatus:evidence.researchStatus,researchMissingEvidence:evidence.researchMissingEvidence
    };
    return Object.assign({},item,{
      title:profile.name||first(item&&item.title,item&&item.name),name:profile.name||first(item&&item.name,item&&item.title),url:officialUrl,link:officialUrl,supplierOfficialUrl:officialUrl,
      distributionMarketCountry:detectedCountry||undefined,distributionMarketRegion:detectedRegion||undefined,
      availabilityCountries:item.availabilityCountries||item.shippingCountries||(detectedCountry?[detectedCountry]:undefined),
      availabilityRegions:item.availabilityRegions||item.shippingRegions||(detectedRegion?[detectedRegion]:undefined),
      nationalAvailability:item.nationalAvailability===true||(!detectedRegion&&detectedCountry===geo.country&&ld.matchCountry),
      officialSource:evidence.official,sellerVerified:false,igdcSupplierCandidate:true,igdcProductCandidate:false,supplierProfile:profile,brokerageVerification:evidence,
      shippingAvailable:words.shipping,shippingTrackingAvailable:words.tracking,deliveryCommitmentAvailable:words.deliveryCommitment,
      returnPolicyAvailable:words.returns,refundPolicyAvailable:words.refund,customerServiceAvailable:words.service,paymentAvailable:words.payment,
      sourceTrust:Math.max(Number(item.sourceTrust||0),provisionalTrustScore/100)
    });
  }catch(_e){return researchCandidateShell(item,geo,"page_check_failed",_e&&(_e.code||_e.name||_e.message));}
  finally{if(timer)clearTimeout(timer);}
}
async function inspectLive(items,geo){
  const unique=[];const seen=new Set();
  for(const item of researchFirst(items||[])){
    const url=Core.externalUrl(item);if(!url||seen.has(url))continue;seen.add(url);unique.push(item);if(unique.length>=MAX_PAGE_CHECKS)break;
  }
  return await Promise.all(unique.map(item=>inspectCandidate(item,geo)));
}
function privateReviewPool(rawItems,inspectedItems,geo,limit){
  const inspected=new Map();
  for(const item of inspectedItems||[]){
    const original=text(item&&item.brokerageVerification&&item.brokerageVerification.discoveredFromUrl),official=Core.externalUrl(item);
    if(original)inspected.set(original,item);if(official)inspected.set(official,item);
  }
  const out=[];const seen=new Set();
  for(const raw of researchFirst(rawItems||[])){
    const originalUrl=Core.externalUrl(raw),item=inspected.get(originalUrl)||researchCandidateShell(raw,geo,"page_check_pending",null);
    const evidence=item&&item.brokerageVerification||{},officialUrl=Core.externalUrl(item),profile=item&&item.supplierProfile||{};
    if(!officialUrl||SupplierSourceGuard.reason(officialUrl)||seen.has(officialUrl)||evidence.marketplace===true||(evidence.supplierReviewEligible!==true&&evidence.supplierResearchEligible!==true))continue;
    const sourceText=lower([item.source,item.provider,item.sourceType,item.generatedBy].filter(Boolean).join(" "));
    if(/sanmaru-route|sanmaru-opening|provider-page-window|provider-window|search-route-hint/.test(sourceText))continue;
    const title=first(profile.name,item.title,item.name);if(!title)continue;
    seen.add(officialUrl);
    out.push(Object.assign({},item,{
      title,name:title,url:officialUrl,link:officialUrl,igdcPrivateReviewOnly:true,igdcSupplierCandidate:true,igdcProductCandidate:false,
      igdcCollectionStage:"responsible-supplier-private-discovery",
      igdcCollectionScope:{country:geo.country,region:geo.region||"NATIONWIDE",collectedAt:new Date().toISOString(),locales:localeList(geo.country)},
      brokerageVerification:Object.assign({},evidence,{privateQueueOnly:true,publicEligible:false,obviousNonCommerce:false,researchMissingEvidence:array(evidence.researchMissingEvidence).length?array(evidence.researchMissingEvidence):researchMissingEvidence(evidence)}),
      intermediaryContract:{igdcRole:"distribution_service_intermediary",sellerOfRecord:false,merchantOfRecord:false,inventoryCustody:false,checkoutOnIgdc:false,paymentProcessing:false,fulfillment:false,returnsHandling:false,afterSalesService:false,transactionAtSupplier:true},
      productCatalogImportAllowed:false,productReferenceSelectionRequired:true
    }));
    if(out.length>=limit)break;
  }
  return out;
}

function templateSnapshot(){
  const stored=Core.loadStoredCandidates();
  const templateSource=stored.sources.find(s=>/distribution\.snapshot\.json$/i.test(s.file));
  if(templateSource){try{return JSON.parse(require("fs").readFileSync(templateSource.file,"utf8"));}catch(_e){}}
  const fs=require("fs"),path=require("path");
  for(const root of [process.cwd(),path.resolve(__dirname,"..","..")]){const file=path.join(root,"data","distribution.snapshot.json");try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch(_e){}}
  return null;
}
async function runSelection(event,params){
  const requested=params||{};
  const explicitCountry=Core.normalizeCountry(requested.country||requested.targetCountry);
  const categoryWeights={};for(const key of CATEGORY_KEYS)categoryWeights[key]=Math.max(-20,Math.min(20,Number(requested.categoryWeights&&requested.categoryWeights[key])||0));
  const adminPolicyHints=policyHints(requested.policyHints);
  const geo=explicitCountry?{country:explicitCountry,region:Core.normalizeRegion(requested.region||requested.targetRegion,explicitCountry),city:"",countryName:Core.COUNTRY_NAMES[explicitCountry]||explicitCountry,categoryWeights,signalPlanVersion:text(requested.signalPlanVersion),policyHints:adminPolicyHints}:Object.assign({},Core.parseGeo(event,requested),{categoryWeights,signalPlanVersion:text(requested.signalPlanVersion),policyHints:adminPolicyHints});
  const privateCollection=requested.privateCollection===true||String(requested.privateCollection||"").toLowerCase()==="true";
  const privateLimit=Math.max(1,Math.min(50,Number(requested.privateLimit||requested.maxCandidates||20)||20));
  const key=cacheKey(geo,privateCollection?"private-supplier":"front");const cached=getCache(key);if(cached)return Object.assign({},cached,{meta:Object.assign({},cached.meta||{},{cache:"hit"})});
  const started=Date.now(),stored=Core.loadStoredCandidates();let selected=Core.selection(stored.items,geo),discovery={items:[],trace:[]},checked=[],privateReviewItems=[];
  if((privateCollection||selected.accepted.length<6)&&geo.country!=="GLOBAL"){
    discovery=await runSanmaruDiscovery(event,geo,privateLimit);
    checked=await inspectLive(discovery.items,geo);
    if(privateCollection)privateReviewItems=privateReviewPool(discovery.items,checked,geo,privateLimit);
    else selected=Core.selection(stored.items.concat(checked),geo);
  }
  const template=templateSnapshot();
  const snapshot=!privateCollection&&selected.accepted.length&&template?Core.buildSnapshot(template,selected.accepted,geo,{storedSources:stored.sources,discovery:discovery.trace,stats:selected.stats,elapsedMs:Date.now()-started}):null;
  const result={
    status:"ok",engine:"regional-brokerage-autoselector",version:VERSION,
    geo:{country:geo.country,region:geo.region||null,precision:geo.region?"coarse-region":"country",source:explicitCountry?"explicit-scope":"request-ip"},
    items:privateCollection?[]:selected.accepted.map(x=>x.item),privateReviewItems,snapshot,
    meta:{cache:"miss",discoveryMode:privateCollection?"responsible-supplier":"front-supply",countryLocales:localeList(geo.country),selection:selected.stats,rejections:selected.rejected.slice(0,80),discovery:discovery.trace,
      marketSignals:{applied:Object.values(categoryWeights).some(value=>value!==0),categoryWeights,signalPlanVersion:text(requested.signalPlanVersion),categoryKeys:queryCategories(geo).map(index=>CATEGORY_KEYS[index])},
      administratorPolicy:{applied:adminPolicyHints.priorityDirections.length>0||adminPolicyHints.avoidDirections.length>0||adminPolicyHints.manualPriorityTargets.length>0||adminPolicyHints.manualBlockedTargets.length>0,priorityDirections:adminPolicyHints.priorityDirections,avoidDirections:adminPolicyHints.avoidDirections,manualPriorityTargets:adminPolicyHints.manualPriorityTargets,manualBlockedTargets:adminPolicyHints.manualBlockedTargets,manualPrecedence:true},
      privateReview:{enabled:privateCollection,entityKind:"supplier",raw:discovery.items.length,inspected:checked.length,count:privateReviewItems.length,researchEligible:privateReviewItems.filter(item=>plain(item&&item.brokerageVerification).supplierResearchEligible===true).length,evidenceReady:privateReviewItems.filter(item=>plain(item&&item.brokerageVerification).supplierReviewEligible===true).length,productPageImport:false,publicPublication:false},
      elapsedMs:Date.now()-started,hasSnapshot:!!snapshot}
  };
  return setCache(key,result);
}

// Persisted staged supplier research helpers. Each network lane is executed in a
// separate request so a thorough search can continue for minutes without forcing
// any single Netlify request to race the platform timeout.
function stagedGeo(params){
  const requested=params||{};
  const country=Core.normalizeCountry(requested.country||requested.targetCountry);
  const categoryWeights={};for(const key of CATEGORY_KEYS)categoryWeights[key]=Math.max(-20,Math.min(20,Number(requested.categoryWeights&&requested.categoryWeights[key])||0));
  return {country,region:Core.normalizeRegion(requested.region||requested.targetRegion,country),city:"",countryName:Core.COUNTRY_NAMES[country]||country,categoryWeights,signalPlanVersion:text(requested.signalPlanVersion),policyHints:policyHints(requested.policyHints),scopeAuthority:text(requested.scopeAuthority)||"explicit-request",ignoreRequestGeo:requested.ignoreRequestGeo===true};
}
function compactResearchItem(item){
  const u=Core.externalUrl(item);if(!u)return null;
  return {title:first(item&&item.title,item&&item.name),name:first(item&&item.name,item&&item.title),url:u,link:u,summary:text(item&&item.summary).slice(0,1200),snippet:text(item&&item.snippet).slice(0,1200),source:text(item&&item.source),provider:text(item&&item.provider),type:text(item&&item.type)||"web",thumbnail:first(item&&item.thumbnail,item&&item.image),image:first(item&&item.image,item&&item.thumbnail),sourceTrust:Number(item&&item.sourceTrust||0),payload:Object.assign({},plain(item&&item.payload))};
}
function createSupplierResearchPlan(params){
  const geo=stagedGeo(params);if(!geo.country)return{geo,rows:[],tasks:[],seeds:[],diagnostics:{error:"country_missing"}};
  const locales=localeList(geo.country);let plan={rows:[],seeds:[],diagnostics:null,version:null};
  if(SupplierResearchPlan&&typeof SupplierResearchPlan.buildPlan==="function")plan=SupplierResearchPlan.buildPlan({geo,locales,maxQueries:geo.country==="KR"?30:24,seedLimit:40});
  const rows=[];const seen=new Set();for(const row of array(plan.rows)){const q=text(row&&row.query).replace(/\s+/g," ");if(!q||seen.has(q.toLowerCase()))continue;seen.add(q.toLowerCase());rows.push({query:q,locale:text(row&&row.locale)||locales[0]||"en",origin:text(row&&row.origin)||"searchbank-psom-policy-plan",lane:text(row&&row.lane)||"general",localName:text(row&&row.localName)||geo.countryName||geo.country});}
  const tasks=[];rows.forEach((row,index)=>{if(geo.country==="KR")tasks.push({lane:"naver",rowIndex:index,query:row.query,locale:row.locale,origin:row.origin,supplyLane:row.lane,attempt:0});else tasks.push({lane:"google",rowIndex:index,query:row.query,locale:row.locale,origin:row.origin,supplyLane:row.lane,attempt:0});tasks.push({lane:"sanmaru",rowIndex:index,query:row.query,locale:row.locale,origin:row.origin,supplyLane:row.lane,attempt:0});});
  if(geo.country==="KR")rows.slice(0,8).forEach((row,index)=>tasks.push({lane:"google",rowIndex:index,query:row.query,locale:row.locale,origin:row.origin,supplyLane:row.lane,attempt:0}));
  const seeds=array(plan.seeds).concat(manualPolicySeeds(geo)).map(compactResearchItem).filter(Boolean);
  return{version:VERSION,researchPlanVersion:text(plan.version),geo,locales,rows,tasks,seeds,diagnostics:plain(plan.diagnostics)};
}
async function fetchJsonStaged(url,options,timeoutMs){
  const controller=typeof AbortController!=="undefined"?new AbortController():null;const timer=controller?setTimeout(()=>controller.abort(),Math.max(5000,timeoutMs||18000)):null;
  try{const response=await fetch(url,Object.assign({},options||{},{signal:controller?controller.signal:undefined}));const raw=await response.text();let body={};try{body=raw?JSON.parse(raw):{};}catch(_e){body={raw:raw.slice(0,500)};}if(!response.ok){const error=new Error("HTTP_"+response.status);error.code="HTTP_"+response.status;error.detail=text(body&&body.error&&body.error.message||body&&body.message||body&&body.error_description||body&&body.raw).slice(0,240);throw error;}return body;}finally{if(timer)clearTimeout(timer);}
}
async function stagedNaver(row,geo,limit,timeoutMs,pageInput){
  const keys=naverKeys();if(!keys.id||!keys.secret)return{provider:"naver",status:"not_configured",detail:"NAVER_API_KEY_or_NAVER_CLIENT_SECRET_missing",items:[]};
  const display=Math.max(1,Math.min(100,limit||20)),page=Math.max(1,Math.min(5,Number(pageInput)||1)),start=Math.min(1000,1+(page-1)*display),params=new URLSearchParams({query:row.query,display:String(display),start:String(start)});
  try{const data=await fetchJsonStaged("https://openapi.naver.com/v1/search/webkr.json?"+params.toString(),{headers:{"X-Naver-Client-Id":keys.id,"X-Naver-Client-Secret":keys.secret}},boundedResearchTimeout(timeoutMs,7500,5000,10000));const items=researchFirst(array(data.items).map(x=>({title:stripHtml(x&&x.title),url:text(x&&x.link),link:text(x&&x.link),summary:stripHtml(x&&x.description),snippet:stripHtml(x&&x.description),source:"naver_country_discovery",provider:"naver",type:"web",payload:{source:"naver",country:geo.country,query:row.query,queryLocale:row.locale,queryOrigin:row.origin,supplyLane:row.supplyLane||"general"}})).filter(x=>x.title&&x.url));return{provider:"naver",status:items.length?"ok":"empty",detail:null,items};}catch(error){return{provider:"naver",status:providerErrorCode(error),detail:providerErrorDetail(error),items:[]};}
}
async function stagedGoogle(row,geo,limit,timeoutMs,pageInput){
  const keys=googleKeys();if(!keys.key||!keys.cx)return{provider:"google",status:"not_configured",detail:"GOOGLE_API_KEY_or_GOOGLE_CSE_ID_missing",items:[]};
  const lang=googleLocale(row.locale||"en"),params=new URLSearchParams({key:keys.key,cx:keys.cx,q:(row.query+" -filetype:pdf -filetype:doc -filetype:ppt -filetype:xls -wikipedia -wiki -report -research -news").slice(0,900),num:String(Math.max(1,Math.min(10,limit||10))),start:String(Math.min(91,1+(Math.max(1,Math.min(10,Number(pageInput)||1))-1)*10)),safe:"active",filter:"1",hl:lang});if(/^[A-Z]{2}$/.test(geo.country||"")){params.set("gl",geo.country.toLowerCase());params.set("cr","country"+geo.country);}
  try{const data=await fetchJsonStaged("https://www.googleapis.com/customsearch/v1?"+params.toString(),null,boundedResearchTimeout(timeoutMs,7500,5000,10000));const items=researchFirst(array(data.items).map(x=>{const map=x&&x.pagemap||{},thumb=first(map.cse_image&&map.cse_image[0]&&map.cse_image[0].src,map.cse_thumbnail&&map.cse_thumbnail[0]&&map.cse_thumbnail[0].src);return{title:stripHtml(x&&x.title),url:text(x&&x.link),link:text(x&&x.link),summary:stripHtml(x&&x.snippet),snippet:stripHtml(x&&x.snippet),source:"google_country_discovery",provider:"google",type:"web",thumbnail:thumb,image:thumb,payload:{source:"google",country:geo.country,query:row.query,queryLocale:row.locale,queryOrigin:row.origin,supplyLane:row.supplyLane||"general"}};}).filter(x=>x.title&&x.url));return{provider:"google",status:items.length?"ok":"empty",detail:null,items};}catch(error){return{provider:"google",status:providerErrorCode(error),detail:providerErrorDetail(error),items:[]};}
}
async function stagedSanmaru(event,row,geo,limit,timeoutMs,externalFallback){
  let Sanmaru=null;try{Sanmaru=require("./sanmaru_engine_v2");}catch(_e){}if(!Sanmaru||typeof Sanmaru.runEngine!=="function")return{provider:"sanmaru",status:"unavailable",detail:null,items:[]};
  // Supplier automation owns its paid search budget.  External Sanmaru
  // fallback could secretly invoke Google/Bing outside that budget, even
  // when scheduled search tasks explicitly exclude Google. Fail closed.
  const allowExternal=false;
  // The engine resolves its working country from event.queryStringParameters,
  // rather than params.country. A scheduled country must NEVER inherit the
  // server/visitor IP or an English locale (which otherwise defaults to US).
  const scopedEvent=geo.ignoreRequestGeo===true && /^[A-Z]{2}$/.test(geo.country)
    ? Object.assign({},event||{},{queryStringParameters:Object.assign({},plain(event&&event.queryStringParameters),{country:geo.country})})
    : (event||{});
  try{
    const wait=boundedResearchTimeout(timeoutMs,7500,5000,10000);
    const result=await withTimeout(Sanmaru.runEngine(scopedEvent,{q:row.query,query:row.query,country:geo.country,targetCountry:geo.country,queryCountry:geo.country,region:geo.region||undefined,limit:Math.min(20,limit||18),candidatePool:allowExternal?72:48,language:row.locale,locale:row.locale,type:"site",channel:"commerce",entity:"supplier",external:allowExternal?"force":"off",directExternal:allowExternal?"1":"0",noExternal:allowExternal?"0":"1",noMedia:"1",deep:allowExternal?"1":"0",timeoutMs:wait,from:"regional-brokerage-autoselector-staged",source:"regional-brokerage-autoselector-staged",regionalBrokerageSupply:"1",scopeAuthority:geo.scopeAuthority||"explicit-request",ignoreRequestGeo:geo.ignoreRequestGeo===true,noAnalytics:"1",noRevenue:"1",readOnly:"1",noWrite:"1",noSync:"1",writeMode:"readonly"}),wait+800);
    const rawItems=extractItems(result),items=researchFirst(rawItems);
    const blocked=String(result&&result.status||'').toLowerCase()==='blocked';
    const reason=String(result&&result.meta&&result.meta.reason||'').slice(0,100);
    return {provider:'sanmaru',status:blocked?(reason==='rate_limit'?'rate_limit':'blocked'):items.length?'ok':'empty',
      detail:blocked?reason:allowExternal?'external_fallback_enabled':null,items,
      rawReturned:rawItems.length,filterRejected:Math.max(0,rawItems.length-items.length)};
  }catch(error){return{provider:'sanmaru',status:providerErrorCode(error),detail:providerErrorDetail(error),items:[]};}
}
function directoryBridgeCandidate(label,url,sourceUrl,geo,row){
  const clean=stripHtml(label).replace(/\s+/g," ").trim();
  if(!clean||clean.length<2||clean.length>180)return null;
  const u=safeHttpUrl(url);if(!u)return null;
  const host=lower(u.hostname);
  if(/(?:facebook|instagram|youtube|youtu\.be|twitter|x\.com|pinterest|tiktok|linkedin|naver\.com|daum\.net|google\.|kakao\.|blog\.|news\.)/i.test(host))return null;
  if(/\.(?:pdf|hwp|hwpx|docx?|xlsx?|pptx?|zip)(?:$|[?#])/i.test(u.toString()))return null;
  const hay=lower(clean+" "+u.pathname);
  if(!/(?:농장|농원|농협|축협|수협|산림조합|영농조합|협동조합|농업회사|생산자|제조|공장|기업|회사|공식몰|쇼핑몰|직매장|로컬푸드|farm|grower|producer|manufacturer|factory|cooperative|company|official\s*(?:shop|store)|online\s*(?:shop|store)|direct\s*sale)/i.test(hay))return null;
  return compactResearchItem({title:clean,name:clean,url:u.toString(),link:u.toString(),source:"official_directory_bridge",provider:"directory-bridge",type:"site",summary:"Official directory outbound supplier candidate",payload:{source:"official_directory_bridge",directoryUrl:sourceUrl,country:geo.country,region:geo.region||"NATIONWIDE",query:row.query,queryLocale:row.locale,queryOrigin:row.origin,supplyLane:row.supplyLane||"public_directory_bridge"}});
}
async function bridgeOfficialDirectory(item,geo,row,max){
  const sourceUrl=Core.externalUrl(item),source=safeHttpUrl(sourceUrl);if(!source)return[];
  const controller=typeof AbortController!=="undefined"?new AbortController():null,timer=controller?setTimeout(()=>controller.abort(),8000):null;
  try{
    const response=await fetch(source.toString(),{redirect:"follow",signal:controller?controller.signal:undefined,headers:{"user-agent":"IGDC-MARU-OfficialDirectoryBridge/1.0 (+https://igdcglobal.com)",accept:"text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"}});
    if(!response.ok)return[];const type=text(response.headers.get("content-type"));if(!/text\/html|application\/xhtml\+xml/i.test(type))return[];
    const length=Number(response.headers.get("content-length")||0);if(length>450000)return[];
    const html=(await response.text()).slice(0,450000),base=response.url||source.toString(),out=[],seen=new Set(),rx=/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;let match;
    while((match=rx.exec(html))){
      const target=absoluteHttpUrl(base,match[1]);if(!target||sameSite(base,target))continue;
      const candidate=directoryBridgeCandidate(match[2],target,base,geo,row);if(!candidate)continue;
      const key=lower(candidate.url);if(seen.has(key))continue;seen.add(key);out.push(candidate);if(out.length>=Math.max(3,Math.min(16,Number(max)||10)))break;
    }
    return out;
  }catch(_error){return[];}finally{if(timer)clearTimeout(timer);}
}

async function searchSupplierResearchStep(event,params){
  const geo=stagedGeo(params),task=plain(params&&params.task),row={query:text(task.query),locale:text(task.locale)||"en",origin:text(task.origin)||"searchbank-psom-policy-plan",supplyLane:text(task.supplyLane)||"general"};
  const providerTimeoutMs=boundedResearchTimeout(params&&params.timeoutMs,7500,5000,10000);
  const searchPage=Math.max(1,Number(task.searchPage||task.researchRound)||1);
  let result;
  if(task.lane==="naver")result=await stagedNaver(row,geo,Math.max(20,Number(params&&params.limit)||20),providerTimeoutMs,searchPage);
  else if(task.lane==="google"){
    // One atomic budget across all manual clicks, scheduled rounds and deploys.
    // Google is never called before this server-side country reservation.
    const PaidBudget=require('./lib/commerce-country-paid-search-budget.v1');
    const billKind=plain(params).billingActor==='auto'?'auto':'manual';
    const keys=googleKeys();
    if(!keys.key||!keys.cx)result={provider:'google',status:'not_configured',detail:'GOOGLE_API_KEY_or_GOOGLE_CSE_ID_missing',items:[]};
    else{
      const reserve=await PaidBudget.reserve(geo.country,billKind);
      if(!reserve.allowed)result={provider:'google',status:reserve.reason,detail:'유료 검색 한도 또는 API 권한으로 호출하지 않음',items:[]};
      else{
        try{
          result=await stagedGoogle(row,geo,Math.min(10,Number(params&&params.limit)||10),providerTimeoutMs,searchPage);
        }catch(error){result={provider:'google',status:'request_unknown',detail:'요청 완료 여부 불명확',items:[]};}
        // Failure to record settlement must remain visible and must not enable
        // a second paid request. The pending reservation remains safely held.
        await PaidBudget.settle(geo.country,reserve.token,result.status);
      }
    }
  }else result=await stagedSanmaru(event,row,geo,Math.max(18,Number(params&&params.limit)||18),providerTimeoutMs,params&&params.externalFallback===true);
  let items=researchFirst(result.items||[]).filter(item=>!blockedByAdministratorPolicy(item,geo)).map((item)=>{const compact=compactResearchItem(item);if(compact){compact.payload=Object.assign({},plain(compact.payload),{supplyLane:row.supplyLane});}return compact;}).filter(Boolean);
  let bridged=[];
  if(row.supplyLane==="public_directory_bridge"&&items.length){bridged=await bridgeOfficialDirectory(items[0],geo,row,12);items=items.concat(bridged);}
  return{ok:true,version:VERSION,task:Object.assign({},task),status:result.status,detail:result.detail||null,items,trace:{source:result.provider,query:row.query,queryLocale:row.locale,queryOrigin:row.origin,supplyLane:row.supplyLane,status:result.status,detail:result.detail||null,count:items.length,rawReturned:Number(result.rawReturned||0),rejectedBySearchFilter:Number(result.filterRejected||0),
    directoryBridgeCount:bridged.length,externalFallback:false,externalPaidProvidersBlocked:true,scopeAuthority:geo.scopeAuthority||"explicit-request",targetCountry:geo.country,selectedCountryBoundToSearch:geo.ignoreRequestGeo===true,timeoutMs:providerTimeoutMs,searchPage}};
}
function prepareSupplierInspectionPool(rawItems,params){
  const geo=stagedGeo(params),limit=Math.max(10,Math.min(100,Number(params&&params.limit)||60)),out=[],seen=new Set(),hostCounts=new Map();
  for(const item of researchFirst(rawItems||[])){const url=Core.externalUrl(item);if(!url||seen.has(url)||blockedByAdministratorPolicy(item,geo))continue;let host="";try{host=new URL(url).hostname.toLowerCase();}catch(_e){}const count=hostCounts.get(host)||0;if(count>=3)continue;seen.add(url);hostCounts.set(host,count+1);out.push(compactResearchItem(item));if(out.length>=limit)break;}return out.filter(Boolean);
}
async function inspectSupplierResearchStep(rawItems,params){const geo=stagedGeo(params),timeoutMs=boundedResearchTimeout(params&&params.timeoutMs,6500,3500,9000),items=array(rawItems).slice(0,3);const inspected=await Promise.all(items.map(item=>inspectCandidate(item,geo,{timeoutMs})));return{ok:true,version:VERSION,items:inspected,timeoutMs};}
function buildSupplierReviewPool(rawItems,inspectedItems,params){const geo=stagedGeo(params),limit=Math.max(1,Math.min(100,Number(params&&params.limit)||40));return privateReviewPool(rawItems,inspectedItems,geo,limit);}



// Product-reference research. This stage is private and review-only: it reads
// official seller pages, extracts real product names/images/original links, and
// never publishes or downloads third-party images into IGDC storage.
function decodeHtmlValue(value){
  return String(value||"").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").trim();
}
function absoluteHttpUrl(baseUrl,raw){
  const value=decodeHtmlValue(raw);if(!value)return"";
  try{const u=new URL(value,baseUrl);if(!["http:","https:"].includes(u.protocol)||u.username||u.password||!u.hostname)return"";u.hash="";return u.toString();}catch(_e){return"";}
}
function metaContent(html,names){
  const source=String(html||"");
  for(const name of array(names)){
    const escaped=String(name).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const patterns=[
      new RegExp('<meta\\b[^>]*(?:property|name)\\s*=\\s*["\\\']'+escaped+'["\\\'][^>]*content\\s*=\\s*["\\\']([^"\\\']+)["\\\'][^>]*>','i'),
      new RegExp('<meta\\b[^>]*content\\s*=\\s*["\\\']([^"\\\']+)["\\\'][^>]*(?:property|name)\\s*=\\s*["\\\']'+escaped+'["\\\'][^>]*>','i')
    ];
    for(const rx of patterns){const m=source.match(rx);if(m&&m[1])return decodeHtmlValue(m[1]);}
  }
  return"";
}
function canonicalPageUrl(html,baseUrl){
  const m=String(html||"").match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*["']([^"']+)["'][^>]*>|<link\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["']canonical["'][^>]*>/i);
  return absoluteHttpUrl(baseUrl,m&&(m[1]||m[2]))||baseUrl;
}
function jsonLdNodesDeep(html){
  const roots=[],rx=/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;let m;
  while((m=rx.exec(String(html||"")))){try{roots.push(JSON.parse(m[1]));}catch(_e){}}
  const out=[],seen=new Set();
  function walk(value,depth){
    if(depth>8||value==null)return;
    if(Array.isArray(value)){value.forEach(v=>walk(v,depth+1));return;}
    if(typeof value!=="object")return;
    if(!seen.has(value)){seen.add(value);out.push(value);}
    for(const [key,child] of Object.entries(value)){if(["image","logo","review","offers","brand","seller","itemListElement","item","mainEntity","@graph"].includes(key)||depth<3)walk(child,depth+1);}
  }
  roots.forEach(v=>walk(v,0));return out;
}
function nodeType(node){return array(node&&node["@type"]).concat(typeof(node&&node["@type"])==="string"?[node["@type"]]:[]).join(" ");}
function imageFromValue(value,baseUrl){
  const values=array(value);if(!values.length&&value!=null)values.push(value);
  for(const row of values){
    const raw=typeof row==="string"?row:first(row&&row.url,row&&row.contentUrl,row&&row.thumbnailUrl,row&&row["@id"]);
    const url=absoluteHttpUrl(baseUrl,raw);if(url&&isProductImageUrl(url))return url;
  }
  return"";
}
function isProductImageUrl(url){
  const low=text(url).toLowerCase();if(!/^https?:\/\//.test(low))return false;
  if(/\.(?:css|js|mjs|json|xml|map|txt|pdf|zip|svg)(?:$|[?#])/i.test(low))return false;
  if(/(?:^|[\/_\-.])(logo|favicon|icon|sprite|avatar|profile|banner|header|footer|brandmark|placeholder|no[-_]?image|blank|spacer|transparent|loading|1x1)(?:[\/_\-.]|$)/i.test(low))return false;
  // These are page controls, not merchandise photos. Previous imports had
  // "btn_h_sch.gif" saved as the image of unrelated Vitatra products.
  if(/(?:^|[\/_\-.])(?:btn[_-]|button[s]?|search[_-]?btn|zoom[_-]?btn|keep[_-]?shopping|reorder|share[_-]?btn|cart[_-]?btn|nav[_-]?btn|ui[_-]?image|magnifier)(?:[\/_\-.]|[a-z0-9])/i.test(low))return false;
  if(/\/(?:shop_assets\/img\/btn|assets?\/img\/btn|images?\/buttons?|static\/icons?|img\/common\/btn)\//i.test(low))return false;
  return true;
}
function imageAttrFromHtml(fragment,baseUrl){
  const source=String(fragment||"");
  // Check real merchandise image attributes before the ordinary `src` field:
  // many storefronts keep a loader/spacer in src and the actual photo in
  // data-original, data-zoom-image, srcset, or a gallery-specific attribute.
  const attrs=["data-product-image","data-zoom-image","data-large-image","data-big-image",
    "data-full-image","data-zoom-src","data-fancybox-src","data-gallery-image","data-original","data-lazy-src","data-lazy","data-echo",
    "data-image","data-thumb","data-src","data-srcset","srcset","src"];
  for(const attr of attrs){
    const escaped=attr; // Attribute names above contain no regex metacharacters.
    const rx=new RegExp("(?:^|[\\s<])"+escaped+"\\s*=\\s*[\\\"']([^\\\"']+)[\\\"']","gi");
    let m;
    while((m=rx.exec(source))){
      const values=attr.endsWith("srcset")?String(m[1]).split(",").map(v=>v.trim().split(/\s+/)[0]):[m[1]];
      for(const value of values){if(!value||/^data:/i.test(value))continue;
        const url=absoluteHttpUrl(baseUrl,value);if(url&&isProductImageUrl(url))return url;
      }
    }
  }
  const css=source.match(/background-image\s*:\s*url\(\s*[\"']?([^\"')\s]+)[\"']?\s*\)/i);
  if(css){const url=absoluteHttpUrl(baseUrl,css[1]);if(url&&isProductImageUrl(url))return url;}
  return"";
}

// Detail images may be lazy-loaded or represented by zoom/gallery fields.
// Only inspect the actual product-detail region and never borrow a site logo,
// navigation graphic, generic category banner, or unrelated gallery image.
function detailProductImageFromHtml(html,pageUrl,confirmedName) {
  const source=String(html||''),normalized=normalizedPresentationTitle(confirmedName||'');
  const tagRx=/<img\b[^>]{1,2500}>/gi;let match;
  while((match=tagRx.exec(source))){
    const tag=match[0],before=source.slice(Math.max(0,match.index-300),match.index),
      altMatch=tag.match(/\b(?:alt|title)\s*=\s*["']([^"']+)["']/i),alt=normalizedPresentationTitle(altMatch&&altMatch[1]),
      merchandiseContext=/(?:product|goods|item|detail|gallery|zoom|main)[_-]?(?:image|photo|pic|thumb|view|visual|area|wrap)|(?:goods|product|item)[_-]?(?:detail|gallery|image)|\bitemprop\s*=\s*["']image["']/i.test(tag+' '+before);
    if(!(normalized&&alt&&alt===normalized)&&!merchandiseContext)continue;
    const img=imageAttrFromHtml(tag,pageUrl);
    if(img&&isProductImageUrl(img))return img;
  }
  return '';
}
function isNonCommercialReferencePage(html,pageUrl) {
  if(ProductRanking.isNonCommercialReferenceUrl(pageUrl))return true;
  const source=String(html||''),nodes=jsonLdNodesDeep(source),types=nodes.map(nodeType).join(' '),
    scholarly=/(?:ScholarlyArticle|Report|Thesis|Dataset|ResearchProject|DigitalDocument)/i.test(types),
    commerceNode=nodes.some(node=>/\bProduct\b/i.test(nodeType(node))&&(node.offers||node.price)),
    institutional=/(?:copyright licen[cs]e|cite this content|permanent link|short abstract|place of publication|institutional repository|dublin core|dc\.creator)/i.test(source.slice(0,140000)),
    purchase=/(?:add\s*to\s*cart|buy\s*(?:now|ebook|book)|purchase\s*(?:ebook|book|now)|checkout|장바구니|바로구매|결제하기|購入する|カートに入れる)/i.test(source.slice(0,200000));
  return !commerceNode&&!purchase&&scholarly&&institutional;
}
function isProductDetailUrl(url){return ProductRanking.isSpecificProductUrl(url);}

function isScriptArtifactName(value){
  const raw=String(value||"");
  return /(?:\br\.push\s*\(|\b(?:item|product|goods)\.[a-z_$][\w$]*|document\.|window\.|function\s*\(|=>|<\/?script\b|getCurrency\s*\()/i.test(raw);
}
function meaningfulProductName(value){
  const name=stripHtml(value).replace(/\s+/g," ").trim();
  if(!name||name.length<2||name.length>220||isScriptArtifactName(name))return"";
  if(/^(?:상품|제품|상품목록|제품목록|제품별|브랜드별|카테고리|전체상품|전체보기|보기|상세|더보기|구매|결과|검색|검색결과|로그인|로그아웃|회원가입|마이페이지|장바구니|주문조회|상품\s*삭제|최근\s*검색어\s*전체삭제|전체삭제|품절|shop|store|view|detail|list|result|results|login|logout|cart|search)$/i.test(name))return"";
  if(/^(?:new|best|sale|event|기획전|이벤트|추천상품)$/i.test(name))return"";
  // Do not promote site navigation / CTA copy to a merchandise title.
  if(/^(?:keep\s*shopping|continue\s*shopping|re[- ]?order|shop\s*now|buy\s*now|add\s*to\s*cart|view\s*(?:all|more|details?|product)|learn\s*more|read\s*more|product\s*information|product\s*details?|check\s*price|shopping\s*cart|weiter\s*einkaufen|continuar\s*comprando|poursuivre\s*les\s*achats|구매하기|계속\s*쇼핑|상품\s*보기|상품\s*정보|제품\s*정보|쇼핑\s*계속|재주문)$/i.test(name))return"";
  return name;
}
function normalizedPresentationTitle(value){return lower(stripHtml(value)).replace(/[^0-9a-z가-힣]+/g,"").slice(0,220);}
function providerEquivalentTitle(value,supplierName){
  const titleKey=normalizedPresentationTitle(value),supplierKey=normalizedPresentationTitle(supplierName);
  if(!titleKey)return true;
  if(supplierKey&&titleKey===supplierKey)return true;
  return /^(?:officialsite|officialwebsite|homepage|home|website|travelagency|travelcompany|touroperator|bookingservice|공식홈페이지|공식사이트|홈페이지|여행사|관광회사|관광업체|투어운영사)$/.test(titleKey);
}
function travelInventoryUrl(value){
  try{
    const path=lower(new URL(value).pathname);
    return /\/(?:hotels?|resorts?|rooms?|stays?|propert(?:y|ies)|activit(?:y|ies)|attractions?|experiences?|tours?|tickets?|cruises?|packages?|car-rental|cars|golf-course|tee-time|ski-resort|spa|wellness|marina|boat-tour|yacht-charter|diving|surfing|rafting|restaurants?|dining|reservation|booking)(?:\/|$)/i.test(path);
  }catch(_e){return false;}
}
function travelInventoryNodeType(node){
  return /\b(?:Product|Hotel|HotelRoom|Room|LodgingBusiness|Resort|Hostel|Accommodation|VacationRental|Campground|TouristAttraction|TouristTrip|Trip|Event|Service)\b/i.test(nodeType(node));
}
function travelDetailEvidence(html,pageUrl,exact){
  const source=String(html||""),canonical=ProductRanking.canonicalProductUrl(pageUrl),nodes=jsonLdNodesDeep(source);
  let structured=false;
  for(const node of nodes){
    if(!travelInventoryNodeType(node))continue;
    const name=meaningfulProductName(first(node&&node.name,node&&node.headline));
    if(!name)continue;
    const explicit=first(node&&node.url,node&&node["@id"],plain(node&&node.mainEntityOfPage)["@id"]),resolved=ProductRanking.canonicalProductUrl(absoluteHttpUrl(pageUrl,explicit)||canonical);
    if(resolved&&canonical&&resolved!==canonical)continue;
    const offer=productOffer(node),image=imageFromValue(node&&node.image,pageUrl);
    if(image||node&&node.offers||offer.price){structured=true;break;}
  }
  const visible=stripHtml(source.slice(0,700000));
  const bookingAction=/(?:book\s*now|reserve\s*now|check\s*availability|select\s*(?:a\s*)?room|choose\s*(?:a\s*)?room|buy\s*(?:a\s*)?ticket|tickets?\s*(?:from|available)|예약하기|예약\s*가능|객실\s*선택|객실\s*예약|예매하기|티켓\s*구매|입장권\s*구매)/i.test(visible);
  // A title/image pair on the current URL is not enough for travel. Provider,
  // destination and category pages also have OG titles/images. Require structured
  // inventory or an actual reservation/ticket action on the same detail page.
  return {verified:structured||bookingAction,source:structured?"structured_inventory":(bookingAction?"booking_action":"unverified")};
}
function nearbyProductName(fragment,inner){
  const direct=meaningfulProductName(inner);if(direct)return direct;
  const source=String(fragment||""),imgAlt=source.match(/<img\b[^>]*(?:alt|title)\s*=\s*["']([^"']+)["'][^>]*>/i);
  const alt=meaningfulProductName(imgAlt&&imgAlt[1]);if(alt)return alt;
  const patterns=[
    /<(?:strong|em|span|div|p)\b[^>]*class\s*=\s*["'][^"']*(?:item[_-]?name|goods[_-]?name|prd[_-]?name|product[_-]?name|name)[^"']*["'][^>]*>([\s\S]{1,500}?)<\/(?:strong|em|span|div|p)>/i,
    /(?:data-goods-name|data-product-name|title)\s*=\s*["']([^"']+)["']/i
  ];
  for(const rx of patterns){const m=source.match(rx),name=meaningfulProductName(m&&m[1]);if(name)return name;}
  return"";
}
// Evidence must come from the current *individual* detail page rather than an
// unrelated navigation image or a different product in a carousel. No seller,
// country or language is hard-coded into this global research guard.
function detailProductEvidence(html,pageUrl,canonical){
  const source=String(html||""),pageProductUrl=ProductRanking.canonicalProductUrl(canonical||pageUrl);
  const nodes=jsonLdNodesDeep(source).filter(node=>/\bProduct\b/i.test(nodeType(node)));
  let structuredName="",structuredImage="",structuredOffer=null;
  for(const node of nodes){
    const rawUrl=first(node.url,node["@id"],plain(node.mainEntityOfPage)["@id"]),nodeUrl=ProductRanking.canonicalProductUrl(absoluteHttpUrl(pageUrl,rawUrl));
    if(nodeUrl&&nodeUrl!==pageProductUrl)continue;
    // On a detail page a single Product node without an explicit URL is also
    // usable; multiple unrelated Product nodes must identify their URLs.
    if(!nodeUrl&&nodes.length!==1)continue;
    const name=meaningfulProductName(first(node.name,node.headline));
    if(!name||ProductRanking.isGenericProductName(name))continue;
    const img=imageFromValue(node.image,pageUrl);
    // Name, image and offer must be from the SAME Product node.
    if(img&&isProductImageUrl(img)){structuredName=name;structuredImage=img;structuredOffer=productOffer(node);break;}
  }
  const metaName=meaningfulProductName(metaContent(source,["og:title","twitter:title"]));
  const namedHeading=source.match(/<(?:h1|h2|strong|span)\b[^>]*(?:itemprop\s*=\s*["']name["']|(?:class|id)\s*=\s*["'][^"']*(?:product|goods|item|detail)[-_ ]?(?:title|name)|(?:product|goods)[-_ ]?name)[^>]*>([\s\S]{1,420}?)<\/(?:h1|h2|strong|span)>/i);
  const detailHeading=meaningfulProductName(namedHeading&&namedHeading[1]);
  const allH1=Array.from(source.matchAll(/<h1\b[^>]*>([\s\S]{1,420}?)<\/h1>/gi)).slice(0,4);
  const firstH1=allH1.length===1?meaningfulProductName(allH1[0][1]):"";
  const domName=[detailHeading,firstH1].find(value=>value&&!ProductRanking.isGenericProductName(value))||"";
  const metaImage=absoluteHttpUrl(pageUrl,metaContent(source,["og:image:secure_url","og:image","twitter:image"]));
  const selectedMetaImage=isProductImageUrl(metaImage)?metaImage:"";
  // Microdata image and legacy image_src are common on storefront detail pages.
  // They are evidence only for the current, individually identified product.
  const itemTags=Array.from(source.matchAll(/<(?:meta|link)\b[^>]{1,1600}>/gi)).slice(0,600);
  let microdataImage="";
  for(const tagMatch of itemTags){const tag=tagMatch[0];
    if(!/(?:\bitemprop\s*=\s*["']image["']|\brel\s*=\s*["']image_src["'])/i.test(tag))continue;
    const raw=(tag.match(/\b(?:content|href)\s*=\s*["']([^"']+)["']/i)||[])[1]||"";
    const candidate=absoluteHttpUrl(pageUrl,raw);if(isProductImageUrl(candidate)){microdataImage=candidate;break;}
  }
  const detailGalleryImage=detailProductImageFromHtml(source,pageUrl,structuredName||metaName||domName);
  // Site-specific DOM is a last resort, used only when a tag has explicit
  // merchandise context (or its alt text matches the confirmed product name).
  const confirmedName=structuredName||metaName||domName;
  let domImage="",match;const rx=/<img\b[^>]{1,1400}>/gi;
  while((match=rx.exec(source))){
    const tag=match[0],nearby=source.slice(Math.max(0,match.index-300),match.index),altMatch=tag.match(/\balt\s*=\s*["']([^"']{2,240})["']/i),alt=meaningfulProductName(altMatch&&altMatch[1]);
    const inProductArea=/(?:product|goods|item)[_-]?(?:detail|image|photo|visual|main)|(?:detail|main)[_-]?(?:product|image|photo)|(?:prod|goods)[_-]?img/i.test(tag+" "+nearby.slice(-160));
    const titleMatch=confirmedName&&alt&&normalizedPresentationTitle(alt)===normalizedPresentationTitle(confirmedName);
    if(!inProductArea&&!titleMatch)continue;
    const img=imageAttrFromHtml(tag,pageUrl);
    if(!isProductImageUrl(img))continue;
    domImage=img;break;
  }
  const image=structuredImage||detailGalleryImage||microdataImage||selectedMetaImage||domImage;
  return {name:confirmedName,image:image||"",offer:structuredOffer,imageEvidence:structuredImage?"json_ld_detail":detailGalleryImage?"detail_dom":microdataImage?"itemprop_detail":selectedMetaImage?"open_graph_detail":domImage?"detail_dom":"",titleEvidence:structuredName?"json_ld_detail":metaName?"open_graph_detail":domName?"detail_dom":""};
}

function productBlockContext(source,start,end){
  const html=String(source||""),candidates=[];
  for(const tag of ["li","article","div"]){
    const open=html.lastIndexOf("<"+tag,start);if(open<0)continue;
    const openEnd=html.indexOf(">",open);if(openEnd<0||openEnd>start+1200)continue;
    const close=html.indexOf("</"+tag+">",Math.max(end,openEnd+1));if(close<0||close-open>18000)continue;
    const head=html.slice(open,openEnd+1),body=html.slice(open,close+tag.length+3),productMarker=/(?:product|goods|item|prd|card|tile|thumb|catalog|shop|store)/i.test(head);
    if(tag==="div"&&!productMarker)continue;
    if(!/<img\b/i.test(body)&&!/(?:background-image|data-(?:image|thumb)|srcset)\s*=/i.test(body))continue;
    candidates.push({open,body});
  }
  if(candidates.length){candidates.sort((a,b)=>b.open-a.open);return candidates[0].body;}
  return html.slice(Math.max(0,start-1200),Math.min(html.length,end+1600));
}
function decodeEmbeddedUrl(value){
  return String(value||"").replace(/&amp;/gi,"&").replace(/\\u002f/gi,"/").replace(/\\\//g,"/").replace(/\\u0026/gi,"&").trim();
}
function embeddedProductUrls(html,pageUrl,max){
  const source=String(html||""),out=[],seen=new Set(),patterns=[
    /(?:href|data-href|data-url|data-link|data-product-url|data-goods-url|data-item-url|data-prd-url|data-detail-url|data-view-url|data-target-url|data-product-link|data-goods-link|productUrl|productURL|goodsUrl|goodsURL|itemUrl|itemURL)\s*[:=]\s*["']([^"']+)["']/gi,
    /(?:location(?:\.href)?|window\.location)\s*=\s*["']([^"']+)["']/gi,
    /["']((?:https?:\/\/|https?:\\\/\\\/|\/)[^"']{0,420}(?:goods_view\.(?:php|html?)|product_view\.(?:php|html?)|item_view\.(?:php|html?)|product_detail\.(?:php|html?)|goods_detail\.(?:php|html?)|goodsdetail\.(?:php|html?)|productdetail\.(?:php|html?)|shopdetail\.(?:php|html?)|\/(?:product|products|item|items|detail|goods|prd|p)\/)[^"']*)["']/gi
  ];
  for(const rx of patterns){let m;while((m=rx.exec(source))){const raw=decodeEmbeddedUrl(m[1]),url=absoluteHttpUrl(pageUrl,raw);if(!url||!sameSite(pageUrl,url)||!isProductDetailUrl(url))continue;const key=lower(url);if(seen.has(key))continue;seen.add(key);out.push({url,index:m.index,end:rx.lastIndex});if(out.length>=Math.max(10,Math.min(120,Number(max)||60)))return out;}}
  return out;
}
function referenceProductUrlTemplates(value){
  const url=ProductRanking.canonicalProductUrl(value);if(!url)return[];
  try{
    const parsed=new URL(url),ranked=[];
    for(const [key,valuePart] of parsed.searchParams.entries()){
      if(!text(valuePart))continue;
      const low=lower(key);let score=0;
      if(/(?:goods|product|item|prd|sku)/i.test(low))score+=12;
      if(/(?:code|cd|no|id|seq|uid)$/i.test(low))score+=7;
      if(/^(?:no|id|idx|uid|pid|sku)$/i.test(low))score+=3;
      if(!score)continue;ranked.push({key,score});
    }
    ranked.sort((a,b)=>b.score-a.score||a.key.localeCompare(b.key));
    return ranked.slice(0,3).map(row=>{const next=new URL(parsed.toString());next.searchParams.set(row.key,"__IGDC_PRODUCT_ID__");return next.toString();});
  }catch(_e){return[];}
}
function dynamicProductIdFromTag(tagInput){
  const tag=String(tagInput||""),candidates=[];
  function add(value,score){const id=text(value);if(!id||id.length>160||/^(?:true|false|null|undefined|javascript|detail|view|product|goods|item)$/i.test(id))return;if(/^https?:/i.test(id)||/[\s<>]/.test(id))return;candidates.push({id,score});}
  const attrRx=/\b(data-[A-Za-z0-9_:-]+)\s*=\s*["']([^"']+)["']/gi;let a;
  while((a=attrRx.exec(tag))){const name=lower(a[1]);let score=0;if(/(?:goods|product|item|prd|sku)/i.test(name))score+=10;if(/(?:code|cd|no|id|seq|uid|sku)/i.test(name))score+=7;if(score)add(a[2],score);}
  const jsMatch=tag.match(/(?:onclick|onmousedown|data-click|data-action|href)\s*=\s*(["'])([\s\S]*?)\1/i),js=jsMatch&&jsMatch[2]||"";
  const callRx=/\b[A-Za-z_$][\w$]*(?:goods|product|item|prd|view|detail|shop|go)[\w$]*\s*\(\s*["']([^"']{1,160})["']/gi;let c;
  while((c=callRx.exec(js)))add(c[1],12);
  const quotedRx=/["']([A-Za-z0-9._~-]{3,160})["']/g;let q;
  while((q=quotedRx.exec(js)))add(q[1],4);
  candidates.sort((x,y)=>y.score-x.score||y.id.length-x.id.length);return candidates.length?candidates[0].id:"";
}
function dynamicProductRowsFromHtml(html,pageUrl,max,referenceProductUrl){
  const source=String(html||""),out=[],seen=new Set(),templates=[];
  // Some storefronts render a real product card but keep the destination in a
  // JavaScript click handler. Learn the destination both from page scripts and
  // from the already-known product-detail URL shape. This remains seller-agnostic.
  const templateRx=/["']([^"']{0,360}(?:goods[_-]?(?:view|detail)|product[_-]?(?:view|detail)|item[_-]?(?:view|detail)|prd[_-]?(?:view|detail)|shopdetail)\.(?:php|html?|aspx?|jsp)[^"']{0,240}?(?:goods(?:no|_no|id|_id)|product(?:no|_no|id|_id)|item(?:no|_no|id|_id)|prd(?:no|_no)|sku|idx|no|id)=)["']/gi;
  let tm;while((tm=templateRx.exec(source))){
    const prefix=decodeEmbeddedUrl(tm[1]);if(!prefix)continue;
    const key=lower(prefix);if(!templates.some(row=>lower(row)===key))templates.push(prefix);
    if(templates.length>=4)break;
  }
  const referenceTemplates=referenceProductUrlTemplates(referenceProductUrl),builders=[];
  for(const prefix of templates)builders.push(id=>prefix+encodeURIComponent(id));
  for(const template of referenceTemplates)builders.push(id=>template.replace("__IGDC_PRODUCT_ID__",encodeURIComponent(id)));
  if(!builders.length)return out;
  const tagRx=/<(?:a|button|div|li|article)\b[^>]*(?:onclick|onmousedown|data-[A-Za-z0-9_:-]*(?:goods|product|item|prd|sku|code|cd|no|id|seq)|href\s*=\s*["']javascript:)[^>]*>/gi;let m;
  while((m=tagRx.exec(source))&&out.length<Math.max(10,Math.min(120,Number(max)||60))){
    const tag=m[0],id=dynamicProductIdFromTag(tag);if(!id)continue;
    const context=productBlockContext(source,m.index,tagRx.lastIndex),label=nearbyProductName(context,"")||"상품명 확인 중",imageUrl=imageAttrFromHtml(context,pageUrl);
    for(const build of builders){
      const raw=build(id),url=absoluteHttpUrl(pageUrl,raw);if(!url||!sameSite(pageUrl,url)||!isProductDetailUrl(url))continue;
      const key=lower(url);if(seen.has(key))continue;seen.add(key);
      out.push({productName:label,title:label,productUrl:url,url,imageUrl,imageOriginalUrl:imageUrl,imageSource:imageUrl?"dynamic_product_card_context":"",sourcePageUrl:pageUrl,provisionalName:label==="상품명 확인 중",dynamicCardResolved:true});
      break;
    }
  }
  return out;
}
function sitemapLocations(xml,baseUrl,max){
  const out=[],seen=new Set(),rx=/<loc>\s*([\s\S]*?)\s*<\/loc>/gi;let m;while((m=rx.exec(String(xml||"")))){const url=absoluteHttpUrl(baseUrl,decodeEmbeddedUrl(stripHtml(m[1])));if(!url||!sameSite(baseUrl,url)||seen.has(lower(url)))continue;seen.add(lower(url));out.push(url);if(out.length>=Math.max(20,Math.min(500,Number(max)||240)))break;}return out;
}
async function fetchProductSitemapUrls(siteUrl,controller,max){
  const root=new URL(siteUrl);root.pathname="/sitemap.xml";root.search="";root.hash="";const headers={"user-agent":"IGDC-MARU-ProductReferenceResearch/1.0 (+https://igdcglobal.com)",accept:"application/xml,text/xml,text/plain;q=0.9,*/*;q=0.1"};
  async function read(url){try{const response=await fetch(url,{redirect:"follow",signal:controller.signal,headers});if(!response.ok)return{ok:false,url,body:""};const length=Number(response.headers.get("content-length")||0);if(length>1800000)return{ok:false,url,body:""};return{ok:true,url:response.url||url,body:(await response.text()).slice(0,1600000)};}catch(_e){return{ok:false,url,body:""};}}
  const firstDoc=await read(root.toString());if(!firstDoc.ok)return[];let locations=sitemapLocations(firstDoc.body,firstDoc.url,500),productUrls=locations.filter(isProductDetailUrl);
  if(productUrls.length<Math.max(5,Math.min(20,Number(max)||20))){const childMaps=locations.filter(url=>/sitemap/i.test(url)&&/(product|goods|item|shop|store|catalog|hotel|room|stay|property|activity|attraction|experience|tour|ticket|package|booking|reservation)/i.test(url)).slice(0,3);for(const child of childMaps){const doc=await read(child);if(!doc.ok)continue;productUrls=productUrls.concat(sitemapLocations(doc.body,doc.url,500).filter(isProductDetailUrl));}}
  const out=[],seen=new Set();for(const url of productUrls){const key=lower(url);if(seen.has(key))continue;seen.add(key);out.push(url);if(out.length>=Math.max(10,Math.min(80,Number(max)||40)))break;}return out;
}
function productPriorityInfo(value){
  const hay=lower(value),labels=[];
  if(/(?:버섯|표고|느타리|목이|송이|고사리|산채|임산물|밤|대추|호두|잣|꿀|약초)/i.test(hay))labels.push("버섯·임산물");
  if(/(?:쌀|잡곡|콩|참깨|들깨|고춧가루|마늘|양파|과일|채소|농산물|한우|돼지고기|닭고기|계란|우유|축산물|수산물|건어물|김|미역|젓갈|전복|굴|새우)/i.test(hay))labels.push("농·축·수산물");
  if(/(?:식품|식료품|김치|장류|반찬|떡|한과|생필품|생활용품|세제|위생용품|주방용품)/i.test(hay))labels.push("식품·생활필수품");
  if(/(?:화장품|뷰티|스킨케어|세럼|앰플|에센스|토너|크림|로션|보습제|선크림|자외선차단|샴푸|린스|컨디셔너|클렌징|클렌저|마스크팩|메이크업|향수|헤어케어|바디케어|personal care|beauty|cosmetic|skincare|serum|ampoule|essence|toner|moisturizer|cream|lotion|cleanser|sunscreen|mask|makeup|hair care|body care)/i.test(hay))labels.push("뷰티·개인용품");
  if(/(?:소형전자|전자제품|소형가전|스피커|블루투스\s*스피커|이어버드|이어폰|헤드폰|마이크|마이크로폰|태블릿|USB|USB\s*허브|USB\s*메모리|충전기|케이블|보조배터리|웹캠|전기포트|토스터|블렌더|믹서|커피메이커|가습기|제습기|공기청정기|청소기|공구|산업용품|기계|부품|금속|철강|플라스틱|고무|목재|포장재|전기자재|전자부품|자동차부품|건축자재|설비|안전용품|small electronics|portable speaker|bluetooth speaker|earbud|earphone|headphone|microphone|tablet|usb hub|flash drive|charger|cable|power bank|webcam|small appliance|electric kettle|toaster|blender|mixer|coffee maker|humidifier|dehumidifier|air purifier|vacuum|industrial|machinery|machine|tool|component|parts|metal|steel|plastic|rubber|packaging|electrical|hardware)/i.test(hay))labels.push("전자·소형가전·산업재");
  if(/(?:의류|섬유|패션|신발|가방|완구|교육용품|문구|유아용품|가구|조명|침구|apparel|textile|fashion|footwear|toy|stationery|furniture|lighting|bedding)/i.test(hay))labels.push("소비재·제조상품");
  if(/(?:농협|축협|수협|산림조합|협동조합|영농조합|농업회사법인|로컬푸드|생산자|농장|어촌|산촌)/i.test(hay))labels.push("생산자·조합");
  return{score:labels.length*40,label:labels[0]||""};
}
function isDirectProductVideoUrl(url){return /\.(?:mp4|webm|ogv|ogg)(?:$|[?#])/i.test(text(url));}
function isTrustedVideoPage(url){try{const u=new URL(url),host=lower(u.hostname);return host==="youtu.be"||host.endsWith("youtube.com")||host.endsWith("youtube-nocookie.com")||host==="vimeo.com"||host.endsWith(".vimeo.com");}catch(_e){return false;}}
function videoInfoFromValue(value,baseUrl){
  const queue=array(value);if(!queue.length&&value!=null)queue.push(value);const out={videoUrl:"",videoContentUrl:"",videoEmbedUrl:"",videoThumbnailUrl:"",videoSource:""};
  for(const row of queue){
    if(typeof row==="string"){const url=absoluteHttpUrl(baseUrl,row);if(url&&!out.videoUrl){out.videoUrl=url;if(isDirectProductVideoUrl(url))out.videoContentUrl=url;else if(isTrustedVideoPage(url))out.videoEmbedUrl=url;out.videoSource="json_ld_video";}continue;}
    const node=plain(row),content=absoluteHttpUrl(baseUrl,first(node.contentUrl,node.url,node["@id"])),embed=absoluteHttpUrl(baseUrl,node.embedUrl),thumb=imageFromValue(first(node.thumbnailUrl,node.thumbnail),baseUrl);
    if(content&&!out.videoContentUrl)out.videoContentUrl=content;if(embed&&!out.videoEmbedUrl)out.videoEmbedUrl=embed;if(thumb&&!out.videoThumbnailUrl)out.videoThumbnailUrl=thumb;if(!out.videoUrl)out.videoUrl=content||embed;if(out.videoUrl&&!out.videoSource)out.videoSource="json_ld_video";
  }
  return out;
}
function videoInfoFromHtml(html,pageUrl){
  const source=String(html||""),metaVideo=absoluteHttpUrl(pageUrl,metaContent(source,["og:video:secure_url","og:video:url","og:video","twitter:player"])),poster=absoluteHttpUrl(pageUrl,metaContent(source,["og:video:thumbnail","og:image:secure_url","og:image","twitter:image"]));
  const videoTag=source.match(/<video\b[^>]*(?:src\s*=\s*["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/video>/i),videoOpen=source.match(/<video\b[^>]*>/i),sourceTag=source.match(/<(?:source)\b[^>]*src\s*=\s*["']([^"']+)["'][^>]*>/i),iframe=source.match(/<iframe\b[^>]*src\s*=\s*["']([^"']+)["'][^>]*>/i),posterAttr=videoOpen&&videoOpen[0].match(/poster\s*=\s*["']([^"']+)["']/i);
  const direct=absoluteHttpUrl(pageUrl,first(videoTag&&videoTag[1],sourceTag&&sourceTag[1])),iframeUrl=absoluteHttpUrl(pageUrl,iframe&&iframe[1]);
  const trustedIframe=isTrustedVideoPage(iframeUrl)?iframeUrl:"",videoUrl=direct||metaVideo||trustedIframe;
  return{videoUrl,videoContentUrl:isDirectProductVideoUrl(direct||metaVideo)?(direct||metaVideo):"",videoEmbedUrl:trustedIframe||(!isDirectProductVideoUrl(metaVideo)&&isTrustedVideoPage(metaVideo)?metaVideo:""),videoThumbnailUrl:absoluteHttpUrl(pageUrl,posterAttr&&posterAttr[1])||poster,videoSource:direct?"html_video":trustedIframe?"trusted_video_embed":metaVideo?"open_graph_video":""};
}

function normalizedPrice(value){
  const raw=stripHtml(value).replace(/\s+/g," ").trim();if(!raw)return"";
  const match=raw.match(/(?:₩|KRW|원|USD|US\$|\$|EUR|€|JPY|¥|CNY|RMB|GBP|£)?\s*([0-9]{1,3}(?:[,.][0-9]{3})+(?:[.][0-9]+)?|[0-9]{2,}(?:[.][0-9]+)?)/i);
  if(!match)return"";const number=match[1].replace(/,/g,"");if(!Number.isFinite(Number(number))||Number(number)<=0)return"";return number;
}
function currencyFromText(value){
  const raw=text(value);if(/(?:₩|KRW|원)/i.test(raw))return"KRW";if(/(?:USD|US\$|\$)/i.test(raw))return"USD";if(/(?:EUR|€)/i.test(raw))return"EUR";if(/(?:JPY|¥)/i.test(raw))return"JPY";if(/(?:CNY|RMB)/i.test(raw))return"CNY";if(/(?:GBP|£)/i.test(raw))return"GBP";return"";
}
function priceInfoFromHtml(html){
  const source=String(html||""),metaAmount=metaContent(source,["product:price:amount","og:price:amount","twitter:data1"]),metaCurrency=metaContent(source,["product:price:currency","og:price:currency"]);
  const patterns=[
    /<(?:meta|input)\b[^>]*(?:itemprop|name|property)\s*=\s*["'](?:price|sale_price|product:price:amount)["'][^>]*(?:content|value)\s*=\s*["']([^"']+)["'][^>]*>/i,
    /(?:data-price|data-sale-price|data-product-price|data-goods-price)\s*=\s*["']([^"']+)["']/i,
    /<(?:strong|span|div|em)\b[^>]*class\s*=\s*["'][^"']*(?:price|sale_price|goods_price|product-price)[^"']*["'][^>]*>([\s\S]{1,240}?)<\/(?:strong|span|div|em)>/i
  ];
  let raw=metaAmount;for(const rx of patterns){if(raw)break;const m=source.match(rx);if(m)raw=stripHtml(m[1]);}
  return{price:normalizedPrice(raw),priceCurrency:text(metaCurrency).toUpperCase()||currencyFromText(raw)};
}
function availabilityFromHtml(html){
  const source=String(html||""),meta=metaContent(source,["product:availability","og:availability"]);if(meta)return meta;
  const item=source.match(/(?:itemprop|property)\s*=\s*["']availability["'][^>]*(?:content|href)\s*=\s*["']([^"']+)["']/i);if(item)return decodeHtmlValue(item[1]);
  if(/(?:품절|sold\s*out|out\s*of\s*stock)/i.test(stripHtml(source.slice(0,180000))))return"OutOfStock";
  if(/(?:구매하기|장바구니|바로구매|add\s*to\s*cart|buy\s*now)/i.test(source))return"InStock";
  return"";
}

function productOffer(node){
  const offers=array(node&&node.offers);if(!offers.length&&node&&node.offers)offers.push(node.offers);
  const offer=plain(offers[0]);return{price:normalizedPrice(first(offer.price,offer.lowPrice,offer.highPrice)),priceCurrency:first(offer.priceCurrency),availability:first(offer.availability),sellerName:first(plain(offer.seller).name,plain(node&&node.seller).name)};
}
function productIdSeed(url,name){let h=0;const value=String(url||"")+"|"+String(name||"");for(let i=0;i<value.length;i++)h=((h<<5)-h+value.charCodeAt(i))|0;return"product_ref_"+Math.abs(h).toString(36)+"_"+value.length.toString(36);}
function productRowsFromHtml(html,pageUrl,supplier,max){
  const out=[],seen=new Set(),supplierSiteUrl=absoluteHttpUrl(pageUrl,first(supplier&&supplier.supplierSiteUrl,supplier&&supplier.url,pageUrl)),supplierName=first(supplier&&supplier.supplierName,supplier&&supplier.title,supplier&&supplier.name),referenceProductUrl=first(supplier&&supplier.referenceProductUrl,supplier&&supplier.currentProductUrl,supplier&&supplier.invalidProductUrl);
  const supplierMeta={
    supplierId:text(supplier&&supplier.supplierId),
    supplierName,
    supplierSiteUrl,
    supplierType:text(supplier&&supplier.supplierType),
    supplierTrustScore:Number(supplier&&supplier.trustScore)||0,
    supplierDecision:text(supplier&&supplier.supplierDecision),
    supplierApprovalReady:supplier&&supplier.approvalReady===true,
    supplierEvidenceReady:supplier&&supplier.evidenceReady===true,
    countryLogistics:plain(supplier&&supplier.countryLogistics),
    supplierPolicyChecks:plain(supplier&&supplier.supplierPolicyChecks),
    supplierOriginCountryClaim:text(supplier&&supplier.supplierOriginCountryClaim),
    internationalSafety:plain(supplier&&supplier.internationalSafety),
    supplyLane:text(supplier&&supplier.supplyLane)||"general",
    discoverySource:text(supplier&&supplier.discoverySource)||"official_public_page",
    officialDirectoryUrl:text(supplier&&supplier.officialDirectoryUrl),
    referenceProductUrl
  };
  const add=(row)=>{
    const resolved=absoluteHttpUrl(pageUrl,row&&row.productUrl),productUrl=ProductRanking.canonicalProductUrl(resolved),rawName=stripHtml(first(row&&row.productName,row&&row.title));
    if(!productUrl||!isProductDetailUrl(productUrl)||isScriptArtifactName(rawName))return;
    if(supplierSiteUrl&&!sameSite(supplierSiteUrl,productUrl))return;
    const provisionalName=row&&row.provisionalName===true||!meaningfulProductName(rawName)||ProductRanking.isGenericProductName(rawName),productName=provisionalName?"상품명 확인 중":rawName;
    const imageUrl=absoluteHttpUrl(productUrl,row&&row.imageUrl),videoUrl=absoluteHttpUrl(productUrl,first(row&&row.videoUrl,row&&row.videoContentUrl,row&&row.videoEmbedUrl)),videoContentUrl=absoluteHttpUrl(productUrl,row&&row.videoContentUrl),videoEmbedUrl=absoluteHttpUrl(productUrl,row&&row.videoEmbedUrl),videoThumbnailUrl=absoluteHttpUrl(productUrl,row&&row.videoThumbnailUrl),priority=productPriorityInfo(productName+" "+(supplierName||text(row&&row.supplierName))+" "+productUrl);
    const candidate=Object.assign({},supplierMeta,{id:productIdSeed(productUrl,productName),entityKind:"product_reference",productName,title:productName,productUrl,url:productUrl,imageUrl:isProductImageUrl(imageUrl)?imageUrl:"",imageOriginalUrl:isProductImageUrl(imageUrl)?imageUrl:"",imageSource:text(row&&row.imageSource)||"unresolved",videoUrl,videoContentUrl,videoEmbedUrl,videoThumbnailUrl:isProductImageUrl(videoThumbnailUrl)?videoThumbnailUrl:"",videoSource:text(row&&row.videoSource)||"unresolved",supplierName:supplierName||text(row&&row.supplierName),supplierSiteUrl,sourcePageUrl:pageUrl,price:text(row&&row.price),priceCurrency:text(row&&row.priceCurrency),availability:text(row&&row.availability),jsonLdProduct:row&&row.jsonLdProduct===true,offerPresent:row&&row.offerPresent===true,provisionalName,priorityScore:Math.max(Number(row&&row.priorityScore)||0,priority.score),priorityLabel:text(row&&row.priorityLabel)||priority.label,productPageLive:true,sameSupplierSite:true,inspectionComplete:false,researchStatus:"discovered",slotDecision:"undecided",publicPublication:false,automaticImport:false});
    const identity=ProductRanking.productIdentity(candidate);if(!identity||seen.has(identity))return;seen.add(identity);out.push(candidate);
  };
  const nodes=jsonLdNodesDeep(html);
  for(const node of nodes){
    if(!/\bProduct\b/i.test(nodeType(node))&&!travelInventoryNodeType(node))continue;
    const explicit=first(node.url,node["@id"],plain(node.mainEntityOfPage)["@id"]),resolved=absoluteHttpUrl(pageUrl,explicit),productUrl=resolved||(isProductDetailUrl(pageUrl)?canonicalPageUrl(html,pageUrl):"");
    if(!productUrl)continue;
    const offer=productOffer(node),imageUrl=imageFromValue(node.image,productUrl||pageUrl),video=videoInfoFromValue(node.video,productUrl||pageUrl),priority=productPriorityInfo(first(node.name,node.headline)+" "+supplierName);
    add({productName:first(node.name,node.headline),productUrl,imageUrl,imageSource:imageUrl?"json_ld_product":"",videoUrl:video.videoUrl,videoContentUrl:video.videoContentUrl,videoEmbedUrl:video.videoEmbedUrl,videoThumbnailUrl:video.videoThumbnailUrl,videoSource:video.videoSource,price:offer.price,priceCurrency:offer.priceCurrency,availability:offer.availability,supplierName:offer.sellerName,jsonLdProduct:true,offerPresent:!!(node.offers||offer.price),priorityScore:priority.score,priorityLabel:priority.label});
  }
  const sourceHtml=String(html||""),anchorRx=/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;let match;
  while((match=anchorRx.exec(sourceHtml))&&out.length<(max||60)){
    const href=absoluteHttpUrl(pageUrl,match[1]);if(!href||!isProductDetailUrl(href))continue;
    const inner=match[2],context=productBlockContext(sourceHtml,match.index,anchorRx.lastIndex),label=nearbyProductName(context,inner);if(!label)continue;
    const imageUrl=imageAttrFromHtml(inner,href)||imageAttrFromHtml(context,href),priority=productPriorityInfo(label+" "+supplierName+" "+href);
    add({productName:label,productUrl:href,imageUrl,imageSource:imageUrl?"product_list_context":"",jsonLdProduct:false,offerPresent:false,priorityScore:priority.score,priorityLabel:priority.label});
  }
  for(const found of embeddedProductUrls(sourceHtml,pageUrl,Math.max(20,(max||60)*2))){
    if(out.length>=(max||60))break;const context=productBlockContext(sourceHtml,found.index,found.end),label=nearbyProductName(context,"")||"상품명 확인 중",imageUrl=imageAttrFromHtml(context,found.url),priority=productPriorityInfo(label+" "+supplierName+" "+found.url);
    add({productName:label,productUrl:found.url,imageUrl,imageSource:imageUrl?"embedded_product_context":"",jsonLdProduct:false,offerPresent:false,priorityScore:priority.score,priorityLabel:priority.label,provisionalName:label==="상품명 확인 중"});
  }
  for(const dynamic of dynamicProductRowsFromHtml(sourceHtml,pageUrl,Math.max(20,(max||60)*2),referenceProductUrl)){
    if(out.length>=(max||60))break;const priority=productPriorityInfo(first(dynamic.productName,dynamic.title)+" "+supplierName+" "+dynamic.productUrl);
    add(Object.assign({},dynamic,{jsonLdProduct:false,offerPresent:false,priorityScore:priority.score,priorityLabel:priority.label}));
  }
  const pageType=metaContent(html,["og:type"]),ogTitle=metaContent(html,["og:title","twitter:title"]),itemPropImage=((String(html).match(/<(?:meta|link)\b[^>]*itemprop\s*=\s*["']image["'][^>]*(?:content|href)\s*=\s*["']([^"']+)["'][^>]*>/i)||[])[1]||""),ogImage=absoluteHttpUrl(pageUrl,metaContent(html,["og:image:secure_url","og:image","twitter:image"])||itemPropImage),pageVideo=videoInfoFromHtml(html,pageUrl),pagePrice=priceInfoFromHtml(html),pageAvailability=availabilityFromHtml(html);
  if(/product/i.test(pageType)||isProductDetailUrl(pageUrl)){const pageName=ogTitle||stripHtml((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]),priority=productPriorityInfo(pageName+" "+supplierName+" "+pageUrl);add({productName:pageName,productUrl:canonicalPageUrl(html,pageUrl),imageUrl:ogImage,imageSource:ogImage?"open_graph":"",videoUrl:pageVideo.videoUrl,videoContentUrl:pageVideo.videoContentUrl,videoEmbedUrl:pageVideo.videoEmbedUrl,videoThumbnailUrl:pageVideo.videoThumbnailUrl,videoSource:pageVideo.videoSource,price:pagePrice.price,priceCurrency:pagePrice.priceCurrency,availability:pageAvailability,jsonLdProduct:false,offerPresent:!!pagePrice.price,priorityScore:priority.score,priorityLabel:priority.label});}
  return out.slice(0,max||60);
}

function isCatalogTraversalUrl(url,label){
  if(!url)return false;
  try{
    const u=new URL(url),path=lower(u.pathname),hay=lower(text(label)+" "+url);
    const travelListing=/(?:hotels?|accommodations?|lodging|rooms?|stays?|properties|activities|attractions|experiences|tours?|tickets?|packages|things\s*to\s*do|destinations?|booking|reservations?|숙박|호텔|객실|투어|관광|체험|액티비티|티켓|입장권|패키지|예약)/i.test(hay) &&
      (/(?:list|search|category|catalog|collection|destinations?|things-to-do|hotels?|activities|attractions|experiences|tours?|tickets?|packages)(?:[._/\-]|$)/i.test(path) || /(?:전체|목록|검색|지역|도시|국가|추천|인기|상품|예약)/i.test(text(label)));
    if(travelListing)return true;
    if(isProductDetailUrl(url))return false;
    if(/(?:^|\/)(?:brands?|makers?|manufacturers?|vendors?|sellers?)(?:[./_-]|$)/i.test(path))return true;
    if(/(?:goods|product|item|prd)[_-]?(?:list|category|catalog)(?:[._/\-]|$)|(?:category|categories|catalog|collection|collections|shop|store)(?:[._/\-]|$)/i.test(path))return true;
    for(const [rawKey,rawValue] of u.searchParams.entries()){
      const key=lower(rawKey),value=text(rawValue);if(!value)continue;
      if(/^(?:catecd|cate_cd|cateno|cate_no|cate|cat|category|categoryid|category_id|categoryno|category_no|categorycode|category_code|collection|collectionid|collection_id|displaygroup|display_group|groupno|group_no)$/.test(key))return true;
    }
    return /(?:상품|제품|쇼핑|스토어|공식몰|카탈로그|카테고리|분류|농산물|축산물|수산물|임산물|버섯|식품|생필품|생활용품|뷰티|화장품|전자제품|소형가전|가구|침구|패션|숙박|호텔|객실|리조트|투어|관광|체험|액티비티|티켓|입장권|패키지|예약|product|products|shop|store|catalog|category|collection|beauty|cosmetic|electronics|appliance|furniture|bedding|fashion|hotel|room|resort|stay|property|activity|attraction|experience|tour|ticket|package|booking|reservation)/i.test(hay);
  }catch(_e){return false;}
}
function catalogPageUrls(html,baseUrl,maxInput){
  const out=[],seen=new Set(),limit=Math.max(8,Math.min(40,Number(maxInput)||24)),rx=/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;let m;
  while((m=rx.exec(String(html||"")))){
    const label=stripHtml(m[2]).replace(/\s+/g," ").trim(),href=absoluteHttpUrl(baseUrl,m[1]);if(!href||!sameSite(baseUrl,href)||!isCatalogTraversalUrl(href,label))continue;
    const key=lower(href);if(seen.has(key)||key===lower(baseUrl))continue;seen.add(key);out.push(href);if(out.length>=limit)break;
  }
  return out;
}
// A supplier WAF/Cafe24 protection challenge is not a product page. In
// particular HTTP 200 after redirect must NEVER replace a valid detail URL.
function isAccessChallengeUrl(value){
  try {const u=new URL(String(value||"")),path=u.pathname.toLowerCase();
    return /(?:^|\/)(?:challenge|captcha|access[-_]denied|bot[-_]check|security[-_]check)(?:\/|$)/.test(path)
      || /\/cdn-cgi\/challenge-platform(?:\/|$)/.test(path);
  }catch(_){return false;}
}
function isRestrictedProductHtml(html){
  const opening=String(html||"").slice(0,18000);
  return /access\s+temporarily\s+restricted|your\s+access\s+has\s+been\s+temporarily\s+restricted/i.test(opening)
    || (/(?:cafe24|카페24)/i.test(opening)&&/(?:temporarily\s+restricted|접근이\s*일시적으로\s*제한)/i.test(opening));
}
async function fetchProductHtml(url,controller){
  const headers={
    "user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0 Safari/537.36 IGDC-MARU-ProductReferenceResearch/1.0",
    "accept":"text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "accept-language":"ko-KR,ko;q=0.9,en-US;q=0.7,en;q=0.6",
    "cache-control":"no-cache",
    "pragma":"no-cache"
  };
  // Do not request, store or reveal /challenge?auth=... as a product URL.
  if(isAccessChallengeUrl(url))return{ok:false,status:"http_403",url:"",html:"",detail:"access_challenge_is_not_a_product_url"};
  try{
    const response=await fetch(url,{redirect:"follow",signal:controller.signal,headers});
    const finalUrl=String(response.url||url);
    if(isAccessChallengeUrl(finalUrl))return{ok:false,status:"http_403",url,html:"",detail:"supplier_access_challenge_redirect"};
    if(!response.ok)return{ok:false,status:"http_"+response.status,url,html:""};
    const type=String(response.headers.get("content-type")||"");
    if(!/text\/html|application\/xhtml\+xml/i.test(type))return{ok:false,status:"non_html",url,html:""};
    const length=Number(response.headers.get("content-length")||0);if(length>1800000)return{ok:false,status:"page_too_large",url,html:""};
    const html=(await response.text()).slice(0,1400000);
    if(isRestrictedProductHtml(html))return{ok:false,status:"http_403",url,html:"",detail:"supplier_access_restricted_html"};
    return{ok:true,status:"ok",url:finalUrl,html};
  }catch(error){return{ok:false,status:providerErrorCode(error),url,html:"",detail:providerErrorDetail(error)};}
}
async function discoverSupplierProductsStep(supplier,params){
  const source=plain(supplier),supplierSiteUrl=absoluteHttpUrl(first(source.url,source.supplierSiteUrl),first(source.url,source.supplierSiteUrl));if(!supplierSiteUrl)return{ok:true,items:[],trace:{source:"supplier-product-discovery",status:"supplier_url_missing",count:0}};
  const timeoutMs=boundedResearchTimeout(params&&params.timeoutMs,7000,3500,9000),recoveryMode=plain(params).recoveryMode===true,controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);try{
    const initialUrls=[],initialSeen=new Set(),addSeed=(value)=>{const url=absoluteHttpUrl(supplierSiteUrl,value);if(!url||!sameSite(supplierSiteUrl,url))return;const key=lower(url);if(initialSeen.has(key))return;initialSeen.add(key);initialUrls.push(url);};
    addSeed(supplierSiteUrl);addSeed(source.sourceCandidateUrl);addSeed(source.productPageUrl);addSeed(source.sourcePageUrl);addSeed(source.categoryPageUrl);addSeed(source.catalogPageUrl);addSeed(source.productListUrl);for(const value of array(source.sourcePageUrls))addSeed(value);
    const boundedInitial=initialUrls.slice(0,8),initialPages=await Promise.all(boundedInitial.map(url=>fetchProductHtml(url,controller))),validInitial=initialPages.filter(page=>page.ok);if(!validInitial.length){const firstFailure=initialPages[0]||{},status=firstFailure.status||"unavailable",retryable=retryableProviderStatus(status);return{ok:true,items:[],retryable,trace:{source:"supplier-product-discovery",status,detail:firstFailure.detail||null,supplierSiteUrl,count:0,retryable,timeoutMs}};}
    const supplierInfo={supplierId:text(source.supplierId),supplierName:first(source.title,source.name,source.supplierName),supplierSiteUrl,supplierType:text(source.supplierType),trustScore:Number(source.trustScore)||0,supplierDecision:text(source.supplierDecision),approvalReady:source.approvalReady===true,evidenceReady:source.evidenceReady===true,countryLogistics:plain(source.countryLogistics),supplierPolicyChecks:plain(source.supplierPolicyChecks),
      supplierOriginCountryClaim:text(source.sellerAddressCountryClaim||source.supplierOriginCountryClaim),
      internationalSafety:plain(source.internationalSafety),supplyLane:text(source.supplyLane)||"general",discoverySource:text(source.discoverySource)||"official_public_page",officialDirectoryUrl:text(source.officialDirectoryUrl),referenceProductUrl:first(source.referenceProductUrl,source.currentProductUrl,source.invalidProductUrl)};
    const crawlLimit=recoveryMode?10:24,targetImageProducts=recoveryMode?4:20,waveLimit=recoveryMode?4:6;
    let items=[],catalogPagesChecked=0;const crawlQueue=[],crawlSeen=new Set(boundedInitial.map(lower)),enqueueCatalog=(url,depth)=>{if(!url||depth>2)return;const key=lower(url);if(crawlSeen.has(key)||!sameSite(supplierSiteUrl,url))return;crawlSeen.add(key);crawlQueue.push({url,depth});};
    for(const page of validInitial){items=items.concat(productRowsFromHtml(page.html,page.url,supplierInfo,60));for(const url of catalogPageUrls(page.html,page.url,28))enqueueCatalog(url,1);}
    // Bounded breadth-first traversal reaches multilingual category/list pages
    // without binding the engine to any country, seller platform or URL scheme.
    while(crawlQueue.length&&catalogPagesChecked<crawlLimit&&items.filter(row=>isProductDetailUrl(row&&row.productUrl)&&row&&row.imageUrl).length<targetImageProducts){
      const wave=crawlQueue.splice(0,Math.min(waveLimit,crawlLimit-catalogPagesChecked)),pages=await Promise.all(wave.map(row=>fetchProductHtml(row.url,controller)));catalogPagesChecked+=wave.length;
      for(let i=0;i<pages.length;i++){
        const page=pages[i],meta=wave[i];if(!page.ok)continue;
        items=items.concat(productRowsFromHtml(page.html,page.url,supplierInfo,60));
        const specificCount=items.filter(row=>isProductDetailUrl(row&&row.productUrl)).length;
        if(meta.depth<2&&specificCount<12)for(const url of catalogPageUrls(page.html,page.url,24))enqueueCatalog(url,meta.depth+1);
      }
      if(items.filter(row=>isProductDetailUrl(row&&row.productUrl)&&row&&row.imageUrl).length>=targetImageProducts)break;
    }
    let sitemapCount=0;if(items.filter(row=>isProductDetailUrl(row&&row.productUrl)).length<5){const sitemapUrls=await fetchProductSitemapUrls(supplierSiteUrl,controller,80);sitemapCount=sitemapUrls.length;for(const url of sitemapUrls){const priority=productPriorityInfo(supplierInfo.supplierName+" "+url);items.push({id:productIdSeed(url,"상품명 확인 중"),entityKind:"product_reference",productName:"상품명 확인 중",title:"상품명 확인 중",productUrl:url,url,imageUrl:"",imageOriginalUrl:"",imageSource:"sitemap_pending_inspection",videoUrl:"",videoContentUrl:"",videoEmbedUrl:"",videoThumbnailUrl:"",videoSource:"unresolved",supplierId:supplierInfo.supplierId,supplierName:supplierInfo.supplierName,supplierSiteUrl,supplierType:supplierInfo.supplierType,supplierTrustScore:supplierInfo.trustScore,supplierDecision:supplierInfo.supplierDecision,supplierApprovalReady:supplierInfo.approvalReady===true,supplierEvidenceReady:supplierInfo.evidenceReady===true,countryLogistics:plain(supplierInfo.countryLogistics),
      supplierPolicyChecks:plain(supplierInfo.supplierPolicyChecks),supplierOriginCountryClaim:text(supplierInfo.supplierOriginCountryClaim),
      internationalSafety:plain(supplierInfo.internationalSafety),sourcePageUrl:supplierSiteUrl,jsonLdProduct:false,offerPresent:false,provisionalName:true,priorityScore:priority.score,priorityLabel:priority.label,productPageLive:true,sameSupplierSite:true,inspectionComplete:false,researchStatus:"discovered",slotDecision:"undecided",publicPublication:false,automaticImport:false});}}
    const dedup=[],seen=new Set();for(const row of items){const canonicalUrl=ProductRanking.canonicalProductUrl(row&&row.productUrl),identity=ProductRanking.productIdentity(row),key=canonicalUrl||identity;if(!key||seen.has(key)||!isProductDetailUrl(row.productUrl))continue;seen.add(key);dedup.push(row);if(dedup.length>=Math.max(10,Math.min(120,Number(params&&params.limit)||80)))break;}
    return{ok:true,items:dedup,retryable:false,trace:{source:"supplier-product-discovery",status:"ok",supplierName:supplierInfo.supplierName,supplierSiteUrl,seedPagesChecked:validInitial.length,sourceCandidateChecked:boundedInitial.length>1,catalogPagesChecked:validInitial.length+catalogPagesChecked,sitemapProductUrls:sitemapCount,count:dedup.length,retryable:false,timeoutMs}};
  }finally{clearTimeout(timer);}
}
function prepareProductInspectionPool(rawItems,params){
  const limit=Math.max(20,Math.min(1200,Number(params&&params.limit)||300)),ranked=ProductRanking.mergeProductRows([],array(rawItems),{limit:Math.max(limit,300)}).filter(row=>ProductRanking.isSpecificProductUrl(row&&row.productUrl)&&!isScriptArtifactName(first(row&&row.productName,row&&row.title))).sort((a,b)=>Number(!!b.imageUrl)-Number(!!a.imageUrl)||Number(b.priorityScore||0)-Number(a.priorityScore||0)||text(a.productName).localeCompare(text(b.productName))),out=[],seen=new Set();
  for(const item of ranked){const url=ProductRanking.canonicalProductUrl(item&&item.productUrl),key=ProductRanking.productIdentity(item);if(!url||!key||seen.has(key)||!isProductDetailUrl(url))continue;seen.add(key);out.push(Object.assign({},item,{productUrl:url,url}));if(out.length>=limit)break;}return out;
}

function decodePageTextEscapes(value){
  return String(value||"")
    .replace(/\\u([0-9a-f]{4})/gi,function(_m,hex){try{return String.fromCharCode(parseInt(hex,16));}catch(_e){return _m;}})
    .replace(/\\x([0-9a-f]{2})/gi,function(_m,hex){try{return String.fromCharCode(parseInt(hex,16));}catch(_e){return _m;}})
    .replace(/&(?:#x([0-9a-f]+)|#(\d+));/gi,function(_m,hex,dec){try{return String.fromCodePoint(parseInt(hex||dec,hex?16:10));}catch(_e){return _m;}});
}
function productPageVisibleText(html){
  const decoded=decodePageTextEscapes(String(html||""));
  // Product liveness is primarily decided from user-visible page text. Generic
  // translation dictionaries and bundled scripts must not create false deaths.
  const visible=decoded
    .replace(/<script\b[\s\S]*?<\/script>/gi," ")
    .replace(/<style\b[\s\S]*?<\/style>/gi," ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi," ")
    .replace(/<!--[\s\S]*?-->/g," ");
  return stripHtml(visible).toLowerCase().replace(/\s+/g," ").trim().slice(0,300000);
}
function productPageExecutableInvalidSignal(html,phrases){
  const source=decodePageTextEscapes(String(html||"")),scripts=[],scriptRx=/<script\b[^>]*>([\s\S]*?)<\/script>/gi;let m;
  while((m=scriptRx.exec(source))){const value=String(m[1]||"");if(value)scripts.push(value.slice(0,260000));if(scripts.length>=80)break;}
  const actionCallRx=/(?:\b(?:alert|confirm|swal|sweetalert|layer\.alert)|\b[A-Za-z_$][\w$]*(?:alert|modal|popup|notice|message|error))\s*\(\s*(["'`])([\s\S]{0,1400}?)\1/gi;
  const navRx=/(?:window\.)?location(?:\.href)?\s*=|(?:window\.)?location\.(?:replace|assign)\s*\(|history\.(?:back|go)\s*\(|\b(?:redirect|go|move|return)[A-Za-z0-9_$]*(?:home|main|list|back)\s*\(/i;
  for(const script of scripts){
    let call;actionCallRx.lastIndex=0;
    while((call=actionCallRx.exec(script))){const arg=lower(decodePageTextEscapes(call[2]));const phrase=array(phrases).find(value=>arg.includes(lower(value)));if(phrase)return{matched:phrase,mode:"script_dialog_guard"};}
    const low=lower(script);
    for(const phrase of array(phrases)){
      const needle=lower(phrase);let at=low.indexOf(needle);
      while(at>=0){const near=script.slice(Math.max(0,at-800),Math.min(script.length,at+needle.length+1000));if(navRx.test(near)&&/(?:if\s*\(|return\b|error|invalid|unavailable|not\s*found|sold\s*out|purchase|buy|상품|구매|판매|접근|존재|redirect)/i.test(near))return{matched:phrase,mode:"script_redirect_guard"};at=low.indexOf(needle,at+needle.length);}
    }
  }
  return null;
}
function productPageInvalidState(html,requestedUrl,finalUrl,supplierSiteUrl){
  const body=productPageVisibleText(html);
  const explicitInvalid=[
    "잘못된 접근입니다",
    "상품이 존재하지 않습니다",
    "존재하지 않는 상품",
    "삭제된 상품",
    "판매 종료된 상품",
    "판매종료 상품",
    "판매가 종료된 상품",
    "상품을 찾을 수 없습니다",
    "요청하신 상품을 찾을 수 없습니다",
    "해당 상품은 판매하지 않습니다",
    "해당 상품은 현재 구매하실 수 없습니다",
    "현재 구매하실 수 없는 상품입니다",
    "구매하실 수 없는 상품입니다",
    "판매중지된 상품",
    "페이지를 찾을 수 없습니다",
    "요청하신 페이지를 찾을 수 없습니다",
    "존재하지 않는 페이지",
    "페이지가 존재하지 않습니다",
    "해당 페이지가 존재하지 않습니다",
    "상품이 존재하지 않습니다",
    "해당 상품이 존재하지 않습니다",
    "존재하지 않는 상품입니다",
    "삭제된 상품입니다",
    "현재 판매중인 상품이 아닙니다",
    "product not found",
    "this product is no longer available",
    "this product is currently unavailable for purchase",
    "this item is currently unavailable for purchase",
    "this product is unavailable for purchase",
    "this item is no longer available",
    "item not found",
    "dieses produkt ist nicht mehr verfügbar",
    "dieser artikel ist nicht mehr verfügbar",
    "ce produit n’est plus disponible",
    "ce produit n'est plus disponible",
    "cet article n’est plus disponible",
    "cet article n'est plus disponible",
    "este producto ya no está disponible",
    "este artículo ya no está disponible",
    "este produto não está mais disponível",
    "este item não está mais disponível",
    "この商品は現在購入できません",
    "この商品は販売を終了しました",
    "該商品目前無法購買",
    "该商品目前无法购买",
    "商品已下架",
    "商品已停售",
    "商品不存在",
    "找不到该商品",
    "找不到該商品",
    "questo prodotto non è più disponibile",
    "questo articolo non è più disponibile",
    "dit product is niet meer beschikbaar",
    "dit artikel is niet meer beschikbaar",
    "товар больше недоступен",
    "товар не найден",
    "المنتج غير موجود",
    "هذا المنتج لم يعد متاحاً",
    "هذا المنتج لم يعد متاحًا",
    "ürün artık mevcut değil",
    "ürün bulunamadı",
    "sản phẩm không tồn tại",
    "sản phẩm không còn được bán",
    "ไม่พบสินค้า",
    "สินค้านี้ไม่มีจำหน่ายแล้ว",
    "produk tidak ditemukan",
    "produk ini tidak lagi tersedia",
    "produk ini sudah tidak tersedia",
    "यह उत्पाद अब उपलब्ध नहीं है",
    "उत्पाद नहीं मिला",
    "পণ্যটি আর পাওয়া যাচ্ছে না",
    "পণ্য পাওয়া যায়নি",
    "page not found",
    "404 not found",
    "the page you requested could not be found",
    "this page does not exist"
  ];
  const matched=explicitInvalid.find((phrase)=>body.includes(phrase));
  if(matched) return {invalid:true,reason:"product_page_explicit_invalid_message",detail:matched};
  const executable=productPageExecutableInvalidSignal(html,explicitInvalid);
  if(executable) return {invalid:true,reason:"product_page_explicit_invalid_message",detail:executable.mode+":"+executable.matched};
  try{
    const requested=new URL(String(requestedUrl||""));
    const final=new URL(String(finalUrl||requestedUrl||""));
    const supplier=supplierSiteUrl?new URL(String(supplierSiteUrl)):null;
    const requestedSpecific=(requested.pathname&&requested.pathname!=="/")||!!requested.search;
    const finalRoot=(!final.pathname||final.pathname==="/")&&!final.search&&!final.hash;
    const sameSupplier=!supplier||final.hostname.replace(/^www\./,"")===supplier.hostname.replace(/^www\./,"");
    if(requestedSpecific&&finalRoot&&sameSupplier) return {invalid:true,reason:"product_page_redirected_to_seller_home",detail:final.toString()};
  }catch(_e){}
  return {invalid:false,reason:"",detail:""};
}

function productRecoveryRotation(value,length){
  if(!length)return 0;let total=0;for(const ch of String(value||""))total=(total*33+ch.charCodeAt(0))>>>0;return total%length;
}
function recoveredProductUsable(row){
  row=plain(row);const url=ProductRanking.canonicalProductUrl(row.productUrl||row.url),image=first(row.imageUrl,row.imageOriginalUrl),title=first(row.productName,row.title);
  return !!(row.productPageLive===true&&row.inspectionComplete===true&&row.productDetailProof===true&&row.sameSupplierSite!==false&&ProductRanking.isSpecificProductUrl(url)&&isProductImageUrl(image)&&title&&!ProductRanking.isGenericProductName(title));
}
async function recoverInvalidProductReference(rowInput,invalidUrl,supplierSiteUrl,invalidState,params){
  const row=plain(rowInput);if(!supplierSiteUrl||plain(params).allowSupplierRecovery===false)return null;
  const sourcePages=[row.sourcePageUrl,row.discoverySourcePageUrl,row.categoryPageUrl,row.catalogPageUrl,row.productListUrl].map(value=>absoluteHttpUrl(supplierSiteUrl,value)).filter(value=>value&&sameSite(supplierSiteUrl,value));
  const invalidCanonical=ProductRanking.canonicalProductUrl(invalidUrl),source={url:supplierSiteUrl,supplierSiteUrl,supplierId:row.supplierId,supplierName:row.supplierName,title:row.supplierName,name:row.supplierName,supplierType:row.supplierType,trustScore:row.supplierTrustScore,supplierDecision:row.supplierDecision,approvalReady:row.supplierApprovalReady===true,evidenceReady:row.supplierEvidenceReady===true,supplyLane:row.supplyLane,discoverySource:row.discoverySource,officialDirectoryUrl:row.officialDirectoryUrl,sourcePageUrl:sourcePages[0]||"",sourcePageUrls:Array.from(new Set(sourcePages)),referenceProductUrl:invalidCanonical||invalidUrl||""};
  let discovery=null;try{discovery=await discoverSupplierProductsStep(source,{limit:40,timeoutMs:8000,recoveryMode:true});}catch(_e){discovery=null;}
  const candidates=array(discovery&&discovery.items);if(!candidates.length)return null;
  const options=plain(params),excludedUrls=new Set(array(options.excludedCanonicalUrls).map(value=>ProductRanking.canonicalProductUrl(value)).filter(Boolean)),excludedIdentities=new Set(array(options.excludedProductIdentities).map(text).filter(Boolean));
  if(invalidCanonical)excludedUrls.add(invalidCanonical);
  const pool=prepareProductInspectionPool(candidates,{limit:40}).filter(candidate=>{
    const url=ProductRanking.canonicalProductUrl(candidate&&candidate.productUrl),identity=ProductRanking.productIdentity(candidate);
    return !!url&&!excludedUrls.has(url)&&(!identity||!excludedIdentities.has(identity));
  });
  if(!pool.length)return null;
  const start=productRecoveryRotation(invalidCanonical||first(row.productName,row.title),pool.length),ordered=pool.slice(start).concat(pool.slice(0,start)).slice(0,16);
  for(const candidate of ordered){
    let checked=null;try{checked=await inspectProductCandidate(candidate,{timeoutMs:4500,allowSupplierRecovery:false});}catch(_e){checked=null;}
    if(!recoveredProductUsable(checked))continue;
    const checkedUrl=ProductRanking.canonicalProductUrl(checked&&checked.productUrl||checked&&checked.url),checkedIdentity=ProductRanking.productIdentity(checked);
    if(!checkedUrl||excludedUrls.has(checkedUrl)||(checkedIdentity&&excludedIdentities.has(checkedIdentity)))continue;
    return Object.assign({},checked,{
      recoveredProductReference:true,
      recoveredFromProductUrl:invalidCanonical||invalidUrl||null,
      recoveryReason:text(invalidState&&invalidState.reason)||"invalid_product_reference",
      recoveryDetail:text(invalidState&&invalidState.detail)||null,
      recoverySupplierUrl:supplierSiteUrl,
      recoveredAt:new Date().toISOString(),
      publicPublication:false,
      automaticImport:false
    });
  }
  return null;
}

async function inspectProductCandidate(item,params){
  const row=plain(item),originalUrl=absoluteHttpUrl(row.productUrl,row.productUrl),productUrl=ProductRanking.canonicalProductUrl(originalUrl),supplierSiteUrl=absoluteHttpUrl(row.supplierSiteUrl,row.supplierSiteUrl);
  // Existing corrupted candidates are unverified, NOT dead products. Preserve
  // identity and original data until an administrator restores a proven URL.
  if(isAccessChallengeUrl(originalUrl))return Object.assign({},row,{researchStatus:"inspection_deferred",productPageLive:false,inspectionComplete:false,inspectionDeferred:true,inspectedAt:new Date().toISOString(),inspectionError:{code:"ACCESS_CHALLENGE_NOT_PRODUCT",message:"Recorded URL is an access challenge; restore known original detail URL"}});
  if(!productUrl)return Object.assign({},row,{researchStatus:"invalid_product_url",productPageLive:false,inspectionComplete:true});
  if(!ProductRanking.isSpecificProductUrl(productUrl))return Object.assign({},row,{researchStatus:"source_catalog_not_individual_product",singleProductEvidenceVersion:1,productPageLive:false,inspectionComplete:true,productDetailProof:false,productEvidenceReviewRequired:true,productMediaReviewReasons:["source_catalog_not_individual_product"],publicPublication:false,automaticImport:false});
  const timeoutMs=boundedResearchTimeout(params&&params.timeoutMs,6000,3500,8000),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);try{
    const page=await (params&&params.strictPublicRead691===true
      ? strictPublicProductRead691(productUrl,timeoutMs)
      : fetchProductHtml(productUrl,controller));if(!page.ok){const retryable=retryableProviderStatus(page.status);return Object.assign({},row,{researchStatus:retryable?"inspection_deferred":page.status,productPageLive:false,inspectionComplete:!retryable,inspectionDeferred:retryable,inspectedAt:new Date().toISOString(),inspectionError:retryable?{code:text(page.status)||"TRANSIENT_FETCH",message:page.detail||"temporary product-page fetch failure"}:row.inspectionError});}
    if(isNonCommercialReferencePage(page.html,page.url))return Object.assign({},row,{
      researchStatus:'non_commercial_reference',productPageLive:false,inspectionComplete:true,
      productEvidenceReviewRequired:true,productMediaReviewReasons:['non_commercial_reference_not_retail_product'],
      inspectedAt:new Date().toISOString(),publicPublication:false,automaticImport:false
    });
    // A redirect to a catalog, brand landing or a different item must not
    // masquerade as the requested product. Keep original identity for review.
    const finalCanonical=ProductRanking.canonicalProductUrl(page.url);
    if(!ProductRanking.isSpecificProductUrl(finalCanonical))return Object.assign({},row,{researchStatus:"source_catalog_not_individual_product",singleProductEvidenceVersion:1,productPageLive:false,inspectionComplete:true,productDetailProof:false,productEvidenceReviewRequired:true,productMediaReviewReasons:["redirect_to_non_product_page"],publicPublication:false,automaticImport:false});
    const invalidPage=productPageInvalidState(page.html,productUrl,page.url,supplierSiteUrl);
    if(invalidPage.invalid){
      const recovered=await recoverInvalidProductReference(row,productUrl,supplierSiteUrl,invalidPage,params);
      if(recovered)return recovered;
      return Object.assign({},row,{researchStatus:invalidPage.reason,productPageLive:false,inspectionComplete:true,inspectedAt:new Date().toISOString(),inspectionError:{code:"PRODUCT_PAGE_INVALID",message:invalidPage.detail||invalidPage.reason},publicPublication:false,automaticImport:false});
    }
    const supplierMeta={supplierId:row.supplierId,supplierName:row.supplierName,supplierSiteUrl:supplierSiteUrl||row.supplierSiteUrl,supplierType:row.supplierType,trustScore:row.supplierTrustScore,supplierDecision:row.supplierDecision,approvalReady:row.supplierApprovalReady,evidenceReady:row.supplierEvidenceReady,supplyLane:row.supplyLane,discoverySource:row.discoverySource,officialDirectoryUrl:row.officialDirectoryUrl};
    const parsed=productRowsFromHtml(page.html,page.url,supplierMeta,20),pageCanonical=ProductRanking.canonicalProductUrl(canonicalPageUrl(page.html,page.url)),canonical=isAccessChallengeUrl(pageCanonical)?productUrl:(pageCanonical||productUrl),exact=parsed.find(x=>ProductRanking.canonicalProductUrl(x.productUrl)===canonical)||{},pageVideo=videoInfoFromHtml(page.html,page.url);
    const requestedId=ProductRanking.productIdFromUrl(productUrl),resolvedId=ProductRanking.productIdFromUrl(canonical);
    if(!ProductRanking.isSpecificProductUrl(canonical)||!sameSite(productUrl,canonical)||!sameSite(productUrl,finalCanonical)||
      (requestedId&&resolvedId&&requestedId!==resolvedId)||canonical!==finalCanonical&&canonical!==productUrl){return Object.assign({},row,{researchStatus:"product_identity_review_required",singleProductEvidenceVersion:1,productPageLive:false,inspectionComplete:true,productDetailProof:false,productEvidenceReviewRequired:true,productMediaReviewReasons:["canonical_product_identity_mismatch"],publicPublication:false,automaticImport:false});}
    const evidence=detailProductEvidence(page.html,page.url,canonical);
    const pageTitleRaw=meaningfulProductName(metaContent(page.html,["og:title","twitter:title"])||stripHtml((String(page.html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]));
    const pageTitle=providerEquivalentTitle(pageTitleRaw,row.supplierName)?"":pageTitleRaw;
    const candidateNames=[evidence.name,pageTitle]
      .map(meaningfulProductName).filter(name=>name&&!ProductRanking.isGenericProductName(name)&&!providerEquivalentTitle(name,row.supplierName));
    const resolvedName=candidateNames[0]||"",name=resolvedName||"상품명 확인 중";
    // Listing-card images may be useful discovery clues but are never proof
    // of the image on the actual seller detail page.
    const image=evidence.image||"",same=supplierSiteUrl?sameSite(supplierSiteUrl,page.url):true;
    // Whole-page price/stock regexes pick up recommendations, bundles and
    // unrelated offers. Use the matched Product node or explicit product OG
    // metadata only. Unknown prices remain unknown, never guessed.
    const pageProductMeta=/^product(?:[.:_-]|$)/i.test(metaContent(page.html,["og:type"]));
    const metaPrice=pageProductMeta?normalizedPrice(metaContent(page.html,["product:price:amount","og:price:amount"])):"";
    const pagePrice={price:metaPrice,priceCurrency:pageProductMeta?text(metaContent(page.html,["product:price:currency","og:price:currency"])).toUpperCase():""};
    const offer=plain(evidence.offer),price=first(offer.price,pagePrice.price),priceCurrency=first(offer.priceCurrency,pagePrice.priceCurrency),availability=first(offer.availability,pageProductMeta?metaContent(page.html,["product:availability","og:availability"]):"");
    const travelLike=travelInventoryUrl(canonical)||ProductRanking.tourRightProfile({productName:name,title:name,productUrl:canonical,url:canonical}).service===true;
    const travelEvidence=travelLike?travelDetailEvidence(page.html,canonical,exact):{verified:true,source:"not_travel"};
    // OG-only brand screenshots can resemble merchandise on a URL-shaped
    // landing page. Require independent product/offer evidence before the
    // private product-staging bridge may accept such a page.
    const independentDetailProof=evidence.titleEvidence==='json_ld_detail'&&evidence.imageEvidence==='json_ld_detail'||
      (evidence.titleEvidence==='detail_dom'&&evidence.imageEvidence==='detail_dom')||
      (pageProductMeta&&!!pageTitle&&!!evidence.image&&!!pagePrice.price)||
      (travelLike&&travelEvidence.verified===true&&!!evidence.name&&!!evidence.image);
    const promotionalPreviewOnly=!independentDetailProof&&evidence.imageEvidence==='open_graph_detail';
    // A digital reading page is not necessarily a saleable ebook/webtoon. A
    // paid edition, chapter or license must have price/offer or a local buy/rent
    // action; free readings and magazine articles stay private for review.
    const digitalContentDetail=/\/(?:ebooks?|webtoons?|webcomics?|comics?|digital-books?|episodes?)\//i.test(new URL(canonical).pathname);
    const digitalCommerceProof=!!(exact.offerPresent===true||pagePrice.price)||
      /(?:buy\s+(?:book|ebook|chapter|episode|now)|purchase\s+(?:book|ebook|chapter|episode)|rent\s+(?:book|ebook|chapter)|add\s+to\s+cart|구매하기|유료\s*(?:회차|웹툰|전자책)|소장하기|대여하기|장바구니에\s*담기|購入する|カートに入れる)/i.test(productPageVisibleText(page.html).slice(0,100000));
    const ready=!!resolvedName&&!!(evidence.name||pageTitle)&&!!image&&same&&ProductRanking.isSpecificProductUrl(canonical)&&travelEvidence.verified===true&&independentDetailProof&&!promotionalPreviewOnly&&(!digitalContentDetail||digitalCommerceProof);
    const mediaReviewReasons=[];
    if(!independentDetailProof)mediaReviewReasons.push('individual_product_identity_not_proven');
    if(promotionalPreviewOnly)mediaReviewReasons.push('site_preview_not_individual_item_evidence');
    if(digitalContentDetail&&!digitalCommerceProof)mediaReviewReasons.push('digital_purchase_evidence_missing');
    if(!evidence.image)mediaReviewReasons.push("product_image_not_verified_on_detail_page");
    if(!evidence.name&&!pageTitle)mediaReviewReasons.push("product_title_not_verified_on_detail_page");
    return Object.assign({},row,exact,{singleProductEvidenceVersion:1,id:row.id||exact.id||productIdSeed(canonical,name),productName:name,title:name,provisionalName:!resolvedName,productUrl:canonical,url:canonical,imageUrl:isProductImageUrl(image)?image:"",imageOriginalUrl:isProductImageUrl(image)?image:"",imageSource:evidence.imageEvidence||"unverified_detail",productDetailProof:independentDetailProof,productDetailEvidenceSource:evidence.titleEvidence||"",productEvidenceReviewRequired:mediaReviewReasons.length>0,productMediaReviewReasons:mediaReviewReasons,price,priceCurrency,availability,offerPresent:!!price,travelInventoryVerified:travelLike?travelEvidence.verified:undefined,travelInventoryEvidenceSource:travelLike?travelEvidence.source:undefined,videoUrl:evidence.titleEvidence==="json_ld_detail"?first(exact.videoUrl):"",videoContentUrl:evidence.titleEvidence==="json_ld_detail"?first(exact.videoContentUrl):"",videoEmbedUrl:evidence.titleEvidence==="json_ld_detail"?first(exact.videoEmbedUrl):"",videoThumbnailUrl:evidence.titleEvidence==="json_ld_detail"?first(exact.videoThumbnailUrl):"",videoSource:evidence.titleEvidence==="json_ld_detail"?first(exact.videoSource):"",supplierSiteUrl:supplierSiteUrl||exact.supplierSiteUrl,supplierId:first(row.supplierId,exact.supplierId),supplierType:first(row.supplierType,exact.supplierType),supplierTrustScore:Math.max(Number(row.supplierTrustScore)||0,Number(exact.supplierTrustScore)||0),supplierEvidenceReady:row.supplierEvidenceReady===true||exact.supplierEvidenceReady===true,supplierApprovalReady:row.supplierApprovalReady===true||exact.supplierApprovalReady===true,sourcePageUrl:first(row.sourcePageUrl,exact.sourcePageUrl,page.url),verifiedDetailPageUrl:page.url,productPageLive:true,sameSupplierSite:same,inspectionComplete:true,inspectedAt:new Date().toISOString(),researchStatus:ready?"ready_for_admin_review":"needs_manual_review",slotDecision:text(row.slotDecision)||"undecided",publicPublication:false,automaticImport:false});
  }finally{clearTimeout(timer);}
}

// HQ user-supplied URLs never use the legacy redirect-following fetch.
async function strictPublicProductRead691(url,timeoutMs){
  const Site=require("./lib/distribution-center-site-collection");
  try{
    if(Site.address(url)!==url)return{ok:false,status:"source_address_not_supported",url,html:""};
    const html=await Site.readPage({host:new URL(url).hostname,pages:[url],exactDetails:[url],prefixes:[]},url,Date.now()+timeoutMs);
    if(isRestrictedProductHtml(html))return{ok:false,status:"http_403",url,html:""};
    return{ok:true,status:"ok",url,html};
  }catch(e){return{ok:false,status:"source_read_unverified",url,html:"",detail:String(e?.sourceStage||"unverified")};}
}
async function inspectProductResearchStep(rawItems,params){
  const options=plain(params),timeoutMs=boundedResearchTimeout(options.timeoutMs,6000,3500,8000),allowSupplierRecovery=options.allowSupplierRecovery!==false,items=array(rawItems).slice(0,4),perItemTimeout=allowSupplierRecovery?timeoutMs+7500:timeoutMs+900,results=await Promise.allSettled(items.map((item)=>withTimeout(inspectProductCandidate(item,{timeoutMs,allowSupplierRecovery:options.strictPublicRead691===true?false:allowSupplierRecovery,strictPublicRead691:options.strictPublicRead691===true}),perItemTimeout)));
  const inspected=results.map((result,index)=>{
    if(result.status==="fulfilled")return result.value;
    const row=plain(items[index]),error=result.reason,status=providerErrorCode(error),retryable=retryableProviderStatus(status);
    return Object.assign({},row,{
      researchStatus:retryable?"inspection_deferred":"inspection_error",
      productPageLive:false,
      inspectionComplete:!retryable,
      inspectionDeferred:retryable,
      inspectedAt:new Date().toISOString(),
      inspectionError:{code:text(error&&error.code)||status||"INSPECTION_ERROR",message:text(error&&error.message||error)||"product inspection failed"},
      slotDecision:text(row.slotDecision)||"undecided",
      publicPublication:false,
      automaticImport:false
    });
  });
  return{ok:true,version:VERSION,items:inspected,failed:inspected.filter((row)=>row&&row.inspectionComplete===true&&row.researchStatus==="inspection_error").length,deferred:inspected.filter((row)=>row&&row.inspectionDeferred===true).length,timeoutMs};
}

module.exports={VERSION,runSelection,createSupplierResearchPlan,searchSupplierResearchStep,prepareSupplierInspectionPool,inspectSupplierResearchStep,buildSupplierReviewPool,discoverSupplierProductsStep,prepareProductInspectionPool,inspectProductResearchStep,productPageInvalidState};
