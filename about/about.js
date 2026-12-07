(function () {
  "use strict";

  var STORAGE_KEY = "mybias-lp-lang";
  var SUPPORTED = ["ja", "en", "ko"];

  var COPY = {
    ja: {
      badge: "🎀 K-POP全グループ対応・完全無料（0円）",
      title: "推しのトレカ交換も、求譲バインダー作成も、これ1つで完結。",
      lead: "X（旧Twitter）用の求譲バインダー画像を秒速生成！トレカ交換・譲渡・共同購入（Auto-GO）・公式ジャケット連動図鑑まで全部無料。",
      cta: "✨ 今すぐ無料で始める（登録30秒）",
      login: "すでにアカウントをお持ちの方はこちら（ログイン）",
      mockGroup: "ILLIT",
      mockSub: "Digital Binder",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "Official jacket + QR",
      featuresEyebrow: "選ばれる理由",
      featuresTitle: "4つの神機能",
      featuresLead: "推し活に必要なトレカ体験を、かわいく・速く・無料で。",
      f1k: "FEATURE 01",
      f1t: "📒 Xシェア用「デジタルバインダー」秒速作成",
      f1d: "グループを選ぶだけで公式アルバムジャケットを自動取得！QRコード付きの可愛い求譲リスト画像を1タップで保存してそのままXにポスト可能。",
      f2k: "FEATURE 02",
      f2t: "💿 重複ゼロの「全グループ対応トレカ図鑑」",
      f2d: "封入・店舗特典・ラキドロまでアルバム別にスッキリ整理。持っているトレカ・欲しいトレカをひと目で管理。",
      f3k: "FEATURE 03",
      f3t: "🤝 自動集計＆不成立キャンセル「共同購入（Auto-GO）」",
      f3d: "面倒な人数集計や連絡を自動化！締切までに最小催行人数に満たない場合は自動キャンセルされる安心設計。",
      f4k: "FEATURE 04",
      f4t: "📱 アプリみたいにサクサク動く「PWA＆通知対応」",
      f4d: "ストア審査待ち不要！ホーム画面に追加するだけで全画面アプリとして起動し、取引チャットや通知もリアルタイムで届く。",
      stepsEyebrow: "はじめてでも安心",
      stepsTitle: "かんたん3ステップ",
      stepsLead: "登録から取引まで、スマホだけで完結します。",
      s1t: "30秒で無料登録",
      s1d: "アイコン＆ユーザーネームを設定するだけ。招待コードがあれば特典も受け取れます。",
      s2t: "バインダー作成 or トレカを出品・検索",
      s2d: "求譲バインダーを画像化したり、欲しいトレカを探したり、出品もスムーズ。",
      s3t: "チャットでやり取り＆アプリ内完結",
      s3d: "売買時はアズカリ決済ガイド付きで安心。通知も届くので逃しません。",
      faqEyebrow: "FAQ",
      faqTitle: "よくある質問",
      faqLead: "気になるポイントをまとめました。",
      q1: "本当に完全無料ですか？手数料はかかりますか？",
      a1: "アプリ利用料・出品手数料・成約手数料すべて0円です！",
      q2: "どのグループに対応していますか？",
      a2: "最新新人グループから人気グループまでK-POP全グループに対応しています！",
      q3: "どうやってホーム画面にアプリを追加しますか？",
      a3: "Safari / Chromeの共有メニューから「ホーム画面に追加」を押すだけです！",
      finalTitle: "さあ、あなたの推し活トレカライフをもっと楽しくスマートに。",
      finalLead: "登録は約30秒。今すぐ無料でMyBiasを始めましょう。",
      finalCta: "無料でMyBiasを始める",
      terms: "利用規約",
      privacy: "プライバシーポリシー",
      support: "AIサポート窓口",
      takedown: "削除依頼窓口",
      copy: "© MyBias"
    },
    en: {
      badge: "🎀 All K-POP groups · 100% free",
      title: "Trade photocards and build wish binders — all in one app.",
      lead: "Generate X-ready wish binder images in seconds. Trading, transfers, Auto-GO group buys, and official jacket catalogs — all free.",
      cta: "✨ Start free now (30-sec signup)",
      login: "Already have an account? Log in",
      mockGroup: "ILLIT",
      mockSub: "Digital Binder",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "Official jacket + QR",
      featuresEyebrow: "Why fans choose us",
      featuresTitle: "4 standout features",
      featuresLead: "Cute, fast, and free — built for photocard life.",
      f1k: "FEATURE 01",
      f1t: "📒 Instant X-ready digital binders",
      f1d: "Pick a group and official album jackets load automatically. Save a cute QR wish list image in one tap and post to X.",
      f2k: "FEATURE 02",
      f2t: "💿 Zero-duplicate all-group catalog",
      f2d: "Organize inclusions, store benefits, and lucky draws by album. Track owned and wanted cards at a glance.",
      f3k: "FEATURE 03",
      f3t: "🤝 Auto-GO group buys with auto-cancel",
      f3d: "Headcounts and coordination run automatically. If the minimum isn’t met by deadline, it cancels safely.",
      f4k: "FEATURE 04",
      f4t: "📱 PWA speed with realtime alerts",
      f4d: "No app-store wait. Add to Home Screen for a full-screen app with live chat and notifications.",
      stepsEyebrow: "Easy start",
      stepsTitle: "3 simple steps",
      stepsLead: "From signup to trades — all on your phone.",
      s1t: "Free signup in 30 seconds",
      s1d: "Just set an icon and username. Invite codes unlock bonuses when available.",
      s2t: "Make a binder or list/search cards",
      s2d: "Export wish binders, find cards you want, or list extras smoothly.",
      s3t: "Chat and finish in-app",
      s3d: "Sales include Azukari payment guidance. Notifications keep you on track.",
      faqEyebrow: "FAQ",
      faqTitle: "Frequently asked questions",
      faqLead: "Quick answers to common questions.",
      q1: "Is it really free? Any fees?",
      a1: "Yes — app use, listing, and closing fees are all ¥0.",
      q2: "Which groups are supported?",
      a2: "From rising rookies to top acts — MyBias supports all K-POP groups.",
      q3: "How do I add it to my Home Screen?",
      a3: "In Safari or Chrome, open Share and tap “Add to Home Screen.”",
      finalTitle: "Make your photocard life cuter and smarter.",
      finalLead: "Signup takes about 30 seconds. Start MyBias free today.",
      finalCta: "Start MyBias for free",
      terms: "Terms of Use",
      privacy: "Privacy Policy",
      support: "AI Support",
      takedown: "Takedown requests",
      copy: "© MyBias"
    },
    ko: {
      badge: "🎀 전 K-POP 그룹 대응 · 완전 무료",
      title: "포카 교환도, 구양도 바인더 제작도 이 하나로.",
      lead: "X용 구양도 바인더 이미지를 초고속 생성! 교환·양도·공동구매(Auto-GO)·공식 재킷 연동 도감까지 모두 무료.",
      cta: "✨ 지금 무료로 시작 (가입 30초)",
      login: "이미 계정이 있으신가요? 로그인",
      mockGroup: "ILLIT",
      mockSub: "Digital Binder",
      mockAlbum: "Super Real Me",
      mockAlbumSub: "Official jacket + QR",
      featuresEyebrow: "선택받는 이유",
      featuresTitle: "4가지 핵심 기능",
      featuresLead: "귀엽고 빠르고 무료하게, 포카 라이프를 완성해요.",
      f1k: "FEATURE 01",
      f1t: "📒 X 공유용 디지털 바인더 초고속 제작",
      f1d: "그룹만 고르면 공식 앨범 재킷을 자동 불러오기! QR이 있는 귀여운 구양도 리스트를 한 번에 저장해 X에 바로 올려요.",
      f2k: "FEATURE 02",
      f2t: "💿 중복 없는 전 그룹 포카 도감",
      f2d: "봉입·매장 특전·라키드로우까지 앨범별로 정리. 보유·원해요 카드를 한눈에.",
      f3k: "FEATURE 03",
      f3t: "🤝 자동 집계 & 미성립 취소 Auto-GO",
      f3d: "인원 집계와 연락을 자동화! 마감까지 최소 인원이 안 되면 안전하게 자동 취소됩니다.",
      f4k: "FEATURE 04",
      f4t: "📱 앱처럼 빠른 PWA & 알림",
      f4d: "스토어 심사 대기 없이 홈 화면에 추가하면 전체 화면 앱처럼 실행되고, 채팅·알림도 실시간으로 도착해요.",
      stepsEyebrow: "처음에도 쉽게",
      stepsTitle: "간단 3단계",
      stepsLead: "가입부터 거래까지 스마트폰으로 끝.",
      s1t: "30초 무료 가입",
      s1d: "아이콘과 사용자명만 설정하면 끝. 초대 코드가 있으면 혜택도 받을 수 있어요.",
      s2t: "바인더 제작 또는 포카 등록·검색",
      s2d: "구양도 바인더를 이미지로 만들거나, 원하는 포카를 찾고 등록하세요.",
      s3t: "채팅으로 진행 & 앱 안에서 완료",
      s3d: "거래 시 아즈카리 결제 가이드로 안심. 알림으로 놓치지 않아요.",
      faqEyebrow: "FAQ",
      faqTitle: "자주 묻는 질문",
      faqLead: "궁금한 점을 모았어요.",
      q1: "정말 완전 무료인가요? 수수료가 있나요?",
      a1: "앱 이용료·등록 수수료·성약 수수료 모두 0원입니다!",
      q2: "어떤 그룹을 지원하나요?",
      a2: "신인부터 인기 그룹까지 K-POP 전 그룹에 대응합니다!",
      q3: "홈 화면에 앱을 어떻게 추가하나요?",
      a3: "Safari / Chrome 공유 메뉴에서 ‘홈 화면에 추가’만 누르면 됩니다!",
      finalTitle: "덕질 포카 라이프를 더 즐겁고 스마트하게.",
      finalLead: "가입은 약 30초. 지금 무료로 MyBias를 시작해요.",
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
      // /about preview on main domain → same origin app root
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
