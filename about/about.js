(function () {
  "use strict";

  var STORAGE_KEY = "mybias-lp-lang";
  var SUPPORTED = ["ja", "en", "ko"];

  var COPY = {
    ja: {
      badge: "💸 交換も売却も手数料0円！🔒 決済リンクロックで安心取引",
      title: "推しのトレカ交換も、求譲バインダー作成も、これ1つで完結。",
      lead: "フリマのような高い手数料は一切なし。交換も売却（譲渡・買取）も完全無料。PayPayやアズカリなどの各種決済リンクを取引画面でロック管理でき、XのDM取引より安全・スムーズ。X用の求譲バインダーも秒速生成！",
      cta: "✨ 今すぐ無料で始める（登録30秒）",
      login: "すでにアカウントをお持ちの方はこちら（ログイン）",
      mockGroup: "ILLIT",
      mockSub: "デジタルバインダー",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "公式ジャケット＋QR付き",
      featuresEyebrow: "選ばれる理由",
      featuresTitle: "6つの神機能",
      featuresLead: "手数料0円と安心決済に加えて、推し活に必要な機能がそろっています。",
      f1k: "FEATURE 01",
      f1t: "💸 手数料0円！無料でトレカ交換＆売却",
      f1d: "フリマアプリのような高い販売手数料（10%等）や出品・交換手数料は一切なし。トレカ交換も、推しグッズの売却・買取も完全無料（0円）でやり取りできます。",
      f2k: "FEATURE 02",
      f2t: "🔒 各種決済リンクのロック機能で安全取引",
      f2d: "売却・買取時にPayPay（受け取りリンク）・アズカリ等の決済リンクをチャット／取引画面でロック（保護・公開制御）。支払いタイミングをコントロールでき、未払い・トラブルを防ぎながらSNSのDMより安心して進められます。",
      f3k: "FEATURE 03",
      f3t: "📒 Xシェア用「デジタルバインダー」秒速作成",
      f3d: "グループを選ぶだけで公式アルバムジャケットを自動取得！QRコード付きの可愛い求譲リスト画像を1タップで保存してそのままXにポスト可能。",
      f4k: "FEATURE 04",
      f4t: "💿 重複ゼロの「全グループ対応トレカ図鑑」",
      f4d: "封入・店舗特典・ラキドロまでアルバム別にスッキリ整理。持っているトレカ・欲しいトレカをひと目で管理。",
      f5k: "FEATURE 05",
      f5t: "🤝 自動集計＆不成立キャンセル「共同購入（Auto-GO）」",
      f5d: "面倒な人数集計や連絡を自動化！締切までに最小催行人数に満たない場合は自動キャンセルされる安心設計。",
      f6k: "FEATURE 06",
      f6t: "📱 スマホに入れてサクサク動く「アプリ＆通知対応」",
      f6d: "ホーム画面に追加するだけでアプリとして起動。取引チャットや通知もリアルタイムで届きます。",
      stepsEyebrow: "はじめてでも安心",
      stepsTitle: "かんたん3ステップ",
      stepsLead: "登録から取引まで、スマホだけで完結します。",
      s1t: "30秒で無料登録",
      s1d: "アイコン＆ユーザーネームを設定するだけ。招待コードがあれば特典も受け取れます。",
      s2t: "バインダー作成 or トレカを出品・検索",
      s2d: "求譲バインダーを画像化したり、欲しいトレカを探したり、出品もスムーズ。",
      s3t: "チャットでやり取り＆アプリ内完結",
      s3d: "売買時は決済リンクロックとアズカリ決済ガイド付きで安心。通知も届くので逃しません。",
      faqEyebrow: "FAQ",
      faqTitle: "よくある質問",
      faqLead: "気になるポイントをまとめました。",
      q1: "トレカの売却や交換に手数料はかかりますか？",
      a1: "いいえ！交換も売却（譲渡・買取）も、アプリ利用料・出品手数料・成約手数料すべて完全無料（0円）です。",
      q2: "お金のやり取り（売却・買取）は安全にできますか？",
      a2: "はい！取引画面で各種決済リンク（PayPayやアズカリ等）をロック管理できる機能を搭載しており、お互いの合意やタイミングに合わせて安全に受け渡しができるため、XのDM取引よりも安心してご利用いただけます。",
      q3: "どのグループに対応していますか？",
      a3: "最新新人グループから人気グループまでK-POP全グループに対応しています！",
      q4: "どうやってホーム画面にアプリを追加しますか？",
      a4: "Safari / Chromeの共有メニューから「ホーム画面に追加」を押すだけです！",
      finalTitle: "さあ、あなたの推し活トレカライフをもっと楽しくスマートに。",
      finalLead: "手数料0円・安心決済で、登録は約30秒。今すぐ無料でMyBiasを始めましょう。",
      finalCta: "無料でMyBiasを始める",
      terms: "利用規約",
      privacy: "プライバシーポリシー",
      support: "AIサポート窓口",
      takedown: "削除依頼窓口",
      copy: "© MyBias"
    },
    en: {
      badge: "💸 Trades & sales with ¥0 fees · 🔒 Locked payment links",
      title: "Trade photocards and build wish binders — all in one app.",
      lead: "No flea-market-style selling fees. Trades and sales (WTS/WTB) are completely free. Lock PayPay, Azukari, and other payment links in chat so timing stays under control — safer and smoother than X DMs. Generate X-ready wish binders in seconds too.",
      cta: "✨ Start free now (30-sec signup)",
      login: "Already have an account? Log in",
      mockGroup: "ILLIT",
      mockSub: "Digital binder",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "Official jacket + QR",
      featuresEyebrow: "Why fans choose us",
      featuresTitle: "6 standout features",
      featuresLead: "Zero fees and safer payments — plus everything you need for photocard life.",
      f1k: "FEATURE 01",
      f1t: "💸 ¥0 fees — free trades & sales",
      f1d: "No 10% marketplace selling fees, listing fees, or trade fees. Photocard swaps and merch sales/buys are completely free (¥0).",
      f2k: "FEATURE 02",
      f2t: "🔒 Payment-link lock for safer money deals",
      f2d: "On sales, lock PayPay receive links, Azukari, and other payment links in chat/trade screens. Control when they’re revealed to prevent unpaid deals — much safer than X DMs.",
      f3k: "FEATURE 03",
      f3t: "📒 Instant X-ready digital binders",
      f3d: "Pick a group and official album jackets load automatically. Save a cute QR wish list image in one tap and post to X.",
      f4k: "FEATURE 04",
      f4t: "💿 Zero-duplicate all-group catalog",
      f4d: "Organize inclusions, store benefits, and lucky draws by album. Track owned and wanted cards at a glance.",
      f5k: "FEATURE 05",
      f5t: "🤝 Auto-GO group buys with auto-cancel",
      f5d: "Headcounts and coordination run automatically. If the minimum isn’t met by deadline, it cancels safely.",
      f6k: "FEATURE 06",
      f6t: "📱 Fast phone app with realtime alerts",
      f6d: "Add it to your Home Screen to launch like an app. Trade chat and notifications arrive in realtime.",
      stepsEyebrow: "Easy start",
      stepsTitle: "3 simple steps",
      stepsLead: "From signup to trades — all on your phone.",
      s1t: "Free signup in 30 seconds",
      s1d: "Just set an icon and username. Invite codes unlock bonuses when available.",
      s2t: "Make a binder or list/search cards",
      s2d: "Export wish binders, find cards you want, or list extras smoothly.",
      s3t: "Chat and finish in-app",
      s3d: "Sales include payment-link lock and Azukari guidance. Notifications keep you on track.",
      faqEyebrow: "FAQ",
      faqTitle: "Frequently asked questions",
      faqLead: "Quick answers to common questions.",
      q1: "Are there fees for selling or trading photocards?",
      a1: "No. Trades and sales (WTS/WTB) are completely free — app use, listing, and closing fees are all ¥0.",
      q2: "Is paying for sales/buys safe?",
      a2: "Yes. You can lock payment links (PayPay, Azukari, and more) in the trade screen and reveal them when both sides are ready — safer and smoother than X DMs.",
      q3: "Which groups are supported?",
      a3: "From rising rookies to top acts — MyBias supports all K-POP groups.",
      q4: "How do I add it to my Home Screen?",
      a4: "In Safari or Chrome, open Share and tap “Add to Home Screen.”",
      finalTitle: "Make your photocard life cuter and smarter.",
      finalLead: "¥0 fees, safer payments, ~30-sec signup. Start MyBias free today.",
      finalCta: "Start MyBias for free",
      terms: "Terms of Use",
      privacy: "Privacy Policy",
      support: "AI Support",
      takedown: "Takedown requests",
      copy: "© MyBias"
    },
    ko: {
      badge: "💸 교환·판매 수수료 0원! 🔒 결제 링크 잠금으로 안심 거래",
      title: "포카 교환도, 구양도 바인더 제작도 이 하나로.",
      lead: "플리마켓처럼 높은 판매 수수료는 없어요. 교환도 판매(양도·구매)도 완전 무료. PayPay·아즈카리 등 결제 링크를 거래 화면에서 잠금 관리해 X DM보다 안전하고 부드럽게. X용 구양도 바인더도 초고속 생성!",
      cta: "✨ 지금 무료로 시작 (가입 30초)",
      login: "이미 계정이 있으신가요? 로그인",
      mockGroup: "ILLIT",
      mockSub: "디지털 바인더",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "공식 재킷 + QR",
      featuresEyebrow: "선택받는 이유",
      featuresTitle: "6가지 핵심 기능",
      featuresLead: "수수료 0원과 안심 결제에 더해, 덕질에 필요한 기능이 가득해요.",
      f1k: "FEATURE 01",
      f1t: "💸 수수료 0원! 무료로 포카 교환 & 판매",
      f1d: "플리마켓 앱처럼 높은 판매 수수료(10% 등)나 등록·교환 수수료가 전혀 없어요. 포카 교환도, 굿즈 판매·구매도 완전 무료(0원)로 진행됩니다.",
      f2k: "FEATURE 02",
      f2t: "🔒 각종 결제 링크 잠금으로 안전 거래",
      f2d: "판매·구매 시 PayPay(받기 링크)·아즈카리 등 결제 링크를 채팅/거래 화면에서 잠금(보호·공개 제어). 결제 타이밍을 조절해 미결제·트러블을 막고, SNS DM보다 안심하고 진행할 수 있어요.",
      f3k: "FEATURE 03",
      f3t: "📒 X 공유용 디지털 바인더 초고속 제작",
      f3d: "그룹만 고르면 공식 앨범 재킷을 자동 불러오기! QR이 있는 귀여운 구양도 리스트를 한 번에 저장해 X에 바로 올려요.",
      f4k: "FEATURE 04",
      f4t: "💿 중복 없는 전 그룹 포카 도감",
      f4d: "봉입·매장 특전·라키드로우까지 앨범별로 정리. 보유·원해요 카드를 한눈에.",
      f5k: "FEATURE 05",
      f5t: "🤝 자동 집계 & 미성립 취소 Auto-GO",
      f5d: "인원 집계와 연락을 자동화! 마감까지 최소 인원이 안 되면 안전하게 자동 취소됩니다.",
      f6k: "FEATURE 06",
      f6t: "📱 스마트폰에 넣는 빠른 앱 & 알림",
      f6d: "홈 화면에 추가하면 앱처럼 실행되고, 거래 채팅과 알림도 실시간으로 도착해요.",
      stepsEyebrow: "처음에도 쉽게",
      stepsTitle: "간단 3단계",
      stepsLead: "가입부터 거래까지 스마트폰으로 끝.",
      s1t: "30초 무료 가입",
      s1d: "아이콘과 사용자명만 설정하면 끝. 초대 코드가 있으면 혜택도 받을 수 있어요.",
      s2t: "바인더 제작 또는 포카 등록·검색",
      s2d: "구양도 바인더를 이미지로 만들거나, 원하는 포카를 찾고 등록하세요.",
      s3t: "채팅으로 진행 & 앱 안에서 완료",
      s3d: "거래 시 결제 링크 잠금과 아즈카리 가이드로 안심. 알림으로 놓치지 않아요.",
      faqEyebrow: "FAQ",
      faqTitle: "자주 묻는 질문",
      faqLead: "궁금한 점을 모았어요.",
      q1: "포카 판매나 교환에 수수료가 있나요?",
      a1: "아니요! 교환도 판매(양도·구매)도 앱 이용료·등록 수수료·성약 수수료 모두 완전 무료(0원)입니다.",
      q2: "돈 거래(판매·구매)는 안전한가요?",
      a2: "네! 거래 화면에서 각종 결제 링크(PayPay·아즈카리 등)를 잠금 관리할 수 있어, 서로 합의한 타이밍에 안전하게 주고할 수 있어요. X DM 거래보다 안심하고 이용할 수 있습니다.",
      q3: "어떤 그룹을 지원하나요?",
      a3: "신인부터 인기 그룹까지 K-POP 전 그룹에 대응합니다!",
      q4: "홈 화면에 앱을 어떻게 추가하나요?",
      a4: "Safari / Chrome 공유 메뉴에서 ‘홈 화면에 추가’만 누르면 됩니다!",
      finalTitle: "덕질 포카 라이프를 더 즐겁고 스마트하게.",
      finalLead: "수수료 0원·안심 결제, 가입 약 30초. 지금 무료로 MyBias를 시작해요.",
      finalCta: "무료로 MyBias 시작",
      terms: "이용약관",
      privacy: "개인정보처리방침",
      support: "AI 지원 창구",
      takedown: "삭제 요청 창구",
      copy: "© MyBias"
    }
  };

  function detectLang() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (SUPPORTED.indexOf(saved) >= 0) return saved;
    } catch (_) {}
    try {
      var q = new URLSearchParams(location.search).get("lang");
      if (SUPPORTED.indexOf(q) >= 0) return q;
    } catch (_) {}
    var nav = String((navigator.languages && navigator.languages[0]) || navigator.language || "ja").toLowerCase();
    if (nav.indexOf("ko") === 0) return "ko";
    if (nav.indexOf("en") === 0) return "en";
    return "ja";
  }

  function getAppUrl(query) {
    var host = String(location.hostname || "").toLowerCase();
    var q = "";
    if (query) q = String(query).indexOf("?") === 0 ? String(query) : "?" + String(query);
    var base;
    if (host === "localhost" || host === "127.0.0.1" || /\.web\.app$/.test(host) || /\.firebaseapp\.com$/.test(host) || /\.pages\.dev$/.test(host)) {
      base = location.origin + "/";
    } else if (host.indexOf("about.") === 0 || host === "about.mybias.jp") {
      base = "https://mybias.jp/";
    } else {
      base = location.origin + "/";
    }
    return base + q.replace(/^\?/, "?");
  }

  function applyCopy(lang) {
    var dict = COPY[lang] || COPY.ja;
    document.documentElement.lang = lang === "ko" ? "ko" : lang === "en" ? "en" : "ja";
    document.querySelectorAll("[data-lp]").forEach(function (node) {
      var key = node.getAttribute("data-lp");
      if (!key || dict[key] == null) return;
      if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") node.value = dict[key];
      else node.textContent = dict[key];
    });
    document.querySelectorAll("[data-lang]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-lang") === lang);
      btn.setAttribute("aria-pressed", btn.getAttribute("data-lang") === lang ? "true" : "false");
    });
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
  }

  function wireCtas() {
    document.querySelectorAll("[data-app-cta]").forEach(function (el) {
      var mode = el.getAttribute("data-app-cta") || "start";
      el.setAttribute("href", getAppUrl(mode === "login" ? "open=login" : ""));
    });
    document.querySelectorAll("[data-app-legal]").forEach(function (el) {
      var kind = el.getAttribute("data-app-legal") || "terms";
      if (kind === "terms") {
        el.setAttribute("href", getAppUrl("").replace(/\/$/, "") + "/terms");
        return;
      }
      el.setAttribute("href", getAppUrl("open=" + encodeURIComponent(kind)));
    });
  }

  function init() {
    var lang = detectLang();
    applyCopy(lang);
    wireCtas();
    document.querySelectorAll("[data-lang]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyCopy(btn.getAttribute("data-lang") || "ja");
      });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
