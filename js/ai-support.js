(function () {
  "use strict";

  const CATEGORY = {
    CRITICAL_BUG: "critical_bug",
    TAKEDOWN: "takedown_request",
    FEATURE: "feature_request",
    GENERAL: "general_inquiry"
  };

  const PRIORITY = {
    [CATEGORY.CRITICAL_BUG]: "high",
    [CATEGORY.TAKEDOWN]: "high",
    [CATEGORY.FEATURE]: "low",
    [CATEGORY.GENERAL]: "medium"
  };

  const FAQ_CHIPS = [
    { id: "pwa", icon: "📱", key: "support.chip.pwa" },
    { id: "binder", icon: "📒", key: "support.chip.binder" },
    { id: "autogo", icon: "🤝", key: "support.chip.autogo" },
    { id: "bug", icon: "🐞", key: "support.chip.bug", forceTicket: "bug" },
    { id: "takedown", icon: "🗑️", key: "support.chip.takedown", forceTicket: "takedown" }
  ];

  const KB = {
    ja: [
      {
        id: "compensation",
        priority: 20,
        tags: ["保証", "補償", "返金", "詐欺", "騙された", "だまされた", "届かない", "トラブル", "仲介", "仲裁", "弁償", "金銭", "お金", "保証して", "補償して", "refund", "scam", "guarantee", "compensation", "사기", "보상", "환불"],
        title: "金銭補償・トラブル仲介・詐欺被害について",
        body: "MyBiasは有志運営のプラットフォームのため、ユーザー間の取引における金銭補償・返金保証・個別トラブルの仲介は原則行っておりません。高額な売買や金銭取引を行う場合は、マイページの「アズカリ決済ガイド」をご確認のうえ、安全なエスクロー決済等のご利用を強くおすすめします。万が一悪質な詐欺行為があった場合は、該当ユーザーの通報および「運営へ報告する」から詳細をお知らせください（アカウント停止等の対応を行います）。"
      },
      {
        id: "azukari",
        priority: 12,
        tags: ["アズカリ", "あずかり", "決済", "支払い", "支払", "手数料", "無料", "料金", "振込", "エスクロー", "pay", "fee", "free", "수수료", "결제"],
        title: "アズカリ決済・支払い方法・手数料",
        body: "MyBias自体のアプリ利用料・出品手数料・取引成約手数料はすべて「完全無料（0円）」です！金銭の受け渡しが必要な売買取引では、マイページ内の「アズカリ決済ガイド」の手順に沿って安全にお取引いただけます。"
      },
      {
        id: "shipping",
        priority: 8,
        tags: ["発送", "配送", "郵送", "梱包", "硬質ケース", "スリーブ", "郵便", "追跡", "クリックポスト", "レターパック", "shipping", "delivery", "배송", "포장"],
        title: "配送方法・梱包・発送について",
        body: "トレカの発送時は、水濡れ・折れ防止のため「スリーブ＋硬質ケース（または厚紙補強）＋OPP袋」での梱包を推奨しています。高額トレカの場合は追跡可能な配送方法（クリックポスト・メルカリ便・レターパック等）をご利用ください。"
      },
      {
        id: "cancel",
        priority: 10,
        tags: ["キャンセル", "取消", "取り消し", "連絡つかない", "連絡がつかない", "返信ない", "返信がない", "放置", "評価", "無断キャンセル", "cancel", "no reply", "취소", "연락"],
        title: "取引キャンセル・相手と連絡がつかない場合",
        body: "取引成立後の無断キャンセルはマナー違反となります。やむを得ずキャンセルする場合は必ず取引チャットで相手に相談してください。相手から数日以上返信がない場合は、取引画面のキャンセル機能または「運営へ報告する」からご連絡ください。"
      },
      {
        id: "binder",
        priority: 10,
        tags: ["バインダー", "枚数", "上限", "枠", "増やす", "解放", "ジャケット", "qr", "デジタルバインダー", "binder", "limit", "slot", "바인더", "한도"],
        title: "デジタルバインダーの作成上限・解放条件",
        body: "デジタルバインダーは有効出品数に応じて段階解放されます。0〜5出品で最大2冊（2ページ/冊）、6〜9出品で最大6冊、10出品以上で8冊＋以降2出品ごとに+1冊。ページは0〜3出品で2ページ、4〜7出品で4ページ、8出品以上で5ページです。出品取り消しで上限超過になるとロックされ、再出品または運営への解除申請で解除できます。"
      },
      {
        id: "autogo",
        priority: 10,
        tags: ["auto-go", "autogo", "オートゴー", "共同購入", "人数", "不成立", "自動キャンセル", "締切", "最小催行", "group order", "공동구매", "공구"],
        title: "共同購入（Auto-GO）の仕組み・自動キャンセル",
        body: "共同購入（Auto-GO）は、募集締切までに最小催行人数に達しなかった場合、自動的に不成立（キャンセル）となり主催者・参加者全員に通知が届きます。"
      },
      {
        id: "pwa",
        priority: 10,
        tags: ["ホーム画面", "アプリ", "インストール", "通知", "届かない", "pwa", "iphone", "safari", "ホームに追加", "プッシュ通知", "install", "notification", "알림", "홈화면"],
        title: "ホーム画面追加（PWA）・プッシュ通知",
        body: "XやLINEから開いている場合は画面下の共有ボタン（□に↑）から、Safariの場合は下部メニュー「…」＞「共有」から「ホーム画面に追加」をタップすると、全画面アプリとして使えてプッシュ通知も届くようになります！"
      },
      {
        id: "takedown",
        priority: 14,
        tags: ["ブロック", "通報", "退会", "アカウント削除", "削除依頼", "著作権", "権利者", "肖像権", "block", "report", "delete", "copyright", "차단", "신고", "탈퇴"],
        title: "ブロック・通報・退会・権利者削除依頼",
        body: "悪質ユーザーはプロフィール画面から「ブロック」できます。画像等の権利者様からの削除依頼や緊急の通報は、下の「👎 解決しない・運営へ報告する」ボタンから送信いただければ、自動審査システムが最優先（高緊急度）として受け付けます。"
      },
      {
        id: "listing",
        priority: 4,
        tags: ["出品", "投稿できない", "保存できない", "エラー", "出品できない"],
        title: "出品できないとき",
        body: "出品できない場合は次を確認してください。\n\n1. ログイン済みか\n2. グループとアルバムが選択されているか\n3. 写真サイズが大きすぎないか（再圧縮されることがあります）\n4. 通信状態\n\nそれでもダメな場合は「不具合報告」から端末・再現手順を送ってください。"
      }
    ],
    en: [
      {
        id: "compensation",
        priority: 20,
        tags: ["guarantee", "compensation", "refund", "scam", "fraud", "ripped off", "not delivered", "trouble", "mediate", "mediation", "money", "payment dispute", "保証", "補償", "詐欺", "사기", "보상", "환불"],
        title: "Compensation, disputes, and scam reports",
        body: "MyBias is volunteer-run, so we generally do not provide money compensation, refund guarantees, or mediation for disputes between users. For high-value trades, check My Page → “🔒 Azukari payment guide” and use safer escrow-style payment when possible. If you face a scam, report the user and send details via “Not resolved / report to staff” so we can take account actions such as suspension."
      },
      {
        id: "azukari",
        priority: 12,
        tags: ["azukari", "payment", "pay", "fee", "fees", "free", "charge", "transfer", "escrow", "commission", "수수료", "결제", "アズカリ", "手数料"],
        title: "Azukari payment, fees, and payouts",
        body: "MyBias app usage, listing fees, and deal completion fees are all completely free (¥0). For buy/sell trades that need money transfer, follow the “🔒 Azukari payment guide” on My Page for safer settlement steps."
      },
      {
        id: "shipping",
        priority: 8,
        tags: ["shipping", "delivery", "pack", "packing", "sleeve", "toploader", "mail", "tracking", "postal", "배송", "포장", "発送", "梱包"],
        title: "Shipping, packing, and delivery",
        body: "When shipping photocards, we recommend sleeve + toploader (or thick cardboard) + OPP bag to prevent water damage and bends. For high-value cards, use a tracked method (e.g. Click Post, Mercari shipping, Letter Pack)."
      },
      {
        id: "cancel",
        priority: 10,
        tags: ["cancel", "cancellation", "no reply", "no response", "ignored", "ghosting", "rating", "review", "취소", "연락", "キャンセル"],
        title: "Cancellations and no-reply counterparties",
        body: "Canceling without notice after a deal is agreed is against etiquette. If you must cancel, always talk in the trade chat first. If there is no reply for several days, use the cancel option in the trade screen or contact us via “Not resolved / report to staff”."
      },
      {
        id: "binder",
        priority: 10,
        tags: ["binder", "limit", "slot", "slots", "unlock", "jacket", "qr", "album jacket", "바인더", "한도", "バインダー", "枠"],
        title: "Digital binder limits and unlocks",
        body: "Digital binder slots scale with valid listings: 0–5 → 2 binders (2 pages), 6–9 → 6 binders, 10+ → 8 binders then +1 per 2 more listings. Pages: 0–3 → 2, 4–7 → 4, 8+ → 5. If canceling listings puts you over the limit, binders lock until you list again or staff approves an unlock request."
      },
      {
        id: "autogo",
        priority: 10,
        tags: ["auto-go", "autogo", "group order", "group buy", "quota", "auto cancel", "deadline", "minimum people", "공동구매", "공구", "共同購入"],
        title: "Auto-GO / group order auto-cancel",
        body: "Auto-GO (group order) automatically fails (cancels) if the minimum participant count is not reached by the deadline, and everyone (host + joiners) is notified."
      },
      {
        id: "pwa",
        priority: 10,
        tags: ["home screen", "install", "app", "notification", "notifications", "pwa", "iphone", "safari", "push", "알림", "홈화면", "ホーム画面"],
        title: "Add to Home Screen (PWA) and push notifications",
        body: "If you opened MyBias from X or LINE, use the share button (□↑). In Safari, open “…” → Share → Add to Home Screen. This enables fullscreen use and makes push notifications more reliable."
      },
      {
        id: "takedown",
        priority: 14,
        tags: ["block", "report", "delete account", "withdraw", "takedown", "copyright", "rights holder", "dmca", "차단", "신고", "탈퇴", "削除依頼", "著作権"],
        title: "Block, report, account deletion, rights takedown",
        body: "You can block abusive users from their profile. Rights-holder image takedown requests and urgent reports can be sent with “👎 Not resolved / report to staff”; our auto-triage treats them as highest priority."
      },
      {
        id: "listing",
        priority: 4,
        tags: ["listing", "cannot post", "upload", "error", "cannot sell"],
        title: "When listing fails",
        body: "Please check login, group/album selection, image size, and network. If it still fails, report a bug with your device and steps to reproduce."
      }
    ],
    ko: [
      {
        id: "compensation",
        priority: 20,
        tags: ["사기", "보상", "환불", "보증", "금전", "돈", "중재", "분쟁", "안 옴", "속았", "guarantee", "compensation", "refund", "scam", "保証", "補償", "詐欺"],
        title: "금전 보상·분쟁 중재·사기 피해",
        body: "MyBias는 자원 운영 플랫폼이라 이용자 간 거래의 금전 보상·환불 보증·개별 분쟁 중재는 원칙적으로 하지 않습니다. 고액 거래는 마이페이지의 「🔒 아즈카리 결제 가이드」를 확인하고 안전한 에스크로성 결제를 권장합니다. 악질 사기가 있었다면 해당 유저를 신고하고 「운영 보고」로 자세한 내용을 보내 주세요(계정 정지 등 조치)."
      },
      {
        id: "azukari",
        priority: 12,
        tags: ["아즈카리", "결제", "지불", "수수료", "무료", "요금", "송금", "pay", "fee", "free", "アズカリ", "手数料"],
        title: "아즈카리 결제·지불·수수료",
        body: "MyBias 앱 이용료·판매 등록 수수료·거래 성사 수수료는 모두 완전 무료(0원)입니다! 금전 전달이 필요한 거래는 마이페이지의 「🔒 아즈카리 결제 가이드」 절차를 따라 안전하게 진행해 주세요."
      },
      {
        id: "shipping",
        priority: 8,
        tags: ["배송", "발송", "포장", "슬리브", "하드케이스", "우편", "추적", "shipping", "delivery", "発送", "梱包"],
        title: "배송·포장·발송 안내",
        body: "포카 발송 시 물·꺾임 방지를 위해 「슬리브 + 하드케이스(또는 두꺼운 종이 보강) + OPP 봉투」 포장을 권장합니다. 고액 포카는 추적이 가능한 배송(클릭포스트·메루카리 배송·레터팩 등)을 이용해 주세요."
      },
      {
        id: "cancel",
        priority: 10,
        tags: ["취소", "연락", "답장 없음", "무응답", "방치", "평가", "일방 취소", "cancel", "no reply", "キャンセル"],
        title: "거래 취소·상대 연락 두절",
        body: "거래 성사 후 무단 취소는 매너 위반입니다. 부득이하게 취소할 때는 반드시 거래 채팅으로 상대와 상의해 주세요. 며칠 이상 답장이 없으면 거래 화면의 취소 기능 또는 「운영 보고」로 연락해 주세요."
      },
      {
        id: "binder",
        priority: 10,
        tags: ["바인더", "한도", "슬롯", "늘리기", "해제", "재킷", "qr", "binder", "limit", "slot", "バインダー", "枠"],
        title: "디지털 바인더 한도·해제 조건",
        body: "디지털 바인더는 유효 판매글 수에 따라 단계적으로 열립니다. 0~5개→최대 2권(2페이지), 6~9개→6권, 10개 이상→8권+이후 2개마다 +1. 페이지는 0~3→2, 4~7→4, 8+→5입니다. 판매글을 줄여 한도를 넘기면 잠기며, 다시 올리거나 운영 해제 신청으로 풀 수 있습니다."
      },
      {
        id: "autogo",
        priority: 10,
        tags: ["auto-go", "autogo", "공동구매", "공구", "인원", "미성사", "자동 취소", "마감", "group order", "共同購入"],
        title: "공동구매(Auto-GO) 자동 취소",
        body: "공동구매(Auto-GO)는 모집 마감까지 최소 진행 인원에 도달하지 못하면 자동으로 미성사(취소)되며 주최자·참가자 전원에게 알림이 갑니다."
      },
      {
        id: "pwa",
        priority: 10,
        tags: ["홈화면", "홈 화면", "앱", "설치", "알림", "푸시", "pwa", "iphone", "safari", "install", "notification", "ホーム画面"],
        title: "홈 화면 추가(PWA)·푸시 알림",
        body: "X·LINE에서 연 경우 하단 공유 버튼(□↑)으로, Safari에서는 「…」→「공유」→「홈 화면에 추가」를 누르면 전체 화면 앱처럼 사용할 수 있고 푸시 알림도 받기 쉬워집니다!"
      },
      {
        id: "takedown",
        priority: 14,
        tags: ["차단", "신고", "탈퇴", "계정 삭제", "삭제 요청", "저작권", "권리자", "block", "report", "copyright", "削除依頼", "著作権"],
        title: "차단·신고·탈퇴·권리자 삭제 요청",
        body: "악질 이용자는 프로필에서 「차단」할 수 있습니다. 이미지 권리자 삭제 요청이나 긴급 신고는 「👎 해결 안 됨·운영 보고」로 보내 주시면 자동 심사에서 최우선(높은 긴급도)으로 접수합니다."
      },
      {
        id: "listing",
        priority: 4,
        tags: ["판매", "업로드", "오류", "등록 안됨", "안 올라감"],
        title: "판매글이 안 올라갈 때",
        body: "로그인, 그룹/앨범 선택, 이미지 크기, 네트워크를 확인해 주세요. 계속되면 버그 신고로 기기와 재현 절차를 보내 주세요."
      }
    ]
  };

  const UI = {
    ja: {
      title: "🎀 MyBias AIサポート（24時間自動応答）",
      subtitle: "夜間も一次対応",
      back: "← 戻る",
      placeholder: "質問を入力…",
      send: "送信",
      chips: "よくある質問",
      welcome: "こんにちは！MyBias AIサポートです。使い方・不具合・削除依頼など、まずはこちらで即答します。下のチップを押すか、自由に質問してください。",
      resolved: "👍 解決した",
      unresolved: "👎 解決しない・運営へ報告する",
      thanksResolved: "解決できてよかったです！また何かあればいつでもどうぞ。",
      ticketIntro: "運営へ引き継ぎます。内容を書いて送信してください。AIが緊急度を自動判定します。",
      ticketSubject: "種別",
      ticketBody: "詳細（必須）",
      ticketDetailPlaceholder: "詳しい状況や発生した手順をご記入ください",
      ticketSubmit: "チケットを送信",
      ticketCancel: "閉じる",
      ticketSent: "チケットを受け付けました。優先度に応じて確認します。",
      needLogin: "チケット送信にはログインが必要です。",
      needDetail: "もう少し詳しく書いてください（10文字以上）。",
      typing: "回答を作成中…",
      fallback: "ご質問ありがとうございます。該当する公式ガイドを見つけきれませんでしたが、下の「解決しない・運営へ報告する」から詳細を送っていただければ、運営側で確認します。",
      subjects: {
        bug: "不具合・バグ報告",
        takedown: "権利者削除依頼",
        feature: "機能要望",
        general: "一般問い合わせ"
      }
    },
    en: {
      title: "🎀 MyBias AI Support (24h auto reply)",
      subtitle: "First-response desk anytime",
      back: "← Back",
      placeholder: "Type your question…",
      send: "Send",
      chips: "Quick questions",
      welcome: "Hi! I’m MyBias AI Support. Ask about how-to, bugs, or takedown requests. Tap a chip or type freely.",
      resolved: "👍 Resolved",
      unresolved: "👎 Not resolved / report to staff",
      thanksResolved: "Glad that helped! Come back anytime.",
      ticketIntro: "We’ll escalate to staff. Describe the issue — AI will classify urgency automatically.",
      ticketSubject: "Type",
      ticketBody: "Details (required)",
      ticketDetailPlaceholder: "Describe what happened and the steps to reproduce",
      ticketSubmit: "Submit ticket",
      ticketCancel: "Close",
      ticketSent: "Ticket received. We’ll review by priority.",
      needLogin: "Please log in to submit a ticket.",
      needDetail: "Please add more detail (10+ characters).",
      typing: "Writing a reply…",
      fallback: "Thanks for asking. I couldn’t match a guide confidently — please use “Not resolved / report to staff” so humans can review.",
      subjects: {
        bug: "Bug report",
        takedown: "Rights holder takedown",
        feature: "Feature request",
        general: "General inquiry"
      }
    },
    ko: {
      title: "🎀 MyBias AI 지원 (24시간 자동응답)",
      subtitle: "야간에도 1차 응대",
      back: "← 뒤로",
      placeholder: "질문을 입력…",
      send: "보내기",
      chips: "자주 묻는 질문",
      welcome: "안녕하세요! MyBias AI 지원입니다. 사용법·오류·삭제 요청을 바로 답해 드려요. 칩을 누르거나 자유롭게 질문해 주세요.",
      resolved: "👍 해결됐어요",
      unresolved: "👎 해결 안 됨·운영 보고",
      thanksResolved: "도움이 되었다니 다행이에요! 또 궁금한 점이 있으면 언제든요.",
      ticketIntro: "운영으로 전달합니다. 내용을 적어 보내 주세요. AI가 긴급도를 자동 분류합니다.",
      ticketSubject: "유형",
      ticketBody: "상세 내용 (필수)",
      ticketDetailPlaceholder: "자세한 상황과 재현 절차를 적어 주세요",
      ticketSubmit: "티켓 보내기",
      ticketCancel: "닫기",
      ticketSent: "티켓을 접수했어요. 우선순위에 따라 확인합니다.",
      needLogin: "티켓 전송에는 로그인이 필요합니다.",
      needDetail: "조금 더 자세히 적어 주세요 (10자 이상).",
      typing: "답변 작성 중…",
      fallback: "질문 감사해요. 가이드를 확실히 찾지 못했어요. ‘해결 안 됨·운영 보고’로 자세한 내용을 보내 주세요.",
      subjects: {
        bug: "버그 신고",
        takedown: "권리자 삭제 요청",
        feature: "기능 요청",
        general: "일반 문의"
      }
    }
  };

  let state = {
    open: false,
    messages: [],
    pendingTicketHint: "",
    originalQuestion: "",
    chatContext: [],
    forceCategory: "",
    returnTab: "mypage",
    navWasHidden: false,
    fabWasHidden: false
  };

  function lang() {
    const raw = window.getAppLanguage?.() || window.MyBiasI18n?.getLanguage?.() || "ja";
    return UI[raw] ? raw : "ja";
  }

  function tUi(key) {
    const pack = UI[lang()] || UI.ja;
    return pack[key] || UI.ja[key] || key;
  }

  function chipLabel(chip) {
    const map = {
      ja: {
        pwa: "📱 ホーム画面にアプリを追加する方法は？",
        binder: "📒 デジタルバインダーの枠を増やすには？",
        autogo: "🤝 共同購入（Auto-GO）の自動キャンセルとは？",
        bug: "🐞 不具合・バグを報告したい",
        takedown: "🗑️ 画像の削除依頼・権利者窓口"
      },
      en: {
        pwa: "📱 How do I add the app to Home Screen?",
        binder: "📒 How do I unlock more binder slots?",
        autogo: "🤝 What is Auto-GO auto-cancel?",
        bug: "🐞 Report a bug",
        takedown: "🗑️ Image takedown / rights desk"
      },
      ko: {
        pwa: "📱 홈 화면에 앱 추가하는 방법은?",
        binder: "📒 디지털 바인더 한도 늘리려면?",
        autogo: "🤝 Auto-GO 자동 취소란?",
        bug: "🐞 버그 신고하고 싶어요",
        takedown: "🗑️ 이미지 삭제 요청·권리자 창구"
      }
    };
    return (map[lang()] || map.ja)[chip.id] || chip.id;
  }

  function toHiragana(text) {
    return String(text || "").replace(/[\u30a1-\u30f6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  function normalize(text) {
    return toHiragana(String(text || "")
      .toLowerCase()
      .normalize("NFKC"))
      .replace(/[^\p{L}\p{N}\s+#._-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function compact(text) {
    return normalize(text).replace(/\s+/g, "");
  }

  function scoreEntry(entry, query) {
    const q = normalize(query);
    const qCompact = compact(query);
    if (!qCompact) return { score: 0, hits: 0 };
    let score = 0;
    let hits = 0;
    const title = normalize(entry.title);
    const titleCompact = compact(entry.title);
    if (titleCompact && (qCompact.includes(titleCompact) || titleCompact.includes(qCompact))) score += 14;

    const seen = new Set();
    (entry.tags || []).forEach((tag) => {
      const t = normalize(tag);
      const tCompact = compact(tag);
      if (!tCompact || seen.has(tCompact)) return;
      seen.add(tCompact);
      let hit = false;
      if (qCompact.includes(tCompact)) {
        // 長いキーワードほど高得点（例: アズカリ / 自動キャンセル）
        score += Math.min(18, 6 + tCompact.length);
        hit = true;
      } else if (tCompact.length >= 4 && tCompact.includes(qCompact) && qCompact.length >= 3) {
        score += 5;
        hit = true;
      }
      // 空白区切りトークン（EN 等）の部分一致
      q.split(" ").forEach((token) => {
        if (token.length < 2) return;
        if (t.includes(token) || token.includes(t)) {
          score += 3;
          hit = true;
        }
      });
      if (hit) hits += 1;
    });

    // 複数キーワード同時ヒットを強く加点（「金銭」+「保証」など）
    if (hits >= 2) score += 12 + (hits - 2) * 4;
    if (hits >= 3) score += 6;

    // タイトル語が質問に含まれる場合の補助
    title.split(" ").forEach((token) => {
      if (token.length >= 2 && qCompact.includes(token.replace(/\s+/g, ""))) score += 1;
    });

    score += Number(entry.priority) || 0;
    return { score, hits };
  }

  function findKnowledge(query, preferredId) {
    const list = KB[lang()] || KB.ja;
    if (preferredId) {
      const hit = list.find((item) => item.id === preferredId);
      if (hit) return hit;
    }
    let best = null;
    let bestScore = 0;
    let bestHits = 0;
    list.forEach((item) => {
      const { score, hits } = scoreEntry(item, query);
      if (score > bestScore || (score === bestScore && hits > bestHits)) {
        best = item;
        bestScore = score;
        bestHits = hits;
      }
    });
    // 1キーワードでも明確ヒットなら返す（複数ヒットはより確実）
    if (bestHits >= 2 && bestScore >= 18) return best;
    if (bestHits >= 1 && bestScore >= 22) return best;
    if (bestScore >= 28) return best;
    return null;
  }

  function detectForceCategory(text) {
    const q = normalize(text);
    if (/(削除依頼|権利者|著作権|肖像権|takedown|copyright|dmca|삭제 요청|저작권|권리자)/i.test(q)) {
      return CATEGORY.TAKEDOWN;
    }
    if (/(バグ|不具合|落ちる|開けない|出品できない|真っ白|フリーズ|bug|crash|freeze|흰화면|오류|안 열려)/i.test(q)) {
      return CATEGORY.CRITICAL_BUG;
    }
    if (/(要望|追加して|機能|feature|request|원해요|기능 추가)/i.test(q)) {
      return CATEGORY.FEATURE;
    }
    return "";
  }

  function classifyTicket(text, subject) {
    const forced = subject === "takedown" ? CATEGORY.TAKEDOWN
      : subject === "bug" ? CATEGORY.CRITICAL_BUG
        : subject === "feature" ? CATEGORY.FEATURE
          : detectForceCategory(text);
    const category = forced || CATEGORY.GENERAL;
    let priority = PRIORITY[category] || "medium";
    const q = normalize(text);
    if (category === CATEGORY.CRITICAL_BUG && /(開けない|出品できない|決済|全ユーザー|全員|cannot open|cannot list|payment|전원|결제)/i.test(q)) {
      priority = "high";
    }
    if (category === CATEGORY.FEATURE) priority = "low";
    return { category, priority };
  }

  function buildAnswer(query, preferredId) {
    const kb = findKnowledge(query, preferredId);
    if (!kb) return { text: tUi("fallback"), kbId: "", categoryHint: detectForceCategory(query) };
    return {
      text: `${kb.title}\n\n${kb.body}`,
      kbId: kb.id,
      categoryHint: kb.id === "takedown" ? CATEGORY.TAKEDOWN : detectForceCategory(query)
    };
  }

  function toast(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[ch]);
  }

  function ensureStyles() {
    if (document.getElementById("ai-support-style")) return;
    const style = document.createElement("style");
    style.id = "ai-support-style";
    style.textContent = `
      #ai-support{position:fixed;inset:0;z-index:12040;display:none;flex-direction:column;background:linear-gradient(180deg,#fff5f8 0%,#ffffff 38%);color:#2a2430}
      #ai-support.is-open{display:flex}
      #ai-support-modal{display:none!important}
      body.ai-support-open{overflow:hidden}
      body.ai-support-open #kpop-bottom-nav,
      body.ai-support-open #sell-fab{display:none!important}
      .ai-support-page-head{position:sticky;top:0;z-index:2;display:grid;grid-template-columns:auto 1fr;align-items:center;gap:10px;padding:calc(10px + var(--app-safe-top, env(safe-area-inset-top, 0px))) 14px 10px;border-bottom:1px solid rgba(252,213,226,.75);background:rgba(255,247,251,.96);backdrop-filter:blur(10px)}
      .ai-support-back{border:1px solid rgba(222,88,124,.2);background:#fff;color:#5c5260;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:900;white-space:nowrap}
      .ai-support-head-copy{min-width:0;text-align:center}
      .ai-support-head-copy h1{margin:0;font-size:14px;font-weight:900;line-height:1.35;color:#2a2430}
      .ai-support-head-copy p{margin:3px 0 0;font-size:11px;font-weight:700;color:#8b7f90}
      .ai-support-chips{display:flex;gap:8px;overflow-x:auto;padding:10px 12px;border-bottom:1px solid rgba(240,215,225,.7);background:#fffafd;-webkit-overflow-scrolling:touch;flex:0 0 auto}
      .ai-support-chip{flex:0 0 auto;border:1px solid rgba(222,88,124,.22);background:#fff;color:#5c5260;border-radius:999px;padding:8px 12px;font-size:11px;font-weight:800;white-space:nowrap}
      .ai-support-chip:active{transform:scale(.98)}
      .ai-support-log{flex:1;min-height:0;overflow-y:auto;padding:14px 12px 18px;display:flex;flex-direction:column;gap:10px;-webkit-overflow-scrolling:touch}
      .ai-bubble{max-width:86%;padding:10px 12px;border-radius:16px;font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
      .ai-bubble.is-bot{align-self:flex-start;background:#fff;border:1px solid rgba(222,88,124,.14);color:#2a2430;border-bottom-left-radius:6px;box-shadow:0 4px 12px rgba(42,36,48,.05)}
      .ai-bubble.is-user{align-self:flex-end;background:linear-gradient(135deg,#de587c,#f0a8bf);color:#fff;border-bottom-right-radius:6px}
      .ai-feedback{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
      .ai-feedback button{border-radius:999px;padding:7px 10px;font-size:11px;font-weight:800;border:1px solid rgba(222,88,124,.25);background:#fff7fb;color:#7a3148}
      .ai-support-compose{position:sticky;bottom:0;z-index:3;display:flex;gap:8px;padding:10px 12px calc(10px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)));border-top:1px solid rgba(240,215,225,.8);background:rgba(255,255,255,.97);backdrop-filter:blur(10px)}
      .ai-support-compose input{flex:1;min-width:0;border:1px solid #f0d7e1;border-radius:999px;padding:11px 14px;font-size:14px;outline:none;background:#fff}
      .ai-support-compose button{border:0;border-radius:999px;padding:0 16px;font-weight:900;font-size:12px;color:#fff;background:linear-gradient(135deg,#de587c,#b8a8e8)}
      .ai-ticket-box{margin-top:8px;padding:10px;border-radius:14px;background:#fff7fb;border:1px solid rgba(222,88,124,.18);box-sizing:border-box;width:100%;max-width:100%}
      .ai-ticket-box label{display:block;margin:6px 0 4px;font-size:11px;font-weight:800;color:#5c5260}
      .ai-ticket-box select,.ai-ticket-box textarea{box-sizing:border-box;width:100%;max-width:100%;border:1px solid #f0d7e1;border-radius:12px;padding:8px 10px;font-size:13px;background:#fff}
      .ai-ticket-actions{display:flex;gap:8px;margin-top:10px}
      .ai-ticket-actions button{flex:1;border-radius:999px;padding:10px;font-size:12px;font-weight:900}
      .ai-ticket-actions .is-primary{border:0;color:#fff;background:linear-gradient(135deg,#de587c,#b8a8e8)}
      .ai-ticket-actions .is-ghost{border:1px solid #f0d7e1;background:#fff;color:#5c5260}
      .support-pri-high{background:#fee2e2;color:#b91c1c}
      .support-pri-medium{background:#fef3c7;color:#b45309}
      .support-pri-low{background:#e5e7eb;color:#374151}
      .support-cat-badge{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:800}
    `;
    document.head.appendChild(style);
  }

  function ensurePage() {
    ensureStyles();
    document.getElementById("ai-support-modal")?.remove();
    let page = document.getElementById("ai-support");
    if (page) return page;
    page = document.createElement("section");
    page.id = "ai-support";
    page.className = "ai-support-page";
    page.setAttribute("role", "region");
    page.setAttribute("aria-label", "MyBias AI Support");
    page.innerHTML = `
      <header class="ai-support-page-head">
        <button type="button" class="ai-support-back" data-ai-support-back></button>
        <div class="ai-support-head-copy">
          <h1 data-ai-support-title></h1>
          <p data-ai-support-subtitle></p>
        </div>
      </header>
      <div class="ai-support-chips" data-ai-support-chips></div>
      <div class="ai-support-log" data-ai-support-log aria-live="polite"></div>
      <form class="ai-support-compose" data-ai-support-form>
        <input type="text" maxlength="500" autocomplete="off" data-ai-support-input>
        <button type="submit" data-ai-support-send></button>
      </form>`;
    page.querySelector("[data-ai-support-back]")?.addEventListener("click", closeAiSupport);
    page.querySelector("[data-ai-support-form]")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = page.querySelector("[data-ai-support-input]");
      const text = String(input?.value || "").trim();
      if (!text) return;
      input.value = "";
      handleUserMessage(text);
    });
    document.body.appendChild(page);
    return page;
  }

  function pageRoot() {
    return document.getElementById("ai-support");
  }

  function renderChips() {
    const host = pageRoot()?.querySelector("[data-ai-support-chips]");
    if (!host) return;
    host.innerHTML = FAQ_CHIPS.map((chip) =>
      `<button type="button" class="ai-support-chip" data-chip-id="${escapeHtml(chip.id)}">${escapeHtml(chipLabel(chip))}</button>`
    ).join("");
    host.querySelectorAll("[data-chip-id]").forEach((button) => {
      button.addEventListener("click", () => {
        const chip = FAQ_CHIPS.find((item) => item.id === button.getAttribute("data-chip-id"));
        if (!chip) return;
        handleUserMessage(chipLabel(chip), chip);
      });
    });
  }

  function renderMessages() {
    const log = pageRoot()?.querySelector("[data-ai-support-log]");
    if (!log) return;
    log.innerHTML = state.messages.map((msg, index) => {
      if (msg.type === "ticket") {
        return `<div class="ai-bubble is-bot" data-msg-index="${index}">${escapeHtml(msg.text)}
          <div class="ai-ticket-box">
            <label>${escapeHtml(tUi("ticketSubject"))}</label>
            <select data-ticket-subject>
              <option value="bug">${escapeHtml(tUi("subjects").bug)}</option>
              <option value="takedown">${escapeHtml(tUi("subjects").takedown)}</option>
              <option value="feature">${escapeHtml(tUi("subjects").feature)}</option>
              <option value="general">${escapeHtml(tUi("subjects").general)}</option>
            </select>
            <label>${escapeHtml(tUi("ticketBody"))}</label>
            <textarea rows="4" maxlength="1200" data-ticket-body value="" placeholder="${escapeHtml(tUi("ticketDetailPlaceholder"))}"></textarea>
            <div class="ai-ticket-actions">
              <button type="button" class="is-ghost" data-ticket-cancel>${escapeHtml(tUi("ticketCancel"))}</button>
              <button type="button" class="is-primary" data-ticket-submit>${escapeHtml(tUi("ticketSubmit"))}</button>
            </div>
          </div>
        </div>`;
      }
      const feedback = msg.showFeedback
        ? `<div class="ai-feedback">
            <button type="button" data-feedback="resolved" data-msg-index="${index}">${escapeHtml(tUi("resolved"))}</button>
            <button type="button" data-feedback="unresolved" data-msg-index="${index}">${escapeHtml(tUi("unresolved"))}</button>
          </div>`
        : "";
      return `<div class="ai-bubble ${msg.role === "user" ? "is-user" : "is-bot"}" data-msg-index="${index}">${escapeHtml(msg.text)}${feedback}</div>`;
    }).join("");

    log.querySelectorAll("[data-feedback]").forEach((button) => {
      button.addEventListener("click", () => {
        const kind = button.getAttribute("data-feedback");
        const idx = Number(button.getAttribute("data-msg-index"));
        const msg = state.messages[idx];
        if (!msg) return;
        msg.showFeedback = false;
        if (kind === "resolved") {
          state.messages.push({ role: "bot", text: tUi("thanksResolved") });
          renderMessages();
          return;
        }
        openTicketForm(msg.categoryHint || "");
      });
    });

    const ticketBubble = log.querySelector("[data-ticket-subject]");
    if (ticketBubble) {
      const wrap = ticketBubble.closest(".ai-bubble");
      const subject = wrap.querySelector("[data-ticket-subject]");
      const body = wrap.querySelector("[data-ticket-body]");
      if (body) {
        body.value = "";
        body.placeholder = tUi("ticketDetailPlaceholder");
      }
      if (state.forceCategory === CATEGORY.TAKEDOWN) subject.value = "takedown";
      else if (state.forceCategory === CATEGORY.CRITICAL_BUG) subject.value = "bug";
      else if (state.forceCategory === CATEGORY.FEATURE) subject.value = "feature";
      wrap.querySelector("[data-ticket-cancel]")?.addEventListener("click", () => {
        state.messages = state.messages.filter((item) => item.type !== "ticket");
        renderMessages();
      });
      wrap.querySelector("[data-ticket-submit]")?.addEventListener("click", async () => {
        await submitSupportTicket(subject.value, String(body?.value || "").trim());
      });
    }

    log.scrollTop = log.scrollHeight;
  }

  function lastUserQuestion() {
    for (let i = state.messages.length - 1; i >= 0; i -= 1) {
      const msg = state.messages[i];
      if (msg && msg.role === "user" && msg.type !== "ticket") {
        return String(msg.text || "").slice(0, 500);
      }
    }
    return "";
  }

  function buildChatContext() {
    return state.messages
      .filter((msg) => msg && msg.type !== "ticket" && msg.text)
      .slice(-12)
      .map((msg) => ({
        role: msg.role === "user" ? "user" : "bot",
        text: String(msg.text || "").slice(0, 800)
      }));
  }

  function openTicketForm(categoryHint, contextHint) {
    const hint = String(contextHint || lastUserQuestion() || "").slice(0, 500);
    state.forceCategory = categoryHint || detectForceCategory(hint) || "";
    state.originalQuestion = hint;
    state.chatContext = buildChatContext();
    state.pendingTicketHint = "";
    state.messages = state.messages.filter((item) => item.type !== "ticket");
    state.messages.push({
      role: "bot",
      type: "ticket",
      text: tUi("ticketIntro")
    });
    renderMessages();
  }

  async function handleUserMessage(text, chip) {
    state.messages.push({ role: "user", text });
    renderMessages();
    if (chip?.forceTicket === "bug") {
      state.messages.push({
        role: "bot",
        text: (KB[lang()] || KB.ja).find((item) => item.id === "listing")?.body || tUi("fallback"),
        showFeedback: false,
        categoryHint: CATEGORY.CRITICAL_BUG
      });
      openTicketForm(CATEGORY.CRITICAL_BUG, text);
      return;
    }
    if (chip?.forceTicket === "takedown") {
      const kb = (KB[lang()] || KB.ja).find((item) => item.id === "takedown");
      state.messages.push({
        role: "bot",
        text: kb ? `${kb.title}\n\n${kb.body}` : tUi("fallback"),
        showFeedback: false,
        categoryHint: CATEGORY.TAKEDOWN
      });
      openTicketForm(CATEGORY.TAKEDOWN, text);
      return;
    }

    const typing = { role: "bot", text: tUi("typing") };
    state.messages.push(typing);
    renderMessages();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const answer = buildAnswer(text, chip?.id || "");
    typing.text = answer.text;
    typing.showFeedback = true;
    typing.categoryHint = answer.categoryHint || "";
    renderMessages();
  }

  async function submitSupportTicket(subject, body) {
    if (!window.currentUser?.uid) {
      toast(tUi("needLogin"), "error");
      return;
    }
    if (!body || body.length < 10) {
      toast(tUi("needDetail"), "info");
      return;
    }
    const classified = classifyTicket(`${state.originalQuestion}\n${body}`, subject);
    const originalQuestion = String(state.originalQuestion || lastUserQuestion() || "").slice(0, 500);
    const chatContext = (Array.isArray(state.chatContext) && state.chatContext.length
      ? state.chatContext
      : buildChatContext()
    ).slice(0, 12);
    const payload = {
      userId: window.currentUser.uid,
      userName: String(window.getMyDisplayName?.() || window.currentUser.displayName || "user").slice(0, 80),
      subject: String(subject || "general").slice(0, 40),
      body: body.slice(0, 1200),
      originalQuestion,
      chatContext,
      category: classified.category,
      priority: classified.priority,
      status: "open",
      source: "ai_support",
      lang: lang(),
      createdAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
      updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
      deviceId: typeof window.getOrCreateDeviceId === "function" ? window.getOrCreateDeviceId() : "",
      examDefer: classified.category === CATEGORY.FEATURE
    };
    try {
      if (!window.addDoc || !window.collection || !window.db) throw new Error("firestore unavailable");
      await window.addDoc(window.collection(window.db, "support_tickets"), payload);
      // Keep legacy inquiries mirror for older admin views
      try {
        await window.addDoc(window.collection(window.db, "inquiries"), {
          userId: payload.userId,
          userName: payload.userName,
          subject: payload.subject,
          body: `[AI Support / ${payload.category} / ${payload.priority}]\n${payload.body}`,
          status: "open",
          replies: [],
          createdAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
          deviceId: payload.deviceId,
          supportTicket: true
        });
      } catch (_) {}
      state.messages = state.messages.filter((item) => item.type !== "ticket");
      state.messages.push({ role: "bot", text: tUi("ticketSent") });
      renderMessages();
      toast(tUi("ticketSent"), "success");
    } catch (error) {
      console.error("support ticket failed:", error);
      toast(window.t?.("toast.failed") || "Failed", "error");
    }
  }

  function localizeShell() {
    const page = ensurePage();
    const back = page.querySelector("[data-ai-support-back]");
    if (back) back.textContent = tUi("back");
    page.querySelector("[data-ai-support-title]").textContent = tUi("title");
    page.querySelector("[data-ai-support-subtitle]").textContent = tUi("subtitle");
    page.querySelector("[data-ai-support-input]").placeholder = tUi("placeholder");
    page.querySelector("[data-ai-support-send]").textContent = tUi("send");
    renderChips();
  }

  function setSupportHash(open) {
    try {
      if (open) {
        if (location.hash !== "#ai-support") {
          history.pushState({ aiSupport: true }, "", "#ai-support");
        }
      } else if (location.hash === "#ai-support") {
        history.replaceState(null, "", location.pathname + location.search);
      }
    } catch (_) {}
  }

  function openAiSupport() {
    ensurePage();
    localizeShell();
    const currentTab = window.currentPageTab || "mypage";
    if (currentTab !== "ai-support") state.returnTab = currentTab;
    state.open = true;
    if (!state.messages.length) {
      state.messages = [{ role: "bot", text: tUi("welcome") }];
    }
    renderMessages();
    const page = pageRoot();
    page?.classList.add("is-open");
    document.body.classList.add("ai-support-open");
    document.getElementById("inquiry-modal")?.classList.add("hidden");
    document.getElementById("ai-support-modal")?.remove();
    setSupportHash(true);
    requestAnimationFrame(() => {
      pageRoot()?.querySelector("[data-ai-support-log]")?.scrollTo(0, 0);
      pageRoot()?.querySelector("[data-ai-support-input]")?.focus({ preventScroll: true });
    });
  }

  function closeAiSupport() {
    if (!state.open && !pageRoot()?.classList.contains("is-open")) return;
    state.open = false;
    pageRoot()?.classList.remove("is-open");
    document.body.classList.remove("ai-support-open");
    document.getElementById("inquiry-modal")?.classList.add("hidden");
    setSupportHash(false);
    // 下のタブ画面はそのまま残しているので、戻る＝専用ページを閉じるだけ
  }

  function categoryLabel(category) {
    const map = {
      critical_bug: "🚨 critical_bug",
      takedown_request: "🗑️ takedown_request",
      feature_request: "💡 feature_request",
      general_inquiry: "💬 general_inquiry"
    };
    return map[category] || category;
  }

  window.renderAdminSupportTickets = async function (el) {
    if (!el) return;
    if (!window.isAdmin?.()) {
      el.innerHTML = `<p class="text-gray-500 text-center py-6 font-medium">Admin only</p>`;
      return;
    }
    try {
      const snap = await window.getDocs(window.query(
        window.collection(window.db, "support_tickets"),
        window.orderBy("createdAt", "desc"),
        window.limit(80)
      ));
      if (snap.empty) {
        el.innerHTML = `<p class="text-gray-500 text-center py-6 font-medium">AIサポートチケットはまだありません。</p>`;
        return;
      }
      const priorityRank = { high: 0, medium: 1, low: 2 };
      const rows = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
        .sort((a, b) => {
          const pa = priorityRank[a.priority] ?? 9;
          const pb = priorityRank[b.priority] ?? 9;
          if (pa !== pb) return pa - pb;
          const ta = a.createdAt?.toMillis?.() || 0;
          const tb = b.createdAt?.toMillis?.() || 0;
          return tb - ta;
        });
      el.innerHTML = rows.map((data) => {
        const st = data.status || "open";
        const stLabel = st === "done" ? "対応済み" : (st === "replied" ? "返信済" : "未対応");
        const stCls = st === "done" ? "bg-green-100 text-green-700" : (st === "replied" ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-700");
        const pri = data.priority || "medium";
        const exam = data.examDefer ? `<span class="support-cat-badge bg-violet-100 text-violet-700">受験後検討</span>` : "";
        const isBinderUnlock = data.type === "binder_unlock_request" || data.subject === "binder_unlock" || data.source === "binder_quota_lock";
        const unlockMeta = isBinderUnlock
          ? `<div class="text-[10px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-2 py-1.5">🔓 バインダー解除申請 · binderId: ${escapeHtml(data.binderId || "—")} · 出品数 ${escapeHtml(String(data.listingsCount ?? "—"))} · ${escapeHtml(data.binderTitle || "")}</div>`
          : "";
        const unlockBtn = isBinderUnlock && st !== "done"
          ? `<button type="button" data-act="approveBinderUnlockRequest" data-a1="${escapeHtml(data.id)}" class="bg-rose-500 hover:bg-rose-600 text-white font-medium px-3 py-1.5 rounded-md text-[10px] shadow-sm">✅ 解除を承認する</button>`
          : "";
        return `<div class="bg-white/80 border border-purple-200 rounded-xl p-3 space-y-1.5 shadow-sm">
          <div class="flex flex-wrap justify-between items-center gap-2 text-[10px] text-gray-500">
            <span class="support-cat-badge bg-purple-50 text-purple-800">${escapeHtml(isBinderUnlock ? "🔓 binder_unlock_request" : categoryLabel(data.category))}</span>
            <span class="support-cat-badge support-pri-${escapeHtml(pri)}">${escapeHtml(pri)}</span>
            ${exam}
            <span class="${stCls} px-2 py-0.5 rounded-full font-bold">${stLabel}</span>
          </div>
          <div class="font-bold text-gray-800 text-xs">${escapeHtml(data.userName || "ユーザー")}</div>
          <div class="text-[10px] text-gray-500">${escapeHtml(data.subject || "")} · ${escapeHtml(data.lang || "")}</div>
          ${unlockMeta}
          <div class="text-gray-700 bg-white p-2 rounded-lg border border-gray-200 whitespace-pre-wrap text-xs leading-relaxed">${escapeHtml(data.body || "")}</div>
          <div class="flex justify-end gap-1.5 pt-1">
            ${unlockBtn}
            <button type="button" data-act="markSupportTicketDone" data-a1="${escapeHtml(data.id)}" class="bg-green-500 hover:bg-green-600 text-white font-medium px-3 py-1.5 rounded-md text-[10px] shadow-sm">対応済み</button>
          </div>
        </div>`;
      }).join("");
    } catch (error) {
      console.error("support tickets admin load failed:", error);
      el.innerHTML = `<p class="text-red-600 text-center py-6 text-xs font-bold">チケット一覧を読み込めませんでした</p>`;
    }
  };

  window.approveBinderUnlockRequest = async function (ticketId) {
    if (!window.isAdmin?.() || !ticketId) return;
    try {
      const ticketRef = window.doc(window.db, "support_tickets", ticketId);
      const snap = await window.getDoc(ticketRef);
      if (!snap.exists()) throw new Error("ticket missing");
      const data = snap.data() || {};
      const userId = String(data.userId || "");
      const binderId = String(data.binderId || "").trim();
      if (!userId) throw new Error("userId missing");
      const unlockId = binderId
        ? `${userId}_${binderId}`.slice(0, 700)
        : `${userId}_wide`;
      const unlockPayload = {
        userId,
        binderId: binderId || "*",
        userWide: !binderId,
        adminUnlocked: true,
        approved: true,
        ticketId: String(ticketId),
        approvedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
        approvedBy: String(window.currentUser?.uid || ""),
        listingsCountAtRequest: Number(data.listingsCount) || 0
      };
      await window.setDoc(window.doc(window.db, "binder_admin_unlocks", unlockId), unlockPayload, { merge: true });
      await window.updateDoc(ticketRef, {
        status: "done",
        unlockApproved: true,
        unlockApprovedAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
        doneAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
        updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date()
      });
      toast("バインダー解除を承認しました", "success");
      if (typeof window.switchAdminTab === "function") window.switchAdminTab("support");
      else if (typeof window.loadAdminData === "function") window.loadAdminData();
    } catch (error) {
      console.error("approve binder unlock failed:", error);
      toast("解除承認に失敗しました", "error");
    }
  };

  window.markSupportTicketDone = async function (id) {
    if (!window.isAdmin?.() || !id) return;
    try {
      await window.updateDoc(window.doc(window.db, "support_tickets", id), {
        status: "done",
        doneAt: window.serverTimestamp ? window.serverTimestamp() : new Date(),
        updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date()
      });
      toast("対応済みにしました", "success");
      if (typeof window.switchAdminTab === "function") window.switchAdminTab("support");
      else if (typeof window.loadAdminData === "function") window.loadAdminData();
    } catch (error) {
      console.error(error);
      toast("更新に失敗しました", "error");
    }
  };

  window.openAiSupport = openAiSupport;
  window.closeAiSupport = closeAiSupport;

  function bindInquiryEntryPoints() {
    window.openInquiry = function () {
      openAiSupport();
    };
    window.closeInquiry = function () {
      closeAiSupport();
      document.getElementById("inquiry-modal")?.classList.add("hidden");
    };
    // 旧モーダルは残存しても開かない
    const oldModal = document.getElementById("inquiry-modal");
    if (oldModal) {
      oldModal.classList.add("hidden");
      oldModal.setAttribute("aria-hidden", "true");
      oldModal.style.display = "none";
    }
  }
  bindInquiryEntryPoints();
  // index.html 内の後勝ち定義があっても AI サポート専用ページへ寄せる
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindInquiryEntryPoints, { once: true });
  }
  setTimeout(bindInquiryEntryPoints, 0);
  setTimeout(bindInquiryEntryPoints, 800);
  setTimeout(bindInquiryEntryPoints, 2500);

  function syncFromHash() {
    if (location.hash === "#ai-support") {
      if (!state.open) openAiSupport();
    } else if (state.open) {
      state.open = false;
      pageRoot()?.classList.remove("is-open");
      document.body.classList.remove("ai-support-open");
    }
  }
  window.addEventListener("hashchange", syncFromHash);
  window.addEventListener("popstate", syncFromHash);
  if (location.hash === "#ai-support") {
    setTimeout(syncFromHash, 0);
  }

  document.addEventListener("i18n-changed", () => {
    if (state.open) {
      localizeShell();
      renderMessages();
    }
  });
})();
