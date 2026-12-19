/**
 * MyBiasLiquidGlass - Full Physical Refraction, RGB Chromatic Aberration & Spring Physics Engine
 * 特徴:
 * 1. 角丸矩形の凸レンズ変位マップ + 赤/緑/青チャンネル別スケール（1.0 / 0.92 / 0.84）によるリアルなRGB色収差（分光）
 * 2. 減衰ばね物理（ζ = 0.42, 240Hzサブステップ）によるホバー・タップ・ドラッグ時の体積保存ぷるぷる変形
 * 3. iOS 26風ナビゲーションバー（長押し220msでレンズが浮き上がり指に追従、通過アイコンを1.7倍に屈折拡大）
 * 4. ナビバーだけでなく、MyBias内の各種ボタン（ピンクCTA・透明ピル・丸型アイコンボタン等）へも一括＆動的適用可能
 */
(function (global) {
  "use strict";

  const SVGNS = "http://www.w3.org/2000/svg";
  const STYLE_ID = "mybias-lg-styles";
  const reduce =
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canRefract =
    typeof navigator !== "undefined" &&
    /Chrome|Chromium/.test(navigator.userAgent) &&
    !/Firefox/.test(navigator.userAgent);

  let defs = null;
  let uid = 0;

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      /* ===== MyBias Liquid Glass: CSS ===== */
      .lg {
        --lg-h: 40px;
        --lg-px: 20px;
        --lg-fs: 15px;
        --lg-tint: .6;
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        height: var(--lg-h);
        padding: 0 var(--lg-px);
        border: 0;
        border-radius: 999px;
        cursor: pointer;
        font: 600 var(--lg-fs)/1 system-ui, -apple-system, "Hiragino Sans", sans-serif;
        text-decoration: none;
        white-space: nowrap;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
        touch-action: none;
        will-change: transform;
        --mx: 50%;
        --my: 20%;
        --glow: 0;
        background:
          radial-gradient(120% 140% at var(--mx) var(--my), rgba(255,255,255,calc(.08 + .24 * var(--glow))), rgba(255,255,255,0) 55%),
          linear-gradient(180deg, rgba(255,255,255,.32), rgba(255,255,255,.04) 45%, rgba(255,255,255,.12)),
          rgba(255,255,255,calc(.28 * var(--lg-tint) + .14));
        -webkit-backdrop-filter: blur(8px) saturate(1.7) brightness(1.03);
        backdrop-filter: blur(8px) saturate(1.7) brightness(1.03);
        box-shadow:
          inset 0 0 0 1px rgba(255,255,255,.65),
          inset 2px 2px 2px -1px rgba(255,255,255,.98),
          inset -2px -2px 2px -1px rgba(255,255,255,.78),
          inset 0 0 12px rgba(255,255,255,.22),
          inset 0 -12px 16px -10px rgba(222,88,124,.10),
          inset 0 12px 16px -10px rgba(255,255,255,.45),
          0 0 0 .5px rgba(17,17,26,.08),
          0 2px 6px rgba(17,17,26,.08),
          0 12px 28px rgba(17,17,26,.12);
        transition: box-shadow .25s;
      }

      /* 既存レイアウトの幅・高さを維持したまま質感だけ乗せるモード */
      .lg.lg-keep-layout {
        height: auto;
        padding: revert;
        display: revert;
        white-space: revert;
        font: inherit;
        border-radius: inherit;
      }

      /* ぷるんとした光沢: 上の三日月ハイライト + 下の反射光 */
      .lg::before,
      .lg::after {
        content: "";
        position: absolute;
        pointer-events: none;
        border-radius: inherit;
      }
      .lg::before {
        left: 9%;
        right: 9%;
        top: 6%;
        height: 38%;
        background: linear-gradient(180deg, rgba(255,255,255,.75), rgba(255,255,255,0));
        opacity: .42;
        filter: blur(.4px);
      }
      .lg::after {
        left: 18%;
        right: 18%;
        bottom: 5%;
        height: 22%;
        background: linear-gradient(0deg, rgba(255,255,255,.35), rgba(255,255,255,0));
        filter: blur(1px);
      }
      .lg > * {
        position: relative;
        z-index: 1;
      }
      .lg.lg-refract {
        backdrop-filter: var(--lg-filter) blur(.4px) saturate(1.65) brightness(1.02);
        -webkit-backdrop-filter: var(--lg-filter) blur(.4px) saturate(1.65) brightness(1.02);
      }
      .lg:focus-visible {
        outline: 2px solid #de587c;
        outline-offset: 3px;
      }
      .lg:disabled {
        opacity: .5;
        cursor: not-allowed;
      }
      .lg[data-size="sm"] { --lg-h: 32px; --lg-px: 14px; --lg-fs: 13px; }
      .lg[data-size="md"] { --lg-h: 40px; --lg-px: 20px; --lg-fs: 15px; }
      .lg[data-size="lg"] { --lg-h: 48px; --lg-px: 24px; --lg-fs: 16px; }
      .lg[data-size="xl"] { --lg-h: 64px; --lg-px: 32px; --lg-fs: 18px; }
      .lg[data-pressed] { --glow: 1; }
      .lg svg.lg-icon { width: 1.2em; height: 1.2em; flex: none; }
      .lg[data-icon-position="start"] svg.lg-icon { order: -1; }
      .lg.lg-icononly { width: var(--lg-h); padding: 0; }

      /* tinted: MyBiasローズピンク等のカラーガラス */
      .lg[data-material="tinted"] {
        background-color: var(--lg-bg, #de587c);
        background-image:
          radial-gradient(120% 140% at var(--mx) var(--my), rgba(255,255,255,calc(.22 + .28 * var(--glow))), rgba(255,255,255,0) 55%),
          linear-gradient(180deg, rgba(255,255,255,.36), rgba(255,255,255,0) 50%, rgba(0,0,0,.10));
        -webkit-backdrop-filter: none;
        backdrop-filter: none;
        color: #fff;
        box-shadow:
          inset 0 0 0 1px rgba(255,255,255,.32),
          inset 0 2px 2px rgba(255,255,255,.78),
          inset 0 -3px 5px rgba(0,0,0,.20),
          inset 0 -12px 14px -8px rgba(255,255,255,.28),
          0 2px 4px rgba(0,0,0,.12),
          0 10px 24px color-mix(in srgb, var(--lg-bg, #de587c) 42%, rgba(0,0,0,.18));
      }

      /* ===== Navigation bar (iOS 26風・長押しレンズ追従) ===== */
      .lg.lg-nav {
        --lg-tint: .65;
        --lg-nav-press-scale: 1.045;
        display: grid;
        grid-auto-flow: column;
        grid-auto-columns: minmax(62px, 1fr);
        height: auto;
        padding: 6px;
        gap: 0;
        cursor: default;
        touch-action: none;
        transform-origin: center center;
        scale: 1;
        will-change: scale;
        -webkit-touch-callout: none;
        transition:
          scale 260ms cubic-bezier(0.34, 1.56, 0.64, 1),
          box-shadow 260ms cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .lg.lg-nav.is-pressing,
      .lg.lg-nav[data-pressing="true"] {
        scale: var(--lg-nav-press-scale);
        transition:
          scale 180ms cubic-bezier(0.22, 1, 0.36, 1),
          box-shadow 180ms cubic-bezier(0.22, 1, 0.36, 1);
        box-shadow:
          inset 0 0 0 1px rgba(255,255,255,.65),
          inset 2px 2px 2px -1px rgba(255,255,255,.98),
          inset -2px -2px 2px -1px rgba(255,255,255,.78),
          inset 0 0 12px rgba(255,255,255,.22),
          inset 0 -12px 16px -10px rgba(222,88,124,.10),
          inset 0 12px 16px -10px rgba(255,255,255,.45),
          0 0 0 .5px rgba(17,17,26,.08),
          0 6px 14px rgba(17,17,26,.12),
          0 18px 36px rgba(17,17,26,.18);
      }
      .lg-nav-item {
        appearance: none;
        border: 0;
        background: none;
        cursor: pointer;
        border-radius: 999px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 8px 6px 7px;
        color: rgba(30, 30, 40, .62);
        font: 600 10.5px/1 system-ui, -apple-system, "Hiragino Sans", sans-serif;
        transition: color .2s;
        -webkit-tap-highlight-color: transparent;
      }
      .lg-nav-item[aria-current="page"],
      .lg-nav-item[data-near] {
        color: #de587c;
      }
      .lg-nav.is-dragging .lg-nav-item[aria-current="page"]:not([data-near]) {
        color: rgba(30, 30, 40, .62);
      }
      .lg-nav-item svg {
        width: 22px;
        height: 22px;
      }
      .lg-nav-item:focus-visible {
        outline: 2px solid #de587c;
        outline-offset: -2px;
      }
      .lg-nav .nav-active-pill { display: none !important; }

      /* 選択中を動くレンズ: 通過するアイコンを屈折で1.7倍に拡大して見せる */
      .lg-lens {
        position: absolute;
        z-index: 0;
        left: 0;
        top: 6px;
        bottom: 6px;
        border-radius: 999px;
        pointer-events: none;
        background: rgba(255, 255, 255, .42);
        -webkit-backdrop-filter: blur(2px) saturate(1.6) brightness(1.05);
        backdrop-filter: blur(2px) saturate(1.6) brightness(1.05);
        box-shadow:
          inset 2px 2px 2px -1px rgba(255,255,255,.98),
          inset -2px -2px 2px -1px rgba(255,255,255,.78),
          inset 0 0 12px rgba(222,88,124,.14),
          0 4px 14px rgba(17,17,26,.12);
      }
      /* 長押しで浮いた状態: 明るく、影が深く */
      .lg-lens[data-lifted] {
        background: rgba(255, 255, 255, .62);
        box-shadow:
          inset 2px 2px 2px -1px #fff,
          inset -2px -2px 2px -1px rgba(255,255,255,.92),
          inset 0 0 18px rgba(222,88,124,.22),
          0 14px 32px rgba(17,17,26,.22);
      }
      .lg-lens.lg-refract {
        -webkit-backdrop-filter: var(--lg-filter) blur(.3px) saturate(1.6) brightness(1.05);
        backdrop-filter: var(--lg-filter) blur(.3px) saturate(1.6) brightness(1.05);
      }

      @media (prefers-reduced-motion: reduce) {
        .lg { transition: none; }
        .lg.lg-nav {
          --lg-nav-press-scale: 1.02;
          transition: scale 120ms ease, box-shadow 120ms ease;
        }
        .lg.lg-nav.is-pressing,
        .lg.lg-nav[data-pressing="true"] {
          transition: scale 120ms ease, box-shadow 120ms ease;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureDefs() {
    if (defs) return defs;
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("width", 0);
    svg.setAttribute("height", 0);
    svg.style.cssText = "position:fixed;left:-9999px;pointer-events:none";
    svg.setAttribute("aria-hidden", "true");
    defs = document.createElementNS(SVGNS, "defs");
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  /* 角丸矩形の縁を凸レンズ状に曲げる変位マップを生成 */
  function makeMap(w, h, r, bezel, half, M) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hx = w / 2;
    const hy = h / 2;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hx;
        const py = y + 0.5 - hy;
        const qx = Math.abs(px) - (hx - r);
        const qy = Math.abs(py) - (hy - r);
        const sd =
          Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
          Math.min(Math.max(qx, qy), 0) -
          r;
        const depth = -sd;
        let nx = 0;
        let ny = 0;
        let m = 0;

        if (depth < bezel) {
          const t = 1 - Math.max(depth, 0) / bezel;
          m = 0.72 * Math.pow(t, 1.5) + 0.28 * (1 - Math.sqrt(1 - t * t));
          if (qx > 0 && qy > 0) {
            const l = Math.hypot(qx, qy) || 1;
            nx = (Math.sign(px) * qx) / l;
            ny = (Math.sign(py) * qy) / l;
          } else if (qx > qy) {
            nx = Math.sign(px);
          } else {
            ny = Math.sign(py);
          }
        }

        const i = (y * w + x) * 4;
        const lx = Math.max(-1, Math.min(1, -nx * m - (px * (1 - 1 / M)) / half));
        const ly = Math.max(-1, Math.min(1, -ny * m - (py * (1 - 1 / M)) / half));
        d[i] = 128 + lx * 127;
        d[i + 1] = 128 + ly * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  function buildFilter(el, id) {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (!w || !h) return;

    const r = Math.min(
      parseFloat(getComputedStyle(el).borderTopLeftRadius) || h / 2,
      h / 2
    );
    const bezel = Math.min(34, h / 2);
    const k = parseFloat(el.dataset.refraction) || 1;
    const M = parseFloat(el.dataset.magnify) || 1.12;
    const scale = Math.min(Math.round(bezel * 2.6 * k), Math.round(h * 1.5));

    let f = document.getElementById(id);
    if (f) f.remove();
    f = document.createElementNS(SVGNS, "filter");
    f.id = id;
    f.setAttribute("filterUnits", "userSpaceOnUse");
    f.setAttribute("primitiveUnits", "userSpaceOnUse");
    f.setAttribute("x", 0);
    f.setAttribute("y", 0);
    f.setAttribute("width", w);
    f.setAttribute("height", h);
    f.setAttribute("color-interpolation-filters", "sRGB");

    const fi = document.createElementNS(SVGNS, "feImage");
    fi.setAttribute("href", makeMap(w, h, r, bezel, scale / 2, M));
    fi.setAttribute("x", 0);
    fi.setAttribute("y", 0);
    fi.setAttribute("width", w);
    fi.setAttribute("height", h);
    fi.setAttribute("result", "map");

    const mk = (tag, attrs) => {
      const n = document.createElementNS(SVGNS, tag);
      for (const key in attrs) n.setAttribute(key, attrs[key]);
      return n;
    };

    const nodes = [fi];
    // 赤・緑・青を少しずつ違う量で曲げて色収差(分光)を出す
    [
      ["R", 1, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"],
      ["G", 0.92, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"],
      ["B", 0.84, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"],
    ].forEach(([c, factor, matrix]) => {
      nodes.push(
        mk("feDisplacementMap", {
          in: "SourceGraphic",
          in2: "map",
          scale: Math.round(scale * factor),
          xChannelSelector: "R",
          yChannelSelector: "G",
          result: "d" + c,
        })
      );
      nodes.push(
        mk("feColorMatrix", {
          in: "d" + c,
          type: "matrix",
          values: matrix,
          result: "c" + c,
        })
      );
    });

    nodes.push(mk("feBlend", { in: "cR", in2: "cG", mode: "screen", result: "rg" }));
    nodes.push(mk("feBlend", { in: "rg", in2: "cB", mode: "screen" }));
    f.append(...nodes);
    ensureDefs().appendChild(f);
  }

  /* 減衰ばね: ζ = 0.42 */
  function makeSpring(value, omega = 26, zeta = 0.42) {
    return { x: value, v: 0, target: value, k: omega * omega, c: 2 * zeta * omega };
  }
  function step(s, dt) {
    const a = -s.k * (s.x - s.target) - s.c * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }
  const settled = (s) =>
    Math.abs(s.x - s.target) < 0.0005 && Math.abs(s.v) < 0.005;

  function refract(el) {
    if (!canRefract || el._lgr) return;
    el._lgr = true;
    const id = "lg-f" + ++uid;
    el.style.setProperty("--lg-filter", `url(#${id})`);
    el.classList.add("lg-refract");
    buildFilter(el, id);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => buildFilter(el, id)).observe(el);
    }
  }

  function attach(el, opts = {}) {
    if (!el || el._lg) return el;
    injectStyles();
    el._lg = true;
    el.classList.add("lg");
    if (opts.keepLayout) el.classList.add("lg-keep-layout");

    const o = el.dataset;
    if (opts.material && !o.material) o.material = opts.material;
    if (opts.bg) el.style.setProperty("--lg-bg", opts.bg);
    if (opts.tint != null && o.tint == null) o.tint = String(opts.tint);
    if (!o.size) o.size = opts.size || "md";
    if (o.tint != null) el.style.setProperty("--lg-tint", o.tint);
    const tinted = o.material === "tinted";

    if (!tinted) refract(el);

    const pullOn = o.pull !== "false";
    const sc = makeSpring(1, 24, 0.5);
    const sq = makeSpring(0, 22, 0.45);
    const tx = makeSpring(0, 22, 0.6);
    const ty = makeSpring(0, 22, 0.6);
    const st = { hover: false, down: false, sx: 0, sy: 0 };
    let raf = 0;
    let last = 0;

    const apply = () => {
      const mag = Math.hypot(tx.x, ty.x);
      const ang = (Math.atan2(ty.x, tx.x) * 180) / Math.PI;
      const along = 1 + mag * 0.006;
      const across = 1 - mag * 0.003;
      const jx = 1 + sq.x;
      const jy = 1 - sq.x * 0.9;
      el.style.transform = `translate(${tx.x.toFixed(2)}px,${ty.x.toFixed(
        2
      )}px) scale(${(jx * sc.x).toFixed(4)},${(jy * sc.x).toFixed(
        4
      )}) rotate(${ang}deg) scale(${along.toFixed(4)},${across.toFixed(
        4
      )}) rotate(${-ang}deg)`;
    };

    const tick = (t) => {
      const dt = Math.min(0.032, (t - last) / 1000 || 0.016);
      last = t;
      const n = Math.ceil(dt / (1 / 240));
      for (let i = 0; i < n; i++) {
        step(sc, dt / n);
        step(sq, dt / n);
        step(tx, dt / n);
        step(ty, dt / n);
      }
      apply();
      if (settled(sc) && settled(sq) && settled(tx) && settled(ty)) {
        sc.x = sc.target;
        sq.x = 0;
        tx.x = tx.target;
        ty.x = ty.target;
        apply();
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (reduce) {
        sc.x = sc.target;
        sq.x = 0;
        tx.x = tx.target;
        ty.x = ty.target;
        apply();
        return;
      }
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    const retarget = () => {
      sc.target = st.down ? 0.97 : st.hover ? 1.03 : 1;
      wake();
    };
    const glow = (v) => el.style.setProperty("--glow", v);
    const aim = (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty(
        "--mx",
        (((e.clientX - r.left) / r.width) * 100).toFixed(1) + "%"
      );
      el.style.setProperty(
        "--my",
        (((e.clientY - r.top) / r.height) * 100).toFixed(1) + "%"
      );
    };

    el.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") {
        st.hover = true;
        sq.v += 0.5;
        glow(0.5);
        retarget();
      }
    });
    el.addEventListener("pointerleave", () => {
      st.hover = false;
      sq.v -= 0.4;
      glow(0);
      el.style.setProperty("--mx", "50%");
      el.style.setProperty("--my", "20%");
      retarget();
    });
    el.addEventListener("pointerdown", (e) => {
      if (el.disabled) return;
      st.down = true;
      st.sx = e.clientX;
      st.sy = e.clientY;
      sq.target = 0.03;
      sq.v += 0.4;
      aim(e);
      el.setAttribute("data-pressed", "");
      el.setPointerCapture?.(e.pointerId);
      retarget();
    });
    el.addEventListener("pointermove", (e) => {
      aim(e);
      if (!st.down || !pullOn) return;
      const dx = e.clientX - st.sx;
      const dy = e.clientY - st.sy;
      const d = Math.hypot(dx, dy);
      if (!d) return;
      const L = 4;
      const m = L * Math.tanh(d / 60);
      tx.target = (dx / d) * m;
      ty.target = (dy / d) * m;
      wake();
    });

    const release = () => {
      if (!st.down) return;
      st.down = false;
      el.removeAttribute("data-pressed");
      sq.target = 0;
      sq.v -= 1.1;
      tx.target = 0;
      ty.target = 0;
      retarget();
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    return el;
  }

  /* ナビゲーションバー (iOS 26 風・長押し追従拡大レンズ) */
  function nav(el) {
    if (!el) return el;
    if (el._lgnav) {
      el._lgnavSync?.();
      return el;
    }
    injectStyles();
    el._lgnav = true;
    el.classList.add("lg", "lg-nav");

    const items = [...el.querySelectorAll(".lg-nav-item")];
    if (!items.length) return el;

    const lens = document.createElement("span");
    lens.className = "lg-lens";
    lens.setAttribute("aria-hidden", "true");
    el.prepend(lens);

    el.dataset.refraction ||= "1.4";
    el.dataset.magnify ||= "1.3";
    lens.dataset.refraction = "1.6";
    lens.dataset.magnify = "1.7";
    refract(el);
    refract(lens);

    const x = makeSpring(0, 24, 0.55);
    const ls = makeSpring(1, 24, 0.45);
    const S = {
      held: false,
      down: false,
      id: 0,
      timer: 0,
      sx: 0,
      cx: 0,
      suppress: false,
    };
    let raf = 0;
    let last = 0;
    let lensW = 0;

    const draw = () => {
      const sx = 1 + Math.min(Math.abs(x.v) / 2600, 0.16);
      const sy = 1 - (sx - 1) * 0.6;
      lens.style.transform = `translateX(${x.x.toFixed(2)}px) scale(${(
        ls.x * sx
      ).toFixed(4)},${(ls.x * sy).toFixed(4)})`;
    };

    const tick = (t) => {
      const dt = Math.min(0.032, (t - last) / 1000 || 0.016);
      last = t;
      if (!S.held) ls.target = Math.abs(x.x - x.target) > 3 ? 1.12 : 1;
      const n = Math.ceil(dt / (1 / 240));
      for (let i = 0; i < n; i++) {
        step(x, dt / n);
        step(ls, dt / n);
      }
      draw();
      if (settled(x) && settled(ls)) {
        x.x = x.target;
        ls.x = ls.target;
        x.v = ls.v = 0;
        draw();
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (reduce) {
        x.x = x.target;
        x.v = 0;
        ls.x = ls.target;
        draw();
        return;
      }
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    const current = () =>
      Math.max(
        0,
        items.findIndex((b) => b.getAttribute("aria-current") === "page")
      );
    const place = (instant) => {
      const it = items[current()];
      if (!it) return;
      lensW = it.offsetWidth;
      lens.style.width = lensW + "px";
      x.target = it.offsetLeft;
      if (instant) {
        x.x = x.target;
        x.v = 0;
        draw();
      } else {
        wake();
      }
    };
    el._lgnavSync = () => place(true);
    const nearest = () => {
      const c = x.x + lensW / 2;
      let best = 0;
      let bd = 1e9;
      items.forEach((b, i) => {
        const d = Math.abs(c - (b.offsetLeft + b.offsetWidth / 2));
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      return best;
    };
    const setCurrent = (i) =>
      items.forEach((b, j) => {
        if (j === i) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
    const emit = (i) =>
      el.dispatchEvent(
        new CustomEvent("lg-nav-change", { detail: { index: i, item: items[i] } })
      );
    const select = (i, focus) => {
      setCurrent(i);
      place(false);
      if (focus) items[i].focus();
      emit(i);
    };

    let navRect = null;
    const follow = (clientX) => {
      const r = navRect || el.getBoundingClientRect();
      const first = items[0];
      const lastIt = items[items.length - 1];
      const min = first.offsetLeft - 8;
      const max = lastIt.offsetLeft + lastIt.offsetWidth - lensW + 8;
      x.target = Math.min(max, Math.max(min, clientX - r.left - lensW / 2));
      const idx = nearest();
      items.forEach((b, i) => b.toggleAttribute("data-near", i === idx));
      wake();
    };

    const setPressing = (on) => {
      el.classList.toggle("is-pressing", !!on);
      if (on) el.setAttribute("data-pressing", "true");
      else el.removeAttribute("data-pressing");
    };

    const finish = () => {
      clearTimeout(S.timer);
      const wasDown = S.down;
      S.down = false;
      setPressing(false);
      if (!wasDown) return;
      if (!S.held) return;
      S.held = false;
      navRect = null;
      el.classList.remove("is-dragging");
      lens.removeAttribute("data-lifted");
      items.forEach((b) => b.removeAttribute("data-near"));
      const prev = current();
      const i = nearest();
      setCurrent(i);
      ls.target = 1;
      place(false);
      if (i !== prev) emit(i);
    };

    el.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || !e.target.closest(".lg-nav-item")) return;
      try { window.kpFireHaptic?.("light", { x: e.clientX, y: e.clientY, silentAudio: true }); } catch (_) {}
      S.down = true;
      S.id = e.pointerId;
      S.sx = S.cx = e.clientX;
      S.suppress = false;
      setPressing(true);
      clearTimeout(S.timer);
      S.timer = setTimeout(() => {
        S.held = true;
        S.suppress = true;
        el.setPointerCapture?.(S.id);
        navRect = el.getBoundingClientRect();
        el.classList.add("is-dragging");
        lens.setAttribute("data-lifted", "");
        ls.target = 1.28;
        follow(S.cx);
      }, 220);
    });
    el.addEventListener("pointermove", (e) => {
      S.cx = e.clientX;
      if (!S.down) return;
      if (!S.held) {
        if (Math.abs(e.clientX - S.sx) > 8) clearTimeout(S.timer);
        return;
      }
      follow(e.clientX);
    });
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
    /* touch* は pointer 未対応環境向け。状態トグルは冪等なので二重発火しても安全 */
    el.addEventListener(
      "touchstart",
      (e) => {
        if (!e.target.closest?.(".lg-nav-item")) return;
        setPressing(true);
      },
      { passive: true }
    );
    el.addEventListener("touchend", () => setPressing(false), { passive: true });
    el.addEventListener("touchcancel", () => setPressing(false), { passive: true });
    el.addEventListener("contextmenu", (e) => e.preventDefault());

    items.forEach((b, i) => {
      b.addEventListener("click", () => {
        if (S.suppress) {
          S.suppress = false;
          return;
        }
        select(i);
      });
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          select((i + 1) % items.length, true);
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          select((i - 1 + items.length) % items.length, true);
        }
      });
    });

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => place(true)).observe(el);
    }
    place(true);
    return el;
  }

  /* MyBias内の各種ボタンを自動判定してLiquid Glass化するヘルパー */
  function autoBindMyBiasButtons() { /* disabled to protect existing button layout */ }

  function init(root = document) {
    injectStyles();
    root.querySelectorAll(".lg:not(.lg-nav), [data-glass-button]").forEach((el) => attach(el));
    root.querySelectorAll(".lg-nav, [data-glass-nav]").forEach(nav);
    autoBindMyBiasButtons(root);
  }

  function boot() {
    init(document);
    if (typeof MutationObserver !== "undefined" && document.body) {
      const mo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              if (node.matches?.(".lg-nav, [data-glass-nav]")) nav(node);
              else if (node.matches?.(".lg, [data-glass-button]")) attach(node);
              node.querySelectorAll?.(".lg:not(.lg-nav), [data-glass-button]").forEach((el) => attach(el));
              node.querySelectorAll?.(".lg-nav, [data-glass-nav]").forEach(nav);
              autoBindMyBiasButtons(node);
            }
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  global.LiquidGlass = { init, attach, refract, nav, autoBindMyBiasButtons };
  global.MyBiasLiquidGlass = global.LiquidGlass;
})(window);
