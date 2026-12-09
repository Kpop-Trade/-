/**
 * X（旧Twitter）連携。UI・oEmbed・認証・バッジはここで完結する。
 * 既存画面は mount() の1呼び出しだけ。
 */
(function () {
  "use strict";

  const STATUS_RE = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,30})(?:[/?#].*)?$/i;
  const BARE_STATUS_RE = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/web\/status\/(\d{1,30})(?:[/?#].*)?$/i;
  const CODE_RE = /^KTRADE-[A-Z0-9]{4}$/;
  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  let mounted = false;
  let badgeSerial = 0;
  const badgeCache = new Map();
  const pendingLoads = new Map();

  function refs() {
    const bag = window.__autoGoRefs;
    if (!bag || !bag.db || typeof bag.doc !== "function" || typeof bag.getDoc !== "function") return null;
    return bag;
  }

  function currentUid() {
    return window.currentUser && window.currentUser.uid ? String(window.currentUser.uid) : "";
  }

  function escapeHtml(value) {
    const amp = "\u0026";
    return String(value || "")
      .replace(/&/g, amp + "amp;")
      .replace(/</g, amp + "lt;")
      .replace(/>/g, amp + "gt;")
      .replace(/"/g, amp + "quot;")
      .replace(/'/g, amp + "#39;");
  }

  function toast(message, type) {
    if (typeof window.showToast === "function") window.showToast(message, type || "info");
  }

  function tierForCount(count) {
    if (count >= 1000) return "gold";
    if (count >= 500) return "silver";
    if (count >= 200) return "blue";
    return "";
  }

  function tierLabel(tier) {
    if (tier === "gold") return "金認証";
    if (tier === "silver") return "銀認証";
    if (tier === "blue") return "青認証";
    return "";
  }

  function codeStorageKey(uid) {
    return "kpop-trade-x-verify-code:" + uid;
  }

  function ensureCode(uid) {
    const key = codeStorageKey(uid);
    const saved = localStorage.getItem(key) || "";
    if (CODE_RE.test(saved)) return saved;
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    let code = "KTRADE-";
    for (let i = 0; i < bytes.length; i += 1) code += alphabet[bytes[i] % alphabet.length];
    localStorage.setItem(key, code);
    return code;
  }

  function scallopPath() {
    const cx = 12;
    const cy = 12;
    const bumps = 14;
    let path = "";
    for (let i = 0; i < bumps; i += 1) {
      const a0 = (Math.PI * 2 * i) / bumps - Math.PI / 2;
      const a1 = (Math.PI * 2 * (i + 1)) / bumps - Math.PI / 2;
      const am = (a0 + a1) / 2;
      const x0 = cx + Math.cos(a0) * 7.15;
      const y0 = cy + Math.sin(a0) * 7.15;
      const x1 = cx + Math.cos(a1) * 7.15;
      const y1 = cy + Math.sin(a1) * 7.15;
      const xc = cx + Math.cos(am) * 10.35;
      const yc = cy + Math.sin(am) * 10.35;
      path += (i === 0 ? "M" : "L") + x0.toFixed(2) + " " + y0.toFixed(2) + "Q" + xc.toFixed(2) + " " + yc.toFixed(2) + " " + x1.toFixed(2) + " " + y1.toFixed(2);
    }
    return path + "Z";
  }

  function badgeFill(tier, gradientId) {
    if (tier === "gold") return "url(#" + gradientId + ")";
    if (tier === "silver") return "url(#" + gradientId + ")";
    return "#1D9BF0";
  }

  function renderCheckIcon(tier, size) {
    const gradientId = "x-badge-grad-" + (badgeSerial += 1);
    const gradient = tier === "gold"
      ? `<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E5B80B"/><stop offset="1" stop-color="#FACC15"/></linearGradient>`
      : tier === "silver"
        ? `<linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#94A3B8"/><stop offset="1" stop-color="#E2E8F0"/></linearGradient>`
        : "";
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><defs>${gradient}</defs><path fill="${badgeFill(tier, gradientId)}" d="${scallopPath()}"></path><path fill="#fff" d="M7.15 12.15l2.55 2.55 6.15-6.7 1.15 1.05-7.3 7.95-3.7-3.7z"></path></svg>`;
  }

  function isOfficialUid(uid) {
    return !!uid && typeof window.__isOfficialXBadgeUid === "function" && window.__isOfficialXBadgeUid(uid);
  }

  function officialBadgeMarkup() {
    return `<span class="x-official-badge" role="img" aria-label="OFFICIAL（運営公式）" title="OFFICIAL（運営公式）"><span>OFFICIAL</span><span class="x-official-badge-ja">運営公式</span></span>`;
  }

  function renderBadge(user) {
    if (!user) return "";
    const uid = String(user.uid || user.userId || "");
    const isOfficial = user.isOfficial === true || isOfficialUid(uid);
    if (isOfficial) return officialBadgeMarkup();
    let source = user;
    if (source.xVerified !== true && uid && badgeCache.has(uid)) source = badgeCache.get(uid) || user;
    if ((!source || source.xVerified !== true) && uid && !badgeCache.has(uid)) loadPublicBadge(uid).then(() => paintBadges());
    let verifiedBadge = "";
    if (source && source.xVerified === true) {
      const tier = source.xBadgeTier || tierForCount(Number(source.xFollowersCount) || 0);
      const handle = String(source.xUsername || "").replace(/^@/, "");
      if (tier && HANDLE_RE.test(handle)) {
        const label = "@" + handle + " · " + tierLabel(tier);
        const signature = tier + "|" + handle;
        verifiedBadge = `<span class="x-badge" data-x-badge data-x-signature="${escapeHtml(signature)}" tabindex="0" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${renderCheckIcon(tier, 18)}<span class="x-badge-tip">${escapeHtml(label)}</span></span>`;
      }
    }
    return verifiedBadge;
  }

  function renderMyPageControl(user) {
    if (!user || !user.uid) return "";
    const uid = String(user.uid);
    const isOfficial = user.isOfficial === true || isOfficialUid(uid);
    if (isOfficial) {
      return `<button type="button" class="x-mypage-verify-trigger is-verified is-official" data-badge-rendered="1" data-badge-signature="official" aria-label="MyBias運営公式。タップしてX認証を確認" aria-controls="x-verify-box" aria-expanded="false">${officialBadgeMarkup()}</button>`;
    }
    let source = user;
    if (source.xVerified !== true && badgeCache.has(uid)) source = badgeCache.get(uid) || user;
    if ((!source || source.xVerified !== true) && !badgeCache.has(uid)) {
      loadPublicBadge(uid).then((verifiedUser) => {
        if (verifiedUser) refreshMyPageControl(verifiedUser);
      });
    }
    const isVerified = source && source.xVerified === true;
    const tier = isVerified ? source.xBadgeTier || tierForCount(Number(source.xFollowersCount) || 0) : "";
    const handle = isVerified ? String(source.xUsername || "").replace(/^@/, "") : "";
    const verified = !!(tier && HANDLE_RE.test(handle));
    const label = verified ? "@" + handle + " · " + tierLabel(tier) + "。タップして認証情報を確認・更新" : "認証を受ける";
    const content = verified
      ? renderBadge(source)
      : `${renderCheckIcon("blue", 18)}<span>認証を受ける</span>`;
    const signature = verified ? "verified|" + tier + "|" + handle : "unverified";
    return `<button type="button" class="x-mypage-verify-trigger${verified ? " is-verified" : ""}" data-badge-rendered="1" data-badge-signature="${escapeHtml(signature)}" aria-label="${escapeHtml(label)}" aria-controls="x-verify-box" aria-expanded="false">${content}</button>`;
  }

  function refreshMyPageControl(user) {
    const name = document.getElementById("mypage-name");
    if (!name) return;
    const html = renderMyPageControl(user);
    const signature = isOfficialUid(user && user.uid) || (user && user.isOfficial === true)
      ? "official"
      : (user && user.xVerified === true && HANDLE_RE.test(String(user.xUsername || "").replace(/^@/, ""))
        ? "verified|" + String(user.xBadgeTier || tierForCount(Number(user.xFollowersCount) || 0)) + "|" + String(user.xUsername || "").replace(/^@/, "")
        : "unverified");
    const current = name.querySelector(".x-mypage-verify-trigger");
    if (current && current.getAttribute("data-badge-signature") === signature) return;
    name.querySelectorAll(".x-mypage-verify-trigger, .x-official-badge").forEach((el) => el.remove());
    if (html) name.insertAdjacentHTML("beforeend", html);
  }

  function setVerifyPanelOpen(open) {
    const box = document.getElementById("x-verify-box");
    const trigger = document.querySelector("#mypage-name .x-mypage-verify-trigger");
    if (!box || !trigger) return;
    box.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      box.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => document.getElementById("x-verify-url")?.focus({ preventScroll: true }), 120);
    }
  }

  function injectStyle() {
    if (document.getElementById("x-integration-style")) return;
    const style = document.createElement("style");
    style.id = "x-integration-style";
    style.textContent = `
      .x-import-box,.x-verify-box{background:#f5f5f7;border-radius:14px;padding:12px;display:grid;gap:8px}
      .x-import-box label,.x-verify-box h4{font-size:12px;font-weight:800;color:#111}
      .x-verify-box[hidden]{display:none!important}
      .x-mypage-verify-trigger{display:inline-flex;align-items:center;gap:5px;margin-left:8px;padding:5px 11px;border:1px solid #CFD9DE;border-radius:9999px;background:#fff;color:#0F1419;font-size:13px;font-weight:700;line-height:1.2;vertical-align:middle;white-space:nowrap;cursor:pointer}
      .x-mypage-verify-trigger:hover{background:#f7f9f9}
      .x-mypage-verify-trigger.is-verified{padding:0;border:0;background:transparent}
      .x-mypage-verify-trigger.is-verified:hover{background:transparent}
      .x-mypage-verify-trigger .x-badge{margin:0}
      .x-import-row,.x-verify-row{display:flex;gap:6px}
      .x-import-row input,.x-verify-row input{flex:1;min-width:0;border:1px solid #e5e7eb;border-radius:10px;padding:8px 10px;font-size:12px;background:#fff}
      .x-import-row button,.x-verify-row button,.x-verify-actions button{border:0;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:800;background:#111;color:#fff}
      .x-import-status,.x-verify-status,.x-verify-code{font-size:11px;line-height:1.45;color:#4b5563}
      .x-verify-code{font-weight:800;color:#111;letter-spacing:.04em}
      .x-official-badge{display:inline-flex;align-items:center;gap:3px;margin-left:4px;padding:3px 7px;border-radius:999px;background:#111827;color:#facc15;font-size:9px;font-weight:900;letter-spacing:.04em;line-height:1;vertical-align:middle;white-space:nowrap}
      .x-official-badge-ja{color:#fff;font-size:8px}
      .x-badge{position:relative;display:inline-flex;align-items:center;margin-left:4px;vertical-align:middle;line-height:0}
      .x-badge-tip{display:none;position:absolute;left:50%;top:calc(100% + 6px);transform:translateX(-50%);z-index:40;white-space:nowrap;background:#111;color:#fff;font-size:11px;font-weight:700;line-height:1.3;padding:6px 8px;border-radius:8px}
      .x-badge:hover .x-badge-tip,.x-badge:focus .x-badge-tip,.x-badge:focus-within .x-badge-tip{display:block}
    `;
    document.head.appendChild(style);
  }

  async function fetchJson(url) {
    const targets = [
      url,
      "https://corsproxy.io/?" + encodeURIComponent(url),
      "https://api.allorigins.win/raw?url=" + encodeURIComponent(url)
    ];
    let lastError = null;
    for (let i = 0; i < targets.length; i += 1) {
      try {
        const response = await fetch(targets[i], { method: "GET" });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const payload = await response.json();
        if (payload && typeof payload.contents === "string") {
          try { return JSON.parse(payload.contents); } catch (_) { return payload; }
        }
        return payload;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("取得に失敗しました");
  }

  function htmlToText(html) {
    const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
    return (parsed.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  function parseStatusUrl(raw) {
    const url = String(raw || "").trim();
    const named = url.match(STATUS_RE);
    if (named) return { url: url, handle: named[1], postId: named[2] };
    const bare = url.match(BARE_STATUS_RE);
    if (bare) return { url: url, handle: "", postId: bare[1] };
    return null;
  }

  async function loadOEmbed(statusUrl) {
    const endpoint = "https://publish.twitter.com/oembed?omit_script=true&url=" + encodeURIComponent(statusUrl);
    const data = await fetchJson(endpoint);
    const text = htmlToText(data && data.html);
    const authorUrl = String((data && data.author_url) || "");
    const authorHandle = (authorUrl.match(/\/([A-Za-z0-9_]{1,15})\/?$/) || [])[1] || "";
    if (!text && !authorHandle) throw new Error("ポストを読み取れませんでした");
    return {
      text: text,
      authorName: String((data && data.author_name) || ""),
      handle: authorHandle
    };
  }

  async function loadFollowers(handle) {
    const endpoint = "https://cdn.syndication.twimg.com/widgets/followbutton/info.json?screen_names=" + encodeURIComponent(handle);
    const data = await fetchJson(endpoint);
    const row = Array.isArray(data) ? data[0] : data;
    const count = Number(row && (row.followers_count != null ? row.followers_count : row.followersCount));
    if (!Number.isFinite(count) || count < 0) throw new Error("フォロワー数を取得できませんでした");
    return Math.floor(count);
  }

  function setField(id, value) {
    const el = document.getElementById(id);
    if (!el || value == null || value === "") return false;
    el.value = String(value).slice(0, el.maxLength > 0 ? el.maxLength : 1000);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function selectByLabel(select, label) {
    if (!select || !label) return false;
    const needle = String(label).toLowerCase();
    const option = Array.from(select.options || []).find((item) => {
      const value = String(item.value || "").toLowerCase();
      const text = String(item.textContent || "").toLowerCase();
      return value === needle || text === needle || text.includes(needle) || value.includes(needle);
    });
    if (!option) return false;
    select.value = option.value;
    select.classList.toggle("is-placeholder", !select.value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function extractListing(text) {
    const source = String(text || "");
    const give = (source.match(/(?:【\s*譲\s*】|譲\s*[:：]|出すもの\s*[:：])\s*([^【\n]{1,160})/) || [])[1] || "";
    const want = (source.match(/(?:【\s*求\s*】|求\s*[:：]|希望(?:するもの)?\s*[:：])\s*([^【\n]{1,100})/) || [])[1] || "";
    const groups = Array.isArray(window.KPOP_GROUPS) ? window.KPOP_GROUPS.slice() : ["ILLIT"];
    groups.sort((a, b) => b.length - a.length);
    const group = groups.find((name) => name && name !== "その他 K-POP" && source.toLowerCase().includes(String(name).toLowerCase())) || "";
    const members = (window.KPOP_GROUP_MEMBERS && window.KPOP_GROUP_MEMBERS[group]) || [];
    const member = members.find((name) => source.includes(name)) || "";
    const conditions = [];
    if (/手渡し/.test(source)) conditions.push("手渡し");
    if (/郵送|普通郵便|クリックポスト|ゆうパケット|レターパック|宅配/.test(source)) conditions.push("郵送");
    if (/同日発送/.test(source)) conditions.push("同日発送");
    return {
      give: give.trim(),
      want: want.trim(),
      group: group,
      member: member,
      handover: conditions.includes("手渡し"),
      mail: conditions.includes("郵送"),
      sameDay: conditions.includes("同日発送"),
      conditions: conditions
    };
  }

  async function applyImport(statusEl) {
    const input = document.getElementById("x-import-url");
    const parsed = parseStatusUrl(input && input.value);
    if (!parsed) {
      statusEl.textContent = "XのポストURL（https://x.com/.../status/...）を入力してください";
      return;
    }
    statusEl.textContent = "読み込み中…";
    const post = await loadOEmbed(parsed.url);
    const extracted = extractListing(post.text);
    if (extracted.give) setField("input-give", extracted.give);
    if (extracted.want) setField("input-want", extracted.want);
    if (extracted.group) {
      const groupSelect = document.getElementById("input-kpop-group");
      if (groupSelect) {
        const canonical = window.normalizeKpopGroup?.(extracted.group) || extracted.group;
        selectByLabel(groupSelect, canonical);
      }
    }
    window.setTimeout(() => {
      if (extracted.member) selectByLabel(document.getElementById("input-member"), extracted.member);
    }, 0);
    const handover = document.getElementById("post-handover-ok");
    if (handover && extracted.handover) {
      handover.checked = true;
      handover.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (extracted.mail) {
      const shipping = document.getElementById("input-shipping");
      if (shipping && !shipping.value) setField("input-shipping", "regular");
    }
    const note = [post.text, extracted.conditions.length ? "取引条件: " + extracted.conditions.join(" / ") : ""].filter(Boolean).join("\n");
    setField("input-desc", note);
    statusEl.textContent = "ポストを反映しました" + (post.authorName ? "（" + post.authorName + "）" : "");
  }

  function ensureImportBox() {
    const host = document.getElementById("post-modal-body");
    if (!host || document.getElementById("x-import-box")) return;
    const box = document.createElement("div");
    box.id = "x-import-box";
    box.className = "x-import-box";
    box.innerHTML = `
      <label for="x-import-url">XのポストURLから自動入力</label>
      <div class="x-import-row">
        <input id="x-import-url" type="url" inputmode="url" placeholder="https://x.com/.../status/..." autocomplete="off">
        <button type="button" id="x-import-btn">読み込む</button>
      </div>
      <p id="x-import-status" class="x-import-status" role="status"></p>`;
    host.insertBefore(box, host.firstChild);
    box.querySelector("#x-import-btn").addEventListener("click", async () => {
      const statusEl = document.getElementById("x-import-status");
      const button = document.getElementById("x-import-btn");
      if (button) button.disabled = true;
      try {
        await applyImport(statusEl);
      } catch (error) {
        console.warn("X post import failed:", error);
        if (statusEl) statusEl.textContent = "ポストを読み込めませんでした。URLを確認するか、時間をおいて再試行してください";
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  function ensureVerifyBox() {
    const name = document.getElementById("mypage-name");
    const card = name && name.closest(".liquid-glass");
    if (!card || !card.parentElement || document.getElementById("x-verify-box")) return;
    const box = document.createElement("div");
    box.id = "x-verify-box";
    box.className = "x-verify-box";
    box.hidden = true;
    box.innerHTML = `
      <h4>Xアカウント認証バッジ</h4>
      <p class="x-verify-status">本人のXアカウントで、下の認証コードを含むポストを投稿してください。</p>
      <p id="x-verify-code" class="x-verify-code"></p>
      <div class="x-verify-actions"><button type="button" id="x-verify-copy">認証ポスト文をコピー</button></div>
      <div class="x-verify-row">
        <input id="x-verify-url" type="url" inputmode="url" placeholder="認証ポストのURL" autocomplete="off">
        <button type="button" id="x-verify-btn">認証する</button>
      </div>
      <p id="x-verify-result" class="x-verify-status" role="status"></p>`;
    card.parentElement.insertBefore(box, card.nextSibling);
    box.querySelector("#x-verify-copy").addEventListener("click", async () => {
      const uid = currentUid();
      if (!uid) {
        toast("ログインしてください", "error");
        return;
      }
      const code = ensureCode(uid);
      const text = "MyBias本人確認 " + code;
      try {
        await navigator.clipboard.writeText(text);
        toast("認証ポスト文をコピーしました", "success");
      } catch (_) {
        toast(text, "info");
      }
      refreshVerifyCode();
    });
    box.querySelector("#x-verify-btn").addEventListener("click", () => { verifyAccount(); });
    refreshVerifyCode();
  }

  function refreshVerifyCode() {
    const el = document.getElementById("x-verify-code");
    const uid = currentUid();
    if (!el) return;
    const next = uid ? "認証コード: " + ensureCode(uid) : "ログインすると認証コードを発行できます";
    if (el.textContent !== next) el.textContent = next;
  }

  async function persistCode(uid, code) {
    const bag = refs();
    if (!bag || typeof bag.updateDoc !== "function") return;
    try {
      await bag.updateDoc(bag.doc(bag.db, "users", uid), { xVerifyCode: code });
    } catch (error) {
      console.warn("x verify code persist skipped:", error);
    }
  }

  async function verifyAccount() {
    const result = document.getElementById("x-verify-result");
    const button = document.getElementById("x-verify-btn");
    const uid = currentUid();
    if (!uid) {
      if (result) result.textContent = "ログインしてください";
      return;
    }
    const bag = refs();
    if (!bag || typeof bag.runTransaction !== "function") {
      if (result) result.textContent = "認証の準備中です。少し待って再試行してください";
      return;
    }
    const parsed = parseStatusUrl(document.getElementById("x-verify-url") && document.getElementById("x-verify-url").value);
    if (!parsed) {
      if (result) result.textContent = "認証ポストのURLを入力してください";
      return;
    }
    if (button) button.disabled = true;
    if (result) result.textContent = "確認中…";
    try {
      const code = ensureCode(uid);
      await persistCode(uid, code);
      const post = await loadOEmbed(parsed.url);
      const handle = post.handle || parsed.handle;
      if (!HANDLE_RE.test(handle)) throw new Error("投稿者を確認できませんでした");
      if (!post.text.includes(code)) throw new Error("ポスト本文にあなたの認証コードがありません");
      const followers = await loadFollowers(handle);
      if (followers < 200) {
        if (result) result.textContent = "フォロワー数が200人未満のためバッジ対象外です（200人以上で再申請できます）";
        return;
      }
      const tier = tierForCount(followers);
      const handleId = handle.toLowerCase();
      const handleRef = bag.doc(bag.db, "xHandles", handleId);
      const postRef = bag.doc(bag.db, "xStatusPosts", parsed.postId);
      await bag.runTransaction(bag.db, async (tx) => {
        const handleSnap = await tx.get(handleRef);
        const postSnap = await tx.get(postRef);
        if (handleSnap.exists() && handleSnap.data().uid !== uid) {
          throw new Error("このXアカウントは別のユーザーが認証済みです");
        }
        if (postSnap.exists() && postSnap.data().uid !== uid) {
          throw new Error("このポストは別のユーザーが使用済みです");
        }
        tx.set(handleRef, { uid: uid, handle: handleId, postId: parsed.postId, updatedAt: bag.serverTimestamp() });
        tx.set(postRef, { uid: uid, handle: handleId, updatedAt: bag.serverTimestamp() });
      });
      const userPatch = {
        xVerified: true,
        xUsername: handle,
        xFollowersCount: followers,
        xBadgeTier: tier,
        xVerifiedPostId: parsed.postId,
        xVerifiedAt: bag.serverTimestamp()
      };
      await bag.updateDoc(bag.doc(bag.db, "users", uid), userPatch);
      await bag.setDoc(bag.doc(bag.db, "xPublicBadges", uid), {
        uid: uid,
        xVerified: true,
        xUsername: handle,
        xFollowersCount: followers,
        xBadgeTier: tier,
        xVerifiedPostId: parsed.postId,
        updatedAt: bag.serverTimestamp()
      });
      const publicUser = {
        uid: uid,
        xVerified: true,
        xUsername: handle,
        xFollowersCount: followers,
        xBadgeTier: tier,
        xVerifiedPostId: parsed.postId
      };
      badgeCache.set(uid, publicUser);
      if (result) result.textContent = "@" + handle + " を" + tierLabel(tier) + "として認証しました（フォロワー " + followers + "人）";
      refreshMyPageControl(publicUser);
      paintBadges();
    } catch (error) {
      console.warn("X verification failed:", error);
      if (result) result.textContent = error && error.message && /別のユーザー|認証コード|投稿者|フォロワー|ポスト/.test(error.message)
        ? error.message
        : "認証できませんでした。ポストURLと認証コードを確認してください";
    } finally {
      if (button) button.disabled = false;
    }
  }

  function userFromCache(uid) {
    return badgeCache.has(uid) ? badgeCache.get(uid) : undefined;
  }

  function loadPublicBadge(uid) {
    if (!uid) return Promise.resolve(null);
    if (badgeCache.has(uid)) return Promise.resolve(badgeCache.get(uid));
    if (pendingLoads.has(uid)) return pendingLoads.get(uid);
    const bag = refs();
    if (!bag) return Promise.resolve(null);
    const task = bag.getDoc(bag.doc(bag.db, "xPublicBadges", uid)).then((snap) => {
      const data = snap.exists() ? snap.data() : null;
      const user = data && data.xVerified === true ? data : null;
      badgeCache.set(uid, user);
      pendingLoads.delete(uid);
      return user;
    }).catch((error) => {
      pendingLoads.delete(uid);
      console.warn("x badge load failed:", error);
      return null;
    });
    pendingLoads.set(uid, task);
    return task;
  }

  function putBadge(el, user, overlay, uidOverride) {
    if (!el) return;
    const uid = String(uidOverride || (user && (user.uid || user.userId)) || "");
    const isOfficial = !!(user && user.isOfficial === true) || isOfficialUid(uid);
    const signature = (isOfficial ? "official|" : "") + (user && user.xVerified ? String(user.xBadgeTier || "") + "|" + String(user.xUsername || "") : "");
    const anchors = Array.from(el.querySelectorAll(":scope > .x-badge-anchor, :scope > .x-badge"));
    const existingOfficial = el.querySelector(".official-badge:not(.x-official-badge)");
    if (isOfficial && existingOfficial) {
      anchors.forEach((anchor) => anchor.remove());
      el.querySelectorAll(".x-official-badge").forEach((badge) => badge.remove());
      existingOfficial.setAttribute("data-badge-rendered", "1");
      return;
    }
    const existing = anchors[0] || el.querySelector(":scope > .x-official-badge");
    anchors.slice(1).forEach((anchor) => anchor.remove());
    if (!signature) {
      anchors.forEach((anchor) => anchor.remove());
      return;
    }
    if (existing && existing.getAttribute("data-x-signature") === signature && existing.getAttribute("data-badge-rendered") === "1") return;
    if (isOfficial) {
      el.querySelectorAll(".x-official-badge").forEach((badge) => {
        if (badge !== existing) badge.remove();
      });
    }
    const html = renderBadge(Object.assign({}, user || {}, { uid: uid, isOfficial: isOfficial }));
    if (!html) return;
    const anchor = existing || document.createElement("span");
    anchor.className = "x-badge-anchor";
    anchor.setAttribute("data-x-signature", signature);
    anchor.setAttribute("data-badge-rendered", "1");
    anchor.innerHTML = html;
    if (overlay && !anchor.dataset.xStop) {
      anchor.dataset.xStop = "1";
      anchor.addEventListener("click", (event) => event.stopPropagation());
    }
    if (!existing) el.appendChild(anchor);
  }

  function queueBadge(el, uid, overlay) {
    if (!el || !uid) return;
    const known = userFromCache(uid);
    if (known !== undefined) {
      putBadge(el, known, overlay, uid);
      return;
    }
    const isOfficial = isOfficialUid(uid);
    if (isOfficial) putBadge(el, { uid: uid, isOfficial: true }, overlay, uid);
    loadPublicBadge(uid).then((user) => {
      if (user || isOfficial) putBadge(el, user || { uid: uid, isOfficial: true }, overlay, uid);
    });
  }

  function showGroupJoinVerificationNotice() {
    toast("共同購入の募集作成にはXアカウント認証（フォロワー200人以上）が必要です", "info");
    if (typeof window.switchTab === "function") window.switchTab("mypage");
    else document.getElementById("nav-mypage")?.click();
    window.setTimeout(() => {
      setVerifyPanelOpen(true);
    }, 120);
  }

  function detailUid() {
    const id = window._currentDetailPostId;
    const posts = window.allPosts || [];
    const post = posts.find((item) => item && item.id === id);
    return post && post.userId ? post.userId : "";
  }

  function tradeUid() {
    const trade = window.currentTrade;
    const uid = currentUid();
    if (!trade || !uid) return "";
    return uid === trade.ownerId ? trade.applicantId : trade.ownerId;
  }

  function paintBadges() {
    queueBadge(document.getElementById("detail-user"), detailUid(), false);
    const roomName = document.querySelector("#room-counterparty .font-semibold");
    queueBadge(roomName, tradeUid(), false);
    const profileName = document.querySelector("#user-profile-body h3");
    const profileUid = window._profileTarget && window._profileTarget.id;
    queueBadge(profileName, profileUid || "", false);
  }

  function isXBadgeNode(node) {
    const element = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(element && (element.id === "mypage-name" || element.closest(
      ".x-badge-anchor, .x-badge, .x-official-badge, .official-badge, .x-mypage-verify-trigger, #x-verify-box, #x-import-box"
    )));
  }

  function isRelevantMutation(record) {
    if (isXBadgeNode(record.target)) return false;
    const changedNodes = Array.from(record.addedNodes).concat(Array.from(record.removedNodes));
    return changedNodes.length === 0 || changedNodes.some((node) => !isXBadgeNode(node));
  }

  function mount() {
    injectStyle();
    ensureImportBox();
    ensureVerifyBox();
    refreshVerifyCode();
    paintBadges();
    if (mounted) return;
    mounted = true;
    document.addEventListener("click", (event) => {
      const trigger = event.target && event.target.closest && event.target.closest(".x-mypage-verify-trigger");
      if (trigger) {
        event.preventDefault();
        setVerifyPanelOpen(document.getElementById("x-verify-box")?.hidden !== false);
      }
      if (event.target && event.target.closest && event.target.closest(".x-badge, .x-badge-anchor")) event.stopPropagation();
    }, true);
    const observer = new MutationObserver((records) => {
      if (!records.some(isRelevantMutation)) return;
      window.clearTimeout(mount._timer);
      mount._timer = window.setTimeout(() => {
        ensureImportBox();
        ensureVerifyBox();
        refreshVerifyCode();
        paintBadges();
      }, 80);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.XIntegration = {
    mount: mount,
    renderBadge: renderBadge,
    renderMyPageControl: renderMyPageControl,
    showGroupJoinVerificationNotice: showGroupJoinVerificationNotice
  };

  function ensureMyPageVerifyPill() {
    const nameEl = document.getElementById("mypage-name");
    if (!nameEl) return;
    nameEl.style.display = "inline-flex";
    nameEl.style.alignItems = "center";
    nameEl.style.gap = "8px";
    nameEl.style.flexWrap = "wrap";
    if (!nameEl.querySelector(".xmypage-verify-trigger")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "xmypage-verify-trigger";
      btn.style.cssText = "display:inline-flex;align-items:center;gap:5px;padding:3px 11px;border-radius:9999px;border:1px solid #CFD9DE;background:#FFFFFF;color:#0F1419;font-size:12px;font-weight:700;line-height:1.2;cursor:pointer;vertical-align:middle;";
      btn.innerHTML = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 24 24\" fill=\"#1D9BF0\"><path d=\"M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36-6.2 6.77z\"/></svg><span>認証を受ける</span>";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const box = document.getElementById("x-verify-box");
        if (box) { box.hidden = !box.hidden; box.scrollIntoView({ behavior: "smooth", block: "center" }); }
      });
      nameEl.appendChild(btn);
    }
  }
  setInterval(ensureMyPageVerifyPill, 800);

})();
