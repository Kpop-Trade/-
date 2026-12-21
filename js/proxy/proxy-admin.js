/**
 * 管理画面: config/proxyService の ON/OFF・期間・会場プリセット編集
 */
(function () {
  "use strict";

  const PANEL_ID = "proxy-admin-panel";

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === "className") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function")
        node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v != null) node.setAttribute(k, v);
    });
    children.forEach((c) => {
      if (c == null) return;
      node.append(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function toLocalInput(date) {
    if (!date) return "";
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalInput(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  async function saveConfig(form) {
    const db = window.db;
    const docFn = window.doc;
    const setDoc = window.setDoc;
    if (!db || !docFn || !setDoc) throw new Error("Firestore が未初期化です");
    const enabled = form.querySelector('[name="enabled"]').checked;
    const startAt = fromLocalInput(form.querySelector('[name="startAt"]').value);
    const endAt = fromLocalInput(form.querySelector('[name="endAt"]').value);
    const payload = {
      enabled,
      startAt: startAt || null,
      endAt: endAt || null,
      defaultVenueName: form.querySelector('[name="defaultVenueName"]').value.trim(),
      venueLat: Number(form.querySelector('[name="venueLat"]').value) || null,
      venueLng: Number(form.querySelector('[name="venueLng"]').value) || null,
      radiusMeters: Number(form.querySelector('[name="radiusMeters"]').value) || 2000,
      updatedAt: window.serverTimestamp?.() || new Date(),
      updatedBy: window.currentUser?.uid || "admin"
    };
    await setDoc(docFn(db, "config", "proxyService"), payload, { merge: true });
    window.ProxyServiceConfig?.invalidateCache?.();
    return payload;
  }

  async function loadIntoForm(form) {
    const cfg = await window.ProxyServiceConfig.fetchConfig(true);
    form.querySelector('[name="enabled"]').checked = !!cfg.enabled;
    form.querySelector('[name="startAt"]').value = toLocalInput(cfg.startAt);
    form.querySelector('[name="endAt"]').value = toLocalInput(cfg.endAt);
    form.querySelector('[name="defaultVenueName"]').value = cfg.defaultVenueName || "";
    form.querySelector('[name="venueLat"]').value = cfg.venueLat ?? "";
    form.querySelector('[name="venueLng"]').value = cfg.venueLng ?? "";
    form.querySelector('[name="radiusMeters"]').value = cfg.radiusMeters || 2000;
    const active = window.ProxyServiceConfig.isActiveNow(cfg);
    const status = form.querySelector(".proxy-admin-status");
    if (status) {
      status.textContent = active
        ? "現在: 公開中（ユーザー側に表示）"
        : cfg.enabled
          ? "現在: 期間外または開始前（非表示）"
          : "現在: OFF（非表示）";
    }
  }

  function buildPanel() {
    const form = el("form", { className: "proxy-admin-form", id: "proxy-admin-form" }, [
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "サービス有効" }),
        el("input", { type: "checkbox", name: "enabled" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "開始日時" }),
        el("input", { type: "datetime-local", name: "startAt" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "終了日時" }),
        el("input", { type: "datetime-local", name: "endAt" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "会場名" }),
        el("input", { type: "text", name: "defaultVenueName", placeholder: "例: 東京ドーム" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "緯度" }),
        el("input", { type: "number", name: "venueLat", step: "any", placeholder: "35.658" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "経度" }),
        el("input", { type: "number", name: "venueLng", step: "any", placeholder: "139.745" })
      ]),
      el("div", { className: "proxy-admin-row" }, [
        el("label", { text: "半径 (m)" }),
        el("input", { type: "number", name: "radiusMeters", min: "50", max: "10000", value: "2000" })
      ]),
      el("div", { className: "proxy-admin-actions" }, [
        el("button", {
          type: "button",
          className: "primary",
          text: "保存",
          onClick: async (e) => {
            e.preventDefault();
            const status = form.querySelector(".proxy-admin-status");
            try {
              if (status) status.textContent = "保存中…";
              await saveConfig(form);
              await loadIntoForm(form);
              if (status) status.textContent = "保存しました";
            } catch (err) {
              console.error(err);
              if (status) status.textContent = "保存失敗: " + (err.message || err);
            }
          }
        }),
        el("button", {
          type: "button",
          text: "再読込",
          onClick: async (e) => {
            e.preventDefault();
            await loadIntoForm(form);
          }
        })
      ]),
      el("p", { className: "proxy-admin-status", text: "読み込み中…" })
    ]);
    return el("section", { className: "proxy-admin-panel", id: PANEL_ID }, [
      el("h3", { text: "期間限定・グッズ代行仲介" }),
      el("p", {
        className: "proxy-notice",
        text: "OFF または期間外のときはユーザー側のタブ・募集導線を非表示にします。進行中の取引はマイページ等から完了まで操作可能です。"
      }),
      form
    ]);
  }

  async function mount(container) {
    if (!container) return;
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = buildPanel();
      container.appendChild(panel);
    }
    const form = panel.querySelector("form");
    if (form) await loadIntoForm(form);
  }

  window.ProxyAdmin = { mount, saveConfig, loadIntoForm, PANEL_ID };
})();
