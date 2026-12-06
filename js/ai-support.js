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
        id: "pwa",
        tags: ["ホーム画面", "アプリ追加", "pwa", "インストール", "ホームに追加", "ショートカット"],
        title: "ホーム画面にアプリを追加する方法",
        body: "MyBiasはブラウザからホーム画面に追加できます。\n\n【iPhone / Safari】共有ボタン →「ホーム画面に追加」→「追加」\n【Android / Chrome】メニュー（︙）→「アプリをインストール」または「ホーム画面に追加」\n\n追加すると次回から全画面で開け、プッシュ通知も受け取りやすくなります。"
      },
      {
        id: "binder",
        tags: ["バインダー", "枠", "上限", "デジタルバインダー", "ページ", "増やす"],
        title: "デジタルバインダーの枠を増やすには",
        body: "バインダー作成枠は「成立した出品数 ＋ いま出品中の件数」で決まります。\n\n・〜3件：2冊 / 3ページ\n・4件以上：4冊 / 4ページ\n・10件以上：8冊 / 6ページ\n\n削除済み・下書きはカウントされません。出品して成立させるほど枠が広がります。"
      },
      {
        id: "autogo",
        tags: ["auto-go", "オートゴー", "共同購入", "自動キャンセル", "キャンセル", "枠"],
        title: "共同購入（Auto-GO）の自動キャンセル",
        body: "Auto-GOでは、募集条件や支払い期限を満たさない場合に自動キャンセルされることがあります。\n\nよくある理由：\n・募集人数が集まらなかった\n・支払い期限を過ぎた\n・主催側が募集を締め切った\n\n詳細は各募集の案内と通知をご確認ください。返金ルールは案件ごとに異なります。"
      },
      {
        id: "listing",
        tags: ["出品", "投稿できない", "保存できない", "エラー"],
        title: "出品できないとき",
        body: "出品できない場合は次を確認してください。\n\n1. ログイン済みか\n2. グループとアルバムが選択されているか\n3. 写真サイズが大きすぎないか（再圧縮されることがあります）\n4. 通信状態\n\nそれでもダメな場合は「不具合報告」から端末・再現手順を送ってください。"
      },
      {
        id: "trade",
        tags: ["取引", "メッセージ", "相手", "トラブル", "仲裁"],
        title: "取引トラブルについて",
        body: "ユーザー間の個別トラブルの仲裁・補償は原則行っていません。\n\nまずは取引ルームで事実を整理し、規約に沿って対応してください。悪質行為は通報機能をご利用ください。"
      },
      {
        id: "takedown",
        tags: ["削除依頼", "権利者", "著作権", "肖像権", "著作", "無断転載"],
        title: "画像の削除依頼・権利者窓口",
        body: "権利侵害の可能性がある画像は、削除依頼として受け付けます。\n\n必要事項：\n・対象投稿URLまたは投稿ID\n・権利の内容（著作権・肖像権など）\n・権利者である根拠\n・ご連絡先\n\n下の「解決しない・運営へ報告する」から詳細を送ってください。優先度高で確認します。"
      },
      {
        id: "account",
        tags: ["ログイン", "アカウント", "退会", "パスワード"],
        title: "アカウント関連",
        body: "ログインはマイページから行えます。端末を変えた場合も同じアカウントで入れます。\n退会やデータの扱いについてはプライバシーポリシーをご確認ください。"
      }
    ],
    en: [
      {
        id: "pwa",
        tags: ["home screen", "install", "pwa", "add to home", "app"],
        title: "How to add MyBias to your Home Screen",
        body: "You can install MyBias from the browser.\n\n【iPhone / Safari】Share → Add to Home Screen → Add\n【Android / Chrome】Menu (︙) → Install app / Add to Home screen\n\nThis opens MyBias fullscreen and makes push notifications easier."
      },
      {
        id: "binder",
        tags: ["binder", "limit", "slot", "page", "digital binder"],
        title: "How to unlock more digital binders",
        body: "Binder slots are based on completed listings + currently active listings.\n\n・Up to 3: 2 binders / 3 pages\n・4+: 4 binders / 4 pages\n・10+: 8 binders / 6 pages\n\nDeleted/draft listings do not count."
      },
      {
        id: "autogo",
        tags: ["auto-go", "group order", "auto cancel", "cancel"],
        title: "Auto-GO automatic cancellation",
        body: "Auto-GO may auto-cancel when requirements are not met (quota, payment deadline, host closing the run).\n\nCheck each listing’s rules and your notifications. Refund rules vary by run."
      },
      {
        id: "listing",
        tags: ["listing", "cannot post", "upload", "error", "sell"],
        title: "When listing fails",
        body: "Please check login, group/album selection, image size, and network. If it still fails, report a bug with your device and steps to reproduce."
      },
      {
        id: "trade",
        tags: ["trade", "dispute", "message", "scam"],
        title: "Trade disputes",
        body: "MyBias generally does not mediate or compensate private user disputes. Use the trade room first, and report abusive behavior if needed."
      },
      {
        id: "takedown",
        tags: ["takedown", "copyright", "rights", "remove image", "dmca"],
        title: "Image takedown / rights holder desk",
        body: "Send the post URL/ID, right claimed, proof of ownership, and contact details via “Not resolved / report to staff”. High priority review."
      },
      {
        id: "account",
        tags: ["login", "account", "password", "delete account"],
        title: "Account help",
        body: "Log in from My Page. See the Privacy Policy for account/data handling."
      }
    ],
    ko: [
      {
        id: "pwa",
        tags: ["홈 화면", "설치", "pwa", "앱 추가", "바로가기"],
        title: "홈 화면에 앱 추가하는 방법",
        body: "브라우저에서 MyBias를 홈 화면에 추가할 수 있어요.\n\n【iPhone / Safari】공유 → 홈 화면에 추가 → 추가\n【Android / Chrome】메뉴(︙) → 앱 설치 / 홈 화면에 추가\n\n다음부터 전체 화면으로 열리고 알림도 받기 쉬워집니다."
      },
      {
        id: "binder",
        tags: ["바인더", "한도", "디지털 바인더", "페이지", "늘리기"],
        title: "디지털 바인더 한도 늘리기",
        body: "바인더 한도는 ‘성사된 판매글 + 현재 판매중’ 개수로 정해집니다.\n\n・~3건: 2권 / 3페이지\n・4건+: 4권 / 4페이지\n・10건+: 8권 / 6페이지\n\n삭제·임시저장은 포함되지 않습니다."
      },
      {
        id: "autogo",
        tags: ["auto-go", "공동구매", "자동 취소", "취소"],
        title: "Auto-GO 자동 취소",
        body: "모집 조건·결제 기한을 못 지키면 자동 취소될 수 있어요. 각 모집 안내와 알림을 확인해 주세요. 환불 규칙은 건마다 다릅니다."
      },
      {
        id: "listing",
        tags: ["판매", "업로드", "오류", "등록 안됨"],
        title: "판매글이 안 올라갈 때",
        body: "로그인, 그룹/앨범 선택, 이미지 크기, 네트워크를 확인해 주세요. 계속되면 버그 신고로 기기와 재현 절차를 보내 주세요."
      },
      {
        id: "trade",
        tags: ["거래", "분쟁", "메시지", "사기"],
        title: "거래 분쟁",
        body: "이용자 간 개별 분쟁의 중재·보상은 원칙적으로 하지 않습니다. 거래 룸에서 먼저 정리하고, 악성 행위는 신고해 주세요."
      },
      {
        id: "takedown",
        tags: ["삭제 요청", "저작권", "권리자", "초상권"],
        title: "이미지 삭제 요청 / 권리자 창구",
        body: "게시글 URL/ID, 권리 내용, 권리 근거, 연락처를 ‘해결 안 됨·운영 보고’로 보내 주세요. 높은 우선순위로 확인합니다."
      },
      {
        id: "account",
        tags: ["로그인", "계정", "탈퇴", "비밀번호"],
        title: "계정 관련",
        body: "마이페이지에서 로그인할 수 있어요. 계정/데이터 처리는 개인정보처리방침을 확인해 주세요."
      }
    ]
  };

  const UI = {
    ja: {
      title: "🎀 MyBias AIサポート（24時間自動応答）",
      subtitle: "受験期間・夜間も一次対応",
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
      subtitle: "시험·야간에도 1차 응대",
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

  function normalize(text) {
    return String(text || "")
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}\s+#._-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function scoreEntry(entry, query) {
    const q = normalize(query);
    if (!q) return 0;
    let score = 0;
    const title = normalize(entry.title);
    if (title && q.includes(title)) score += 12;
    (entry.tags || []).forEach((tag) => {
      const t = normalize(tag);
      if (!t) return;
      if (q.includes(t) || t.includes(q)) score += 8;
      q.split(" ").forEach((token) => {
        if (token.length >= 2 && t.includes(token)) score += 2;
      });
    });
    normalize(entry.body).split(" ").slice(0, 40).forEach((token) => {
      if (token.length >= 3 && q.includes(token)) score += 1;
    });
    return score;
  }

  function findKnowledge(query, preferredId) {
    const list = KB[lang()] || KB.ja;
    if (preferredId) {
      const hit = list.find((item) => item.id === preferredId);
      if (hit) return hit;
    }
    let best = null;
    let bestScore = 0;
    list.forEach((item) => {
      const score = scoreEntry(item, query);
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    });
    return bestScore >= 6 ? best : null;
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
      .ai-support-page-head{position:sticky;top:0;z-index:2;display:grid;grid-template-columns:auto 1fr;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top,0px)) 14px 10px;border-bottom:1px solid rgba(252,213,226,.75);background:rgba(255,247,251,.96);backdrop-filter:blur(10px)}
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
      .ai-support-compose{position:sticky;bottom:0;z-index:3;display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px));border-top:1px solid rgba(240,215,225,.8);background:rgba(255,255,255,.97);backdrop-filter:blur(10px)}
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
            <textarea rows="4" maxlength="1200" data-ticket-body placeholder="${escapeHtml(msg.seed || "")}"></textarea>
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
        openTicketForm(msg.categoryHint || "", msg.text || state.pendingTicketHint || "");
      });
    });

    const ticketBubble = log.querySelector("[data-ticket-subject]");
    if (ticketBubble) {
      const wrap = ticketBubble.closest(".ai-bubble");
      const subject = wrap.querySelector("[data-ticket-subject]");
      const body = wrap.querySelector("[data-ticket-body]");
      if (state.forceCategory === CATEGORY.TAKEDOWN) subject.value = "takedown";
      else if (state.forceCategory === CATEGORY.CRITICAL_BUG) subject.value = "bug";
      else if (state.forceCategory === CATEGORY.FEATURE) subject.value = "feature";
      wrap.querySelector("[data-ticket-cancel]")?.addEventListener("click", () => {
        state.messages = state.messages.filter((item) => item.type !== "ticket");
        renderMessages();
      });
      wrap.querySelector("[data-ticket-submit]")?.addEventListener("click", async () => {
        await submitSupportTicket(subject.value, String(body.value || "").trim());
      });
      if (body && !body.value && state.pendingTicketHint) body.value = state.pendingTicketHint.slice(0, 1100);
    }

    log.scrollTop = log.scrollHeight;
  }

  function openTicketForm(categoryHint, seedText) {
    state.forceCategory = categoryHint || detectForceCategory(seedText) || "";
    state.pendingTicketHint = String(seedText || "").slice(0, 1100);
    state.messages = state.messages.filter((item) => item.type !== "ticket");
    state.messages.push({
      role: "bot",
      type: "ticket",
      text: tUi("ticketIntro"),
      seed: state.pendingTicketHint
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
    const classified = classifyTicket(body, subject);
    const payload = {
      userId: window.currentUser.uid,
      userName: String(window.getMyDisplayName?.() || window.currentUser.displayName || "user").slice(0, 80),
      subject: String(subject || "general").slice(0, 40),
      body: body.slice(0, 1200),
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
        return `<div class="bg-white/80 border border-purple-200 rounded-xl p-3 space-y-1.5 shadow-sm">
          <div class="flex flex-wrap justify-between items-center gap-2 text-[10px] text-gray-500">
            <span class="support-cat-badge bg-purple-50 text-purple-800">${escapeHtml(categoryLabel(data.category))}</span>
            <span class="support-cat-badge support-pri-${escapeHtml(pri)}">${escapeHtml(pri)}</span>
            ${exam}
            <span class="${stCls} px-2 py-0.5 rounded-full font-bold">${stLabel}</span>
          </div>
          <div class="font-bold text-gray-800 text-xs">${escapeHtml(data.userName || "ユーザー")}</div>
          <div class="text-[10px] text-gray-500">${escapeHtml(data.subject || "")} · ${escapeHtml(data.lang || "")}</div>
          <div class="text-gray-700 bg-white p-2 rounded-lg border border-gray-200 whitespace-pre-wrap text-xs leading-relaxed">${escapeHtml(data.body || "")}</div>
          <div class="flex justify-end gap-1.5 pt-1">
            <button type="button" data-act="markSupportTicketDone" data-a1="${escapeHtml(data.id)}" class="bg-green-500 hover:bg-green-600 text-white font-medium px-3 py-1.5 rounded-md text-[10px] shadow-sm">対応済み</button>
          </div>
        </div>`;
      }).join("");
    } catch (error) {
      console.error("support tickets admin load failed:", error);
      el.innerHTML = `<p class="text-red-600 text-center py-6 text-xs font-bold">チケット一覧を読み込めませんでした</p>`;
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
