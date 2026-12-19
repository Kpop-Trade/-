(function () {
  "use strict";

  const STORAGE_KEY = "mybias-lang-v1";
  const LANGS = ["ja", "en", "ko"];
  const LABELS = { ja: "JP", en: "EN", ko: "KR" };

  const DICT = {
    "nav.home": { ja: "マーケット", en: "Market", ko: "마켓" },
    "nav.autogo": { ja: "Auto-GO", en: "Auto-GO", ko: "Auto-GO" },
    "nav.post": { ja: "出品", en: "Sell", ko: "판매" },
    "nav.binder": { ja: "バインダー", en: "Binder", ko: "바인더" },
    "nav.mypage": { ja: "マイページ", en: "My Page", ko: "마이페이지" },
    "nav.mainMenu": { ja: "メインメニュー", en: "Main menu", ko: "메인 메뉴" },

    "common.search": { ja: "MyBiasで探す", en: "Search MyBias", ko: "MyBias에서 찾기" },
    "common.notifications": { ja: "通知", en: "Notifications", ko: "알림" },
    "common.back": { ja: "戻る", en: "Back", ko: "뒤로" },
    "common.close": { ja: "閉じる", en: "Close", ko: "닫기" },
    "common.save": { ja: "保存", en: "Save", ko: "저장" },
    "common.cancel": { ja: "キャンセル", en: "Cancel", ko: "취소" },
    "common.delete": { ja: "削除", en: "Delete", ko: "삭제" },
    "common.loading": { ja: "読み込み中...", en: "Loading...", ko: "불러오는 중..." },
    "common.login": { ja: "ログイン", en: "Log in", ko: "로그인" },
    "common.logout": { ja: "ログアウト", en: "Log out", ko: "로그아웃" },
    "common.guest": { ja: "ゲスト", en: "Guest", ko: "게스트" },
    "common.translate": { ja: "🌐 翻訳する", en: "🌐 Translate", ko: "🌐 번역" },
    "common.translateHide": { ja: "翻訳を隠す", en: "Hide translation", ko: "번역 숨기기" },
    "common.translateFail": { ja: "翻訳できませんでした。あとでもう一度お試しください。", en: "Couldn't translate. Please try again later.", ko: "번역할 수 없습니다. 잠시 후 다시 시도해 주세요." },
    "common.language": { ja: "言語", en: "Language", ko: "언어" },

    "auth.guestLead": { ja: "アカウントをお持ちでない方はこちら", en: "Create an account to get started", ko: "계정을 만들고 시작하세요" },
    "auth.registerMember": { ja: "新規会員登録", en: "Create account", ko: "회원가입" },
    "auth.existingAccount": { ja: "アカウントをお持ちの方", en: "Already have an account?", ko: "이미 계정이 있으신가요?" },
    "auth.googleLogin": { ja: "Googleでログイン", en: "Continue with Google", ko: "Google로 로그인" },
    "auth.skip": { ja: "スキップして見る", en: "Continue as guest", ko: "게스트로 둘러보기" },
    "auth.terms": { ja: "利用規約", en: "Terms of Use", ko: "이용약관" },
    "auth.privacy": { ja: "プライバシーポリシー", en: "Privacy Policy", ko: "개인정보처리방침" },
    "auth.browserTitle": { ja: "ブラウザに移動してください", en: "Open this page in your browser", ko: "브라우저에서 이 페이지를 여세요" },
    "auth.xSafariHint": { ja: "Safariで開くとログインが維持されます", en: "Open in Safari to stay signed in", ko: "Safari에서 열면 로그인이 유지됩니다" },
    "auth.browserLead": { ja: "iPhoneはSafari、AndroidはGoogle（Chrome）で開き直してください。", en: "On iPhone, reopen this page in Safari. On Android, use Google Chrome.", ko: "iPhone에서는 Safari로, Android에서는 Google Chrome으로 다시 열어 주세요." },
    "auth.copyUrl": { ja: "URLをコピー", en: "Copy URL", ko: "URL 복사" },
    "auth.emailLoginPrompt": { ja: "このままメールアドレスで登録・ログインする", en: "Continue with email", ko: "이메일로 계속하기" },
    "auth.emailPlaceholder": { ja: "メールアドレス", en: "Email address", ko: "이메일 주소" },
    "auth.passwordPlaceholder": { ja: "パスワード（6文字以上）", en: "Password (at least 6 characters)", ko: "비밀번호 (6자 이상)" },
    "auth.register": { ja: "新規登録", en: "Sign up", ko: "가입하기" },
    "auth.loginDifferentMethodTitle": { ja: "ログイン方法が違います", en: "Use a different sign-in method", ko: "다른 로그인 방법을 사용하세요" },
    "auth.loginDifferentMethodLead": { ja: "このメールアドレスは別の方法ですでに登録されています。以前使った方法で入るか、下のメールアドレスでログインしてください。", en: "This email is already registered with another method. Use the method you used before, or log in with your email below.", ko: "이 이메일은 다른 방법으로 이미 등록되어 있습니다. 이전에 사용한 방법으로 로그인하거나 아래에서 이메일로 로그인하세요." },
    "auth.popupBlockedTitle": { ja: "Googleログインを完了できませんでした", en: "Google sign-in couldn't be completed", ko: "Google 로그인을 완료할 수 없습니다" },
    "auth.popupBlockedLead": { ja: "ポップアップがブロックされたため、Googleの画面を開けませんでした。Safariで開き直すか、下のメールアドレスで登録・ログインしてください。", en: "A pop-up blocker prevented Google sign-in. Reopen this page in Safari, or sign up or log in with email below.", ko: "팝업이 차단되어 Google 화면을 열 수 없습니다. Safari에서 다시 열거나 아래에서 이메일로 가입 또는 로그인하세요." },
    "auth.openGoogleTitle": { ja: "Googleで開いてください", en: "Open this page in Google Chrome", ko: "Google Chrome에서 열어 주세요" },
    "auth.openGoogleLead": { ja: "Xの画面右上の「⋯」から「Chromeで開く」または「ブラウザで開く」を選んで、Google（Chrome）に移動してください。", en: "In X, tap ⋯ in the upper-right corner, choose “Open in Chrome” or “Open in browser,” then continue in Google Chrome.", ko: "X 화면 오른쪽 위의 ⋯를 누르고 'Chrome에서 열기' 또는 '브라우저에서 열기'를 선택해 Google Chrome으로 이동하세요." },
    "auth.openSafariTitle": { ja: "Safariで開いてください", en: "Open this page in Safari", ko: "Safari에서 열어 주세요" },
    "auth.openSafariLead": { ja: "Xの画面右下のコンパスマーク（または「…」メニュー）から「Safariで開く」を選んで、Safariに移動してください。", en: "In X, tap the compass icon at the lower-right (or the … menu), choose “Open in Safari,” then continue in Safari.", ko: "X 화면 오른쪽 아래의 나침반 아이콘(또는 … 메뉴)에서 'Safari에서 열기'를 선택해 Safari로 이동하세요." },
    "auth.googleLoginFailedLead": { ja: "このブラウザではGoogleログインが正常に動作しませんでした。Safariで開き直すか、下のメールアドレスで登録・ログインしてください。", en: "Google sign-in didn't work in this browser. Reopen this page in Safari, or sign up or log in with email below.", ko: "이 브라우저에서 Google 로그인이 작동하지 않았습니다. Safari에서 다시 열거나 아래에서 이메일로 가입 또는 로그인하세요." },
    "auth.urlCopiedSafari": { ja: "コピーしました。Safariのアドレスバーに貼り付けて開いてください", en: "Copied. Paste the URL in Safari's address bar to open it.", ko: "복사했습니다. Safari 주소 표시줄에 붙여넣어 여세요." },
    "auth.urlCopiedChrome": { ja: "コピーしました。Google（Chrome）のアドレスバーに貼り付けて開いてください", en: "Copied. Paste the URL in Google Chrome's address bar to open it.", ko: "복사했습니다. Google Chrome 주소 표시줄에 붙여넣어 여세요." },
    "auth.urlCopyFailed": { ja: "コピーできませんでした。アドレスバーのURLを長押ししてコピーしてください。", en: "Couldn't copy. Press and hold the URL in the address bar to copy it.", ko: "복사할 수 없습니다. 주소 표시줄의 URL을 길게 눌러 복사하세요." },
    "auth.emailAlreadyInUse": { ja: "このメールアドレスは登録済みです。下の「ログイン」を押してください。", en: "This email is already registered. Tap “Log in” below.", ko: "이 이메일은 이미 등록되어 있습니다. 아래의 '로그인'을 누르세요." },
    "auth.invalidEmail": { ja: "メールアドレスの形式を確認してください。", en: "Check the email address format.", ko: "이메일 주소 형식을 확인하세요." },
    "auth.weakPassword": { ja: "パスワードは6文字以上にしてください。", en: "Use a password with at least 6 characters.", ko: "비밀번호는 6자 이상이어야 합니다." },
    "auth.userNotFound": { ja: "このメールアドレスは未登録です。上の「新規登録」を押してください。", en: "This email isn't registered. Tap “Sign up” above.", ko: "이 이메일은 등록되어 있지 않습니다. 위의 '가입하기'를 누르세요." },
    "auth.wrongCredentials": { ja: "メールアドレスかパスワードが違います。", en: "The email address or password is incorrect.", ko: "이메일 주소 또는 비밀번호가 올바르지 않습니다." },
    "auth.tooManyRequests": { ja: "試行が多すぎます。しばらくしてからお試しください。", en: "Too many attempts. Please try again later.", ko: "시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요." },
    "auth.emailAuthUnavailable": { ja: "メールでの登録は現在使えません。SafariからGoogleログインをお試しください。", en: "Email sign-up is unavailable right now. Try signing in with Google from Safari.", ko: "현재 이메일 가입을 사용할 수 없습니다. Safari에서 Google 로그인을 시도하세요." },
    "auth.networkError": { ja: "通信できませんでした。電波のよい場所でもう一度お試しください。", en: "Couldn't connect. Please try again with a better connection.", ko: "연결할 수 없습니다. 네트워크 상태가 좋은 곳에서 다시 시도하세요." },
    "auth.genericError": { ja: "登録・ログインできませんでした。入力内容を確認してもう一度お試しください。", en: "Couldn't sign up or log in. Check your details and try again.", ko: "가입 또는 로그인할 수 없습니다. 입력 내용을 확인하고 다시 시도하세요." },
    "auth.emailRequired": { ja: "メールアドレスを入力してください。", en: "Enter your email address.", ko: "이메일 주소를 입력하세요." },

    "term.photocardTrade": { ja: "トレカ交換", en: "Photocard Trade", ko: "포카 교환" },
    "term.wtsWtb": { ja: "譲渡・買取", en: "WTS / WTB", ko: "양도·구매" },
    "term.groupOrder": { ja: "共同購入 (Auto-GO)", en: "Group Order (Auto-GO)", ko: "공동구매 (Auto-GO)" },
    "term.digitalBinder": { ja: "デジタルバインダー", en: "Digital Binder", ko: "디지털 바인더" },
    "term.catalog": { ja: "Myトレカ図鑑", en: "Photocard Catalog", ko: "포카 도감" },
    "term.wish": { ja: "求 (WISH)", en: "WL (Wishlist)", ko: "구함" },
    "term.have": { ja: "譲 (HAVE)", en: "UFT", ko: "양도" },
    "term.installApp": { ja: "アプリ登録", en: "Install App", ko: "앱 설치" },
    "term.owned": { ja: "所持", en: "Owned", ko: "보유" },
    "term.want": { ja: "欲しい", en: "Want", ko: "구함" },
    "term.trade": { ja: "譲", en: "UFT", ko: "양도" },
    "term.missing": { ja: "未所持", en: "Missing", ko: "미보유" },

    "home.recommended": { ja: "おすすめ", en: "For You", ko: "추천" },
    "home.likes": { ja: "いいね！", en: "Likes", ko: "좋아요" },
    "home.saved": { ja: "保存検索", en: "Saved", ko: "저장 검색" },
    "home.following": { ja: "フォロー中", en: "Following", ko: "팔로잉" },
    "home.feedTabs": { ja: "ホームの投稿カテゴリ", en: "Home feed categories", ko: "홈 게시물 카테고리" },
    "home.shortcuts": { ja: "ホームのショートカット", en: "Home shortcuts", ko: "홈 바로가기" },
    "home.autogo": { ja: "Auto-GO", en: "Auto-GO", ko: "Auto-GO" },
    "home.searchPc": { ja: "トレカ検索", en: "PC Search", ko: "포카 검색" },
    "home.exchange": { ja: "交換募集", en: "Trade Post", ko: "교환 모집" },
    "home.loginBonus": { ja: "ログイン特典", en: "Check-in", ko: "출석 보너스" },
    "onboarding.title": { ja: "🎀 初回プロフィール設定", en: "🎀 Set up your profile", ko: "🎀 첫 프로필 설정" },
    "onboarding.lead": { ja: "はじめる前に、アイコンとユーザーネームを設定しましょう", en: "Set your icon and username before you start", ko: "시작하기 전에 아이콘과 사용자 이름을 설정하세요" },
    "onboarding.photoHint": { ja: "写真は任意です（あとから変更できます）", en: "Photo is optional (you can change it later)", ko: "사진은 선택입니다 (나중에 변경할 수 있어요)" },
    "onboarding.usernameLabel": { ja: "ユーザーネーム（必須）", en: "Username (required)", ko: "사용자 이름 (필수)" },
    "onboarding.inviteLabel": { ja: "招待コードをお持ちの方（任意）", en: "Invite code (optional)", ko: "초대 코드가 있다면 (선택)" },
    "onboarding.submit": { ja: "✨ MyBias をはじめる", en: "✨ Start MyBias", ko: "✨ MyBias 시작하기" },
    "home.albumFilter": { ja: "アルバムで絞り込み", en: "Filter by album", ko: "앨범으로 필터" },
    "home.activeOnly": { ja: "販売中のみ", en: "Active only", ko: "판매중만" },
    "home.announcement": { ja: "お知らせ", en: "Announcement", ko: "공지" },
    "posts.groupEmptyMessage": {
      ja: "まだこの {groupName} の出品がありません。最初の出品者になり、{groupName} を盛り上げましょう！",
      en: "There are no listings for {groupName} yet. Become the first to post and hype up {groupName}!",
      ko: "아직 이 {groupName}의 등록된 글이 없어요. 첫 번째 등록자가 되어 {groupName}을(를) 함께 응원해요!"
    },
    "posts.groupEmptyCta": {
      ja: "✨ {groupName} の最初の出品をする",
      en: "✨ Be the first to post for {groupName}",
      ko: "✨ {groupName} 첫 게시글 등록하기"
    },

    "binder.hubTitle": { ja: "バインダー", en: "Binder", ko: "바인더" },
    "binder.tabCards": { ja: "トレカ一覧", en: "PC List", ko: "포카 목록" },
    "binder.tabBinder": { ja: "バインダー", en: "Binder", ko: "바인더" },
    "binder.cardsHeading": { ja: "トレカ一覧", en: "Photocards", ko: "포카 목록" },
    "binder.shareImage": { ja: "譲・求画像", en: "UFT/WL Image", ko: "양도·구함 이미지" },
    "binder.owned": { ja: "所持", en: "Owned", ko: "보유" },
    "binder.share": { ja: "共有", en: "Share", ko: "공유" },
    "binder.findByImage": { ja: "画像で探す", en: "Search by photo", ko: "사진으로 찾기" },
    "binder.guideCam": { ja: "ガイド枠", en: "Guide cam", ko: "가이드 촬영" },
    "binder.scanCard": { ja: "トレカをスキャン", en: "Scan photocard", ko: "포카 스캔" },
    "binder.scanGuide": { ja: "ガイド枠で撮影", en: "Shoot with guide frame", ko: "가이드 프레임으로 촬영" },
    "binder.scanAlbum": { ja: "アルバムから選ぶ", en: "Choose from album", ko: "앨범에서 선택" },
    "binder.rankingShort": { ja: "ランキング", en: "Ranking", ko: "랭킹" },
    "binder.group": { ja: "グループ", en: "Group", ko: "그룹" },
    "binder.albumJackets": { ja: "アルバムジャケット", en: "Album jackets", ko: "앨범 재킷" },
    "binder.members": { ja: "メンバー", en: "Members", ko: "멤버" },
    "binder.missingOnly": { ja: "未所持のみ", en: "Missing only", ko: "미보유만" },
    "binder.listingOnly": { ja: "出品ありのみ", en: "Listed only", ko: "판매글만" },
    "binder.addCard": { ja: "＋ トレカを追加", en: "+ Add photocard", ko: "+ 포카 추가" },
    "binder.registerOwn": { ja: "自分のトレカを登録", en: "Register your card", ko: "내 포카 등록" },
    "binder.ranking": { ja: "所持トレカ数ランキング", en: "Owned PC ranking", ko: "보유 포카 수 랭킹" },
    "binder.refresh": { ja: "更新", en: "Refresh", ko: "새로고침" },
    "binder.publicCollection": { ja: "コレクションを他のユーザーに公開する", en: "Make my catalog public", ko: "도감을 다른 유저에게 공개" },
    "binder.publicHint": { ja: "初期設定は公開です。オフにするとプロフィールから所持状況が見られなくなります。", en: "Public by default. Turn off to hide your owned list from your profile.", ko: "기본은 공개입니다. 끄면 프로필에서 보유 현황이 보이지 않습니다." },
    "binder.shareX": { ja: "𝕏 で所持状況をシェア", en: "Share owned list on 𝕏", ko: "𝕏로 보유 현황 공유" },
    "binder.copyLink": { ja: "共有リンクをコピー", en: "Copy share link", ko: "공유 링크 복사" },

    "collector.uploadIncentive": {
      ja: "✨ 写真付き登録で +10pt ＆ 限定バッジ獲得！",
      en: "✨ Upload a photocard to earn +10 pts & Collector Badges!",
      ko: "✨ 포토카드 사진 등록하고 +10포인트와 한정 배지를 받으세요!"
    },
    "collector.uploadIncentiveLoading": {
      ja: "✨ 先着300名限定バッジの残り枠を確認中…",
      en: "✨ Checking remaining spots for the first-300 badge…",
      ko: "✨ 선착순 300명 한정 배지 잔여 수를 확인 중…"
    },
    "collector.uploadIncentiveRemaining": {
      ja: "✨ 写真付き登録で +10pt ＆ 先着300名限定バッジ（残り{count}枠）！",
      en: "✨ Upload a photocard for +10 pts & an Early Uploader badge ({count} spots left)!",
      ko: "✨ 사진 등록하고 +10포인트와 선착순 300명 한정 배지를 받으세요 (잔여 {count}자리)!"
    },
    "collector.uploadIncentiveFull": {
      ja: "✨ 写真付き登録で +10pt！",
      en: "✨ Upload a photocard to earn +10 pts!",
      ko: "✨ 사진을 등록하고 +10포인트를 받으세요!"
    },
    "collector.uploadIncentiveUnavailable": {
      ja: "✨ 写真付き登録で +10pt！（限定バッジ残り枠は現在確認できません）",
      en: "✨ Upload a photocard to earn +10 pts! (Badge availability is temporarily unavailable.)",
      ko: "✨ 사진을 등록하고 +10포인트를 받으세요! (한정 배지 잔여 수를 확인할 수 없습니다.)"
    },
    "collector.showBadgeToggle": {
      ja: "獲得したコレクターバッジをプロフィールに表示する",
      en: "Show earned collector badges on my profile",
      ko: "획득한 컬렉터 배지를 프로필에 표시"
    },
    "collector.showBadgeHint": {
      ja: "X認証バッジには影響しません。",
      en: "This does not affect your X verification badge.",
      ko: "X 인증 배지에는 영향을 주지 않습니다."
    },
    "collector.uploadReward": {
      ja: "📸 トレカ登録ボーナス +10pt 獲得！",
      en: "📸 +10 pts for uploading a photocard!",
      ko: "📸 포토카드 등록 보너스 +10포인트 획득!"
    },
    "collector.uploadDailyCap": {
      ja: "本日の写真付きトレカ登録ボーナス上限（10枚）に達しました",
      en: "You've reached today's 10-photocard reward limit.",
      ko: "오늘의 포토카드 등록 보너스 한도(10장)에 도달했습니다."
    },
    "collector.uploadRewardFailed": {
      ja: "トレカは登録しましたが、ボーナスを付与できませんでした。時間をおいてご確認ください。",
      en: "Your photocard was saved, but the bonus couldn't be added. Please check again later.",
      ko: "포토카드는 저장됐지만 보너스를 지급하지 못했습니다. 잠시 후 다시 확인해 주세요."
    },
    "collector.badge.early": { ja: "写真付きトレカを登録した先着300人に付与", en: "Awarded to the first 300 users to upload a photocard", ko: "사진이 포함된 포토카드를 등록한 선착순 300명에게 지급" },
    "collector.badge.archivist": { ja: "写真付きトレカを10枚以上登録", en: "Upload at least 10 photocards", ko: "포토카드 10장 이상 등록" },
    "collector.badge.master": { ja: "写真付きトレカを30枚以上登録", en: "Upload at least 30 photocards", ko: "포토카드 30장 이상 등록" },
    "collector.badge.tooltip": {
      ja: "登録枚数: {count}枚 / 獲得条件: {condition}",
      en: "Uploaded: {count} cards / Requirement: {condition}",
      ko: "등록 수: {count}장 / 획득 조건: {condition}"
    },

    "mypage.title": { ja: "マイページ", en: "My Page", ko: "마이페이지" },
    "mypage.googleLogin": { ja: "Googleログイン", en: "Google Log in", ko: "Google 로그인" },
    "mypage.publicProfileHint": { ja: "写真をタップすると公開プロフィール", en: "Tap photo for public profile", ko: "사진을 탭하면 공개 프로필" },
    "mypage.guestTitle": { ja: "ゲストさん（未ログイン）", en: "Guest (not logged in)", ko: "게스트 (미로그인)" },
    "mypage.guestHint": { ja: "ログインすると取引・出品・手渡しQRが利用できます", en: "Log in to trade, list, and use meetup QR", ko: "로그인하면 거래·판매·직거래 QR을 쓸 수 있어요" },
    "mypage.guestHeading": { ja: "現在ログインしていません", en: "You're not signed in", ko: "로그인되어 있지 않습니다" },
    "mypage.guestDesc": {
      ja: "ログインすると、取引・出品・手渡しQR・コレクション保存が利用できます。",
      en: "Sign in to trade, list items, use meetup QR, and save your collection.",
      ko: "로그인하면 거래·판매·직거래 QR·컬렉션 저장을 이용할 수 있어요."
    },
    "mypage.loginRegister": { ja: "ログイン / 新規登録", en: "Log in / Sign up", ko: "로그인 / 신규 가입" },
    "mypage.points": { ja: "ポイント", en: "Points", ko: "포인트" },
    "mypage.account": { ja: "アカウント設定", en: "Account settings", ko: "계정 설정" },
    "mypage.install": { ja: "アプリ登録（ホーム画面追加）", en: "Install App (Add to Home)", ko: "앱 설치 (홈 화면 추가)" },
    "mypage.azukari": { ja: "アズカリ決済ガイド", en: "Escrow payment guide", ko: "에스크로 결제 가이드" },
    "mypage.block": { ja: "ブロック管理", en: "Blocked users", ko: "차단 관리" },
    "mypage.wallet": { ja: "おさいふ・売上管理", en: "Wallet & sales", ko: "지갑·매출 관리" },
    "mypage.faq": { ja: "FAQ", en: "FAQ", ko: "FAQ" },
    "mypage.inquiry": { ja: "お問い合わせ・サポート", en: "Contact & Support", ko: "문의·지원" },
    "mypage.terms": { ja: "利用規約", en: "Terms of Use", ko: "이용약관" },
    "mypage.privacy": { ja: "プライバシーポリシー", en: "Privacy Policy", ko: "개인정보처리방침" },

    "post.menuListed": { ja: "出品中", en: "Listed", ko: "판매중" },
    "post.menuDrafts": { ja: "下書き", en: "Drafts", ko: "임시저장" },
    "post.menuTrading": { ja: "取引中", en: "In trade", ko: "거래중" },
    "post.settings": { ja: "出品に関わる設定", en: "Listing settings", ko: "판매 관련 설정" },
    "post.address": { ja: "住所・配送先", en: "Address / shipping", ko: "주소·배송지" },
    "post.push": { ja: "プッシュ通知設定", en: "Push notifications", ko: "푸시 알림 설정" },
    "post.kpopGroup": { ja: "K-POPグループ", en: "K-POP group", ko: "K-POP 그룹" },
    "post.officialJacket": { ja: "公式アルバムジャケット", en: "Official album jackets", ko: "공식 앨범 재킷" },
    "post.jacketHint": { ja: "1タップでアルバム名を【譲】欄へ自動入力できます", en: "One tap fills the album name into Have (UFT)", ko: "한 번 탭하면 앨범명이 양도란에 자동 입력돼요" },
    "post.member": { ja: "対象メンバー", en: "Member", ko: "멤버" },
    "post.give": { ja: "【譲】（出すもの）", en: "[UFT] What you offer", ko: "[양도] 내놓는 것" },
    "post.want": { ja: "【求】（希望するもの）", en: "[WL] What you want", ko: "[구함] 원하는 것" },

    "autogo.title": { ja: "⚡ Auto-GO", en: "⚡ Auto-GO", ko: "⚡ Auto-GO" },
    "autogo.subtitle": { ja: "アルバム・MD・グッズを定価で共同購入 · 希望枠を選んで参加", en: "Group Order albums/MD/merch at retail · pick your slots", ko: "앨범·MD·굿즈 정가 공동구매 · 희망 슬롯 선택" },
    "autogo.open": { ja: "開く ›", en: "Open ›", ko: "열기 ›" },

    "footer.terms": { ja: "利用規約", en: "Terms", ko: "이용약관" },
    "footer.privacy": { ja: "プライバシー", en: "Privacy", ko: "개인정보" },
    "footer.faq": { ja: "FAQ", en: "FAQ", ko: "FAQ" },

    "pwa.addTitle": { ja: "ホーム画面にアプリを追加", en: "Add MyBias to Home Screen", ko: "홈 화면에 앱 추가" },
    "pwa.addBody": { ja: "ホーム画面に追加すると、次回からアプリとして全画面で開けます。取引やAuto-GOのプッシュ通知も届くようになります！", en: "Add to Home Screen for full-screen app mode, trades, and Auto-GO push alerts.", ko: "홈 화면에 추가하면 다음부터 앱처럼 전체 화면으로 열리고, 거래·Auto-GO 푸시도 받을 수 있어요!" },

    "toast.loginRequired": { ja: "ログインしてください", en: "Please log in", ko: "로그인해 주세요" },
    "toast.saved": { ja: "保存しました", en: "Saved", ko: "저장했어요" },
    "toast.failed": { ja: "失敗しました", en: "Something went wrong", ko: "실패했어요" },
    "toast.copied": { ja: "コピーしました", en: "Copied", ko: "복사했어요" },
    "toast.langChanged": { ja: "表示言語を切り替えました", en: "Language updated", ko: "표시 언어를 바꿨어요" },

    "filter.all": { ja: "すべて", en: "All", ko: "전체" },
    "filter.exchange": { ja: "交換", en: "Trade", ko: "교환" },
    "filter.sell": { ja: "譲渡", en: "WTS", ko: "양도" },
    "filter.buy": { ja: "買取", en: "WTB", ko: "구매" },
    "filter.group": { ja: "共同購入", en: "Group Order", ko: "공동구매" },
    "filter.trading": { ja: "取引中", en: "In trade", ko: "거래중" },
    "filter.done": { ja: "完了", en: "Done", ko: "완료" },
    "filter.favorites": { ja: "お気に入り", en: "Favorites", ko: "즐겨찾기" },
    "filter.newest": { ja: "新着順", en: "Newest", ko: "최신순" },
    "filter.popular": { ja: "人気順", en: "Popular", ko: "인기순" },
    "filter.random": { ja: "ランダム順", en: "Random", ko: "랜덤순" },
    "filter.recommended": { ja: "おすすめ順", en: "Recommended", ko: "추천순" },
    "status.open": { ja: "募集中", en: "Open", ko: "모집중" },
    "status.inProgress": { ja: "取引進行中", en: "In progress", ko: "거래 진행중" },
    "status.awaitShip": { ja: "発送待ち", en: "Awaiting shipment", ko: "발송 대기" },
    "status.awaitReceipt": { ja: "受取評価待ち", en: "Awaiting receipt review", ko: "수령 평가 대기" },
    "status.complete": { ja: "取引完了", en: "Trade complete", ko: "거래 완료" },
    "status.cancelled": { ja: "キャンセル", en: "Cancelled", ko: "취소" },
    "cat.enclosed": { ja: "封入", en: "Album inclusion", ko: "봉입" },
    "cat.store": { ja: "店舗特典", en: "Store benefit", ko: "매장 특전" },
    "cat.lucky_draw": { ja: "ラキドロ", en: "Lucky draw", ko: "럭키드로우" },
    "cat.pob": { ja: "POB", en: "POB", ko: "POB" },
    "cat.event": { ja: "イベント・ライブ", en: "Event / live", ko: "이벤트·라이브" },
    "cat.venue": { ja: "会場限定", en: "Venue exclusive", ko: "현장 한정" },
    "cat.other": { ja: "その他", en: "Other", ko: "기타" },
    "empty.noPosts": { ja: "まだ投稿がありません", en: "No posts yet", ko: "아직 게시물이 없어요" },
    "empty.noLikes": { ja: "いいねした募集はありません。", en: "No liked listings yet.", ko: "좋아요한 모집글이 없어요." },
    "ph.title": { ja: "タイトルを入力", en: "Enter a title", ko: "제목을 입력" },
    "ph.search": { ja: "検索...", en: "Search...", ko: "검색..." }
  };

  const PHRASES = window.__I18N_PHRASES || {};
  const PHRASE_BY_ANY = new Map();
  // en/ko → ja に戻す置換用（長い語句から優先。同じ訳語の衝突はより長い日本語を採用）
  const demoteBest = new Map();
  Object.keys(PHRASES).forEach((ja) => {
    const entry = PHRASES[ja];
    if (!entry || entry.ja == null) return;
    const jaText = String(entry.ja);
    ["ja", "en", "ko"].forEach((lang) => {
      const val = String(entry[lang] || "").trim();
      if (!val) return;
      const prev = PHRASE_BY_ANY.get(val);
      if (!prev || val === jaText || String(prev.ja || "").length < jaText.length) {
        PHRASE_BY_ANY.set(val, entry);
      }
    });
    ["en", "ko"].forEach((lang) => {
      const val = String(entry[lang] || "");
      if (!val || val === jaText) return;
      const prev = demoteBest.get(val);
      if (!prev || prev.length < jaText.length) demoteBest.set(val, jaText);
    });
  });
  const DEMOTE_PAIRS = Array.from(demoteBest.entries())
    .map(([from, to]) => ({ from, to }))
    .sort((a, b) => b.from.length - a.from.length || b.to.length - a.to.length);

  let currentLang = "ja";
  let phraseKeysSorted = Object.keys(PHRASES).sort((a, b) => b.length - a.length);
  // テキストノードの原文（日本語）を保持し、切替のたびに混ざらないようにする
  const TEXT_SOURCE = new WeakMap();
  const ATTR_SOURCE = new WeakMap();

  function normalizeLang(raw) {
    const value = String(raw || "").trim().toLowerCase();
    if (!value) return "";
    if (value === "jp" || value.startsWith("ja")) return "ja";
    if (value === "kr" || value.startsWith("ko")) return "ko";
    if (value === "en" || value.startsWith("en")) return "en";
    return "";
  }

  function detectLang() {
    try {
      const saved = normalizeLang(localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch (_) {}
    const nav = normalizeLang(navigator.language || (navigator.languages && navigator.languages[0]) || "");
    if (nav === "ja" || nav === "ko") return nav;
    return "en";
  }

  function interpolate(text, vars) {
    let out = String(text);
    if (vars && typeof vars === "object") {
      Object.keys(vars).forEach((name) => {
        out = out.replace(new RegExp("\\{" + name + "\\}", "g"), String(vars[name]));
      });
    }
    return out;
  }

  function hasFullDictParity() {
    return Object.keys(DICT).filter((key) => {
      const e = DICT[key];
      return !e || e.ja == null || e.en == null || e.ko == null;
    });
  }

  function hasFullPhraseParity() {
    return Object.keys(PHRASES).filter((key) => {
      const e = PHRASES[key];
      return !e || e.ja == null || e.en == null || e.ko == null;
    });
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  const ILLIT_MEMBER_ENGLISH = {
    "ウォニ": "Wonhee",
    "ミンジュ": "Minju",
    "イロハ": "Iroha",
    "モカ": "Moka",
    "ユナ": "Yuna"
  };

  function canonicalMemberLabel(text) {
    const raw = String(text || "");
    const trimmed = raw.trim();
    for (const [base, english] of Object.entries(ILLIT_MEMBER_ENGLISH)) {
      if (!trimmed.startsWith(base)) continue;
      const suffix = trimmed.slice(base.length).trim();
      if (!suffix.startsWith("(") && !suffix.startsWith("（")) continue;
      let depth = 0;
      let closesAt = -1;
      for (let i = 0; i < suffix.length; i++) {
        const char = suffix[i];
        if (char === "(" || char === "（") depth++;
        else if (char === ")" || char === "）") {
          depth--;
          if (depth < 0) break;
          if (depth === 0) {
            closesAt = i;
            break;
          }
        }
      }
      if (closesAt < 0 || suffix.slice(closesAt + 1).trim()) continue;
      const lead = raw.slice(0, raw.indexOf(trimmed));
      const trail = raw.slice(raw.indexOf(trimmed) + trimmed.length);
      return `${lead}${base} (${english})${trail}`;
    }
    return null;
  }

  // ラテン語トークンは単語境界のみ置換（isSell の Sell 部分などを壊さない）
  function replacePhrase(out, from, to) {
    if (!from || from.length < 2 || out.indexOf(from) === -1) return out;
    const memberEnglish = ILLIT_MEMBER_ENGLISH[from];
    if (memberEnglish) {
      return out.replace(new RegExp(
        `${escapeRegExp(from)}(?!\\s*[（(]\\s*${escapeRegExp(memberEnglish)}\\s*[）)])`,
        "g"
      ), to);
    }
    if (/^[A-Za-z][A-Za-z0-9']*$/.test(from)) {
      return out.replace(new RegExp(`\\b${escapeRegExp(from)}\\b`, "g"), to);
    }
    return out.split(from).join(to);
  }

  function demoteToJapanese(text) {
    const memberLabel = canonicalMemberLabel(text);
    if (memberLabel) return memberLabel;
    let out = String(text || "");
    if (!out || currentLang === "ja") return out;
    for (let i = 0; i < DEMOTE_PAIRS.length; i++) {
      const pair = DEMOTE_PAIRS[i];
      if (pair.from === "Back" && !/^(←\s*)?Back$/.test(out.trim())) continue;
      out = replacePhrase(out, pair.from, pair.to);
    }
    return out;
  }

  function promoteFromJapanese(jaText) {
    let out = String(jaText || "");
    if (!out || currentLang === "ja") return out;
    for (let i = 0; i < phraseKeysSorted.length; i++) {
      const ja = phraseKeysSorted[i];
      if (ja.length < 2 || out.indexOf(ja) === -1) continue;
      const entry = PHRASES[ja];
      const rep = entry && entry[currentLang];
      if (rep == null) continue;
      out = replacePhrase(out, ja, rep);
    }
    return out;
  }

  function tr(text) {
    if (text == null) return text;
    const raw = String(text);
    if (!raw) return raw;
    const memberLabel = canonicalMemberLabel(raw);
    if (memberLabel) return memberLabel;
    if (DICT[raw] && DICT[raw][currentLang] != null) return DICT[raw][currentLang];
    const trimmed = raw.trim();
    if (currentLang === "ja") {
      const backLabel = trimmed.match(/^(←\s*)?Back$/);
      if (backLabel) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        return lead + (backLabel[1] || "") + DICT["common.back"].ja + trail;
      }
    }
    const entry = PHRASES[trimmed] || PHRASE_BY_ANY.get(trimmed) || PHRASE_BY_ANY.get(raw);
    if (entry && entry[currentLang] != null) {
      if (raw !== trimmed) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        return lead + entry[currentLang] + trail;
      }
      return entry[currentLang];
    }
    if (raw.includes("\n")) return raw.split("\n").map(tr).join("\n");
    // いったん日本語原文に戻してから目標言語へ（EN↔KO↔JA を繰り返しても混ざらない）
    const source = demoteToJapanese(raw);
    if (currentLang === "ja") return source;
    return promoteFromJapanese(source);
  }

  function t(key, vars) {
    const entry = DICT[key];
    if (entry) {
      const text = entry[currentLang] != null ? entry[currentLang] : (entry.en != null ? entry.en : entry.ja);
      return interpolate(text, vars);
    }
    return interpolate(tr(key), vars);
  }

  function applyNode(node) {
    if (!node || node.nodeType !== 1) return;
    const key = node.getAttribute("data-i18n");
    if (key) {
      const translated = t(key);
      const missing = !DICT[key] && translated === key;
      const attr = node.getAttribute("data-i18n-attr");
      if (attr) {
        if (!missing) node.setAttribute(attr, translated);
      } else if (!missing) {
        node.textContent = translated;
      }
    }
    const ph = node.getAttribute("data-i18n-placeholder");
    if (ph) node.setAttribute("placeholder", t(ph));
    const aria = node.getAttribute("data-i18n-aria");
    if (aria) node.setAttribute("aria-label", t(aria));
    const title = node.getAttribute("data-i18n-title");
    if (title) node.setAttribute("title", t(title));
  }

  function getAttrSource(el, attr, current) {
    let map = ATTR_SOURCE.get(el);
    if (!map) {
      map = Object.create(null);
      ATTR_SOURCE.set(el, map);
    }
    if (map[attr] == null) {
      // 現在値が既に翻訳済みでも、辞書から日本語原文へ戻して保持する
      map[attr] = demoteToJapanese(current);
    }
    return map[attr];
  }

  const NON_UI_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE", "TEMPLATE", "SVG", "MATH"]);

  function isNonUiElement(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName;
    if (NON_UI_TAGS.has(tag)) return true;
    // インライン JS/CSS を翻訳すると識別子まで置換され SyntaxError になる
    if (el.closest && el.closest("script, style, noscript, textarea, code, pre, template")) return true;
    return false;
  }

  function localizeAttributes(el) {
    if (!el || el.nodeType !== 1 || isNonUiElement(el)) return;
    ["placeholder", "aria-label", "title"].forEach((attr) => {
      if (!el.hasAttribute(attr)) return;
      const cur = el.getAttribute(attr);
      if (!cur) return;
      const source = getAttrSource(el, attr, cur);
      const next = tr(source);
      if (next !== cur) el.setAttribute(attr, next);
    });
    if (el.childNodes.length === 1 && el.childNodes[0].nodeType === 3) {
      localizeTextNode(el.childNodes[0]);
    }
  }

  function localizeTextNode(node) {
    if (!node || node.nodeType !== 3 || node.nodeValue == null) return;
    const parent = node.parentElement;
    if (parent && isNonUiElement(parent)) return;
    if (!TEXT_SOURCE.has(node)) {
      TEXT_SOURCE.set(node, demoteToJapanese(node.nodeValue));
    }
    const source = TEXT_SOURCE.get(node);
    const next = tr(source);
    if (next !== node.nodeValue) node.nodeValue = next;
  }

  function localizeDom(root) {
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll("[data-i18n], [data-i18n-placeholder], [data-i18n-aria], [data-i18n-title]").forEach(applyNode);
    const walkerRoot = scope.body || (scope.nodeType === 1 ? scope : document.body);
    if (!walkerRoot || !walkerRoot.querySelectorAll) return;
    walkerRoot.querySelectorAll("input, textarea, button, a, label, option, span, p, h1, h2, h3, h4, li, div, th, td, dt, dd, strong, b, small, select").forEach(localizeAttributes);
    try {
      const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node || !node.nodeValue) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (isNonUiElement(parent)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.hasAttribute && parent.hasAttribute("data-i18n")) {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.closest && parent.closest("[data-i18n-ugc], .i18n-ugc-result, #detail-desc-box, #detail-item-title, #detail-give, #detail-want, .room-message-bubble")) {
            return NodeFilter.FILTER_REJECT;
          }
          const trimmed = node.nodeValue.trim();
          if (!trimmed) return NodeFilter.FILTER_REJECT;
          if (
            TEXT_SOURCE.has(node) ||
            PHRASES[trimmed] ||
            PHRASE_BY_ANY.has(trimmed) ||
            /[\u3040-\u30ff\u3400-\u9fff]/.test(node.nodeValue)
          ) {
            return NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_REJECT;
        }
      });
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(localizeTextNode);
    } catch (_) {}
  }

  function applyI18n(root) {
    localizeDom(root);
    document.documentElement.lang = currentLang === "ja" ? "ja" : (currentLang === "ko" ? "ko" : "en");
    document.querySelectorAll(".i18n-switcher-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute("data-lang") === currentLang);
      btn.setAttribute("aria-pressed", btn.getAttribute("data-lang") === currentLang ? "true" : "false");
    });
  }

  function setLanguage(lang, options) {
    const next = normalizeLang(lang) || "en";
    if (!LANGS.includes(next)) return currentLang;
    const silent = !!(options && options.silent);
    if (next === currentLang) {
      applyI18n(document);
      return currentLang;
    }
    currentLang = next;
    try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
    applyI18n(document);
    // switcher 再描画などはここで完結。i18n-changed 側でもう一度 apply しない（二重適用で混線しやすい）
    ensureSwitchers();
    decorateUserGeneratedText();
    window.dispatchEvent(new CustomEvent("i18n-changed", { detail: { lang: next } }));
    if (!silent && typeof window.showToast === "function") {
      window.showToast(t("toast.langChanged"), "success");
    }
    return next;
  }

  function renderSwitcher(host, variant) {
    if (!host) return;
    host.className = "i18n-switcher" + (variant ? " i18n-switcher--" + variant : "");
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", t("common.language"));
    host.innerHTML = `<span class="i18n-switcher-globe" aria-hidden="true">🌐</span>` + LANGS.map((lang) =>
      `<button type="button" class="i18n-switcher-btn${lang === currentLang ? " is-active" : ""}" data-lang="${lang}" aria-pressed="${lang === currentLang}">${LABELS[lang]}</button>`
    ).join("");
  }

  function ensureSwitcher(host, variant) {
    if (!host) return;
    renderSwitcher(host, variant || "mypage");
  }

  function ensureSwitchers() {
    // Language settings live on My Page only (not home header).
    document.getElementById("i18n-switcher-header")?.remove();

    let mypageHost = document.getElementById("i18n-switcher-mypage");
    if (!mypageHost) {
      const titleRow =
        document.querySelector("#mypage-section .mypage-page-header") ||
        document.querySelector("#mypage-section .flex.items-center.justify-between");
      if (titleRow) {
        mypageHost = document.createElement("div");
        mypageHost.id = "i18n-switcher-mypage";
        titleRow.appendChild(mypageHost);
      }
    }
    if (mypageHost) renderSwitcher(mypageHost, "mypage");
  }

  function chunkText(text, maxBytes) {
    const chars = Array.from(String(text || ""));
    const chunks = [];
    let current = "";
    chars.forEach((ch) => {
      const next = current + ch;
      if (new TextEncoder().encode(next).length > maxBytes) {
        if (current) chunks.push(current);
        current = ch;
      } else current = next;
    });
    if (current) chunks.push(current);
    return chunks;
  }

  async function translateText(text, targetLang) {
    const target = normalizeLang(targetLang) || currentLang;
    const input = String(text || "").trim();
    if (!input) return "";
    const parts = chunkText(input, 450);
    const out = [];
    for (const part of parts) {
      const params = new URLSearchParams({
        q: part,
        langpair: "auto|" + target,
        de: "i18n@mybias.jp"
      });
      const res = await fetch("https://api.mymemory.translated.net/get?" + params.toString(), { cache: "no-store" });
      const data = await res.json().catch(() => null);
      const translated = data && data.responseData && data.responseData.translatedText;
      if (!res.ok || !translated) throw new Error((data && data.responseDetails) || "translate failed");
      out.push(translated);
    }
    return out.join("");
  }

  function clearSiblingTranslateUi(host) {
    if (!host || !host.parentNode) return;
    let next = host.nextElementSibling;
    while (next && (next.classList.contains("i18n-ugc-translate") || next.classList.contains("i18n-ugc-result"))) {
      const remove = next;
      next = next.nextElementSibling;
      remove.remove();
    }
  }

  function ensureTranslateUi(host) {
    if (!host || !host.parentNode) return;
    const source = host.getAttribute("data-i18n-source") || host.textContent || "";
    if (!String(source).trim()) {
      clearSiblingTranslateUi(host);
      return;
    }
    if (host.nextElementSibling && host.nextElementSibling.classList.contains("i18n-ugc-translate")) {
      const existing = host.nextElementSibling;
      existing.dataset.source = source;
      existing.textContent = t("common.translate");
      const result = existing.nextElementSibling;
      if (result && result.classList.contains("i18n-ugc-result")) {
        result.hidden = true;
        result.textContent = "";
        result.classList.remove("is-error");
      }
      return;
    }
    clearSiblingTranslateUi(host);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "i18n-ugc-translate";
    btn.setAttribute("data-i18n", "common.translate");
    btn.dataset.source = source;
    btn.textContent = t("common.translate");
    const result = document.createElement("div");
    result.className = "i18n-ugc-result";
    result.hidden = true;
    btn.addEventListener("click", async () => {
      if (!result.hidden) {
        result.hidden = true;
        btn.textContent = t("common.translate");
        return;
      }
      btn.disabled = true;
      btn.textContent = t("common.loading");
      try {
        const translated = await translateText(btn.dataset.source || source, currentLang);
        result.textContent = translated;
        result.classList.remove("is-error");
        result.hidden = false;
        btn.textContent = t("common.translateHide");
      } catch (error) {
        result.textContent = t("common.translateFail");
        result.classList.add("is-error");
        result.hidden = false;
        btn.textContent = t("common.translate");
      } finally {
        btn.disabled = false;
      }
    });
    host.insertAdjacentElement("afterend", btn);
    btn.insertAdjacentElement("afterend", result);
  }

  function bindUgcText(el, text) {
    if (!el) return;
    const value = String(text || "");
    el.textContent = value;
    if (value.trim()) {
      el.setAttribute("data-i18n-ugc", "");
      el.setAttribute("data-i18n-source", value);
      ensureTranslateUi(el);
    } else {
      el.removeAttribute("data-i18n-ugc");
      el.removeAttribute("data-i18n-source");
      clearSiblingTranslateUi(el);
    }
  }

  function decorateUserGeneratedText() {
    document.querySelectorAll("[data-i18n-ugc]").forEach(ensureTranslateUi);
  }

  function patchRuntimeHelpers() {
    if (typeof window.showToast === "function" && !window.showToast.__i18nWrapped) {
      const origToast = window.showToast;
      window.showToast = function (message, type, options) {
        // 第3引数(options)を落とすと durationMs 等が壊れ、呼び出し側で想定外の挙動になる
        return origToast.call(this, tr(message), type, options);
      };
      window.showToast.__i18nWrapped = true;
    }
    if (typeof window.appConfirm === "function" && !window.appConfirm.__i18nWrapped) {
      const origConfirm = window.appConfirm;
      window.appConfirm = function (message, okLabel, danger) {
        return origConfirm.call(this, tr(message), okLabel ? tr(okLabel) : okLabel, danger);
      };
      window.appConfirm.__i18nWrapped = true;
    }
  }

  function bind() {
    document.addEventListener("click", (event) => {
      const btn = event.target instanceof Element ? event.target.closest(".i18n-switcher-btn[data-lang]") : null;
      if (!btn) return;
      event.preventDefault();
      setLanguage(btn.getAttribute("data-lang"));
    }, true);
  }

  currentLang = detectLang();
  bind();

  function boot() {
    ensureSwitchers();
    applyI18n(document);
    decorateUserGeneratedText();
    patchRuntimeHelpers();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.addEventListener("i18n-changed", () => {
    // setLanguage 内で DOM 適用済み。外側リスナーはランタイム補助の追従だけにする。
    patchRuntimeHelpers();
  });
  // 一度ラップできれば十分。常時1.5秒ポーリングは避ける
  let _i18nPatchTries = 0;
  const _i18nPatchTimer = setInterval(() => {
    patchRuntimeHelpers();
    _i18nPatchTries += 1;
    if ((window.showToast && window.showToast.__i18nWrapped && window.appConfirm && window.appConfirm.__i18nWrapped) || _i18nPatchTries > 20) {
      clearInterval(_i18nPatchTimer);
    }
  }, 2000);

  try {
    const observer = new MutationObserver((mutations) => {
      let touched = false;
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          // script/style 等は絶対に触らない（インライン module の識別子破壊 → Unexpected identifier 't' 等）
          if (isNonUiElement(node)) return;
          touched = true;
          if (node.matches && node.matches("[data-i18n-ugc]")) ensureTranslateUi(node);
          node.querySelectorAll && node.querySelectorAll("[data-i18n-ugc]").forEach(ensureTranslateUi);
          node.querySelectorAll && node.querySelectorAll("[data-i18n], [data-i18n-placeholder], [data-i18n-aria], [data-i18n-title]").forEach(applyNode);
          if (node.matches && node.matches("[data-i18n], [data-i18n-placeholder], [data-i18n-aria], [data-i18n-title]")) applyNode(node);
          localizeAttributes(node);
        });
      });
      // 追加ノードだけ処理済み。全DOM再走査は言語切替時のみ（起動時の負荷を避ける）
      if (touched) patchRuntimeHelpers();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } catch (_) {}

  window.MyBiasI18n = {
    t,
    tr,
    setLanguage,
    getLanguage: () => currentLang,
    applyI18n,
    localizeDom,
    ensureSwitcher,
    translateText,
    ensureTranslateUi,
    bindUgcText,
    DICT,
    PHRASES,
    LANGS,
    hasFullDictParity,
    hasFullPhraseParity
  };
  window.t = t;
  window.tr = tr;
  window.setAppLanguage = setLanguage;
  window.getAppLanguage = () => currentLang;
})();
