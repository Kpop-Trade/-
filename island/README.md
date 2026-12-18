# MyBias Liquid Glass Islands

Minimal Vite + React + TypeScript islands for:

1. Bottom navigation (`GlassTabs`) → `#liquid-nav-root`
2. Slide to Confirm → `#liquid-confirm-root` / `window.mountLiquidConfirm(...)`

## Scripts

```bash
npm ci
npm run build
```

Output: `dist/liquid-island.js` + `dist/liquid-island.css` (loaded from the root `index.html`).

## Window bridge

- `window.mountLiquidNav()`
- `window.mountLiquidConfirm(options | host, options?)`
- `window.setLiquidNavTab(tabName)`
- `window.setLiquidConfirmDisabled(boolean)`
- `window.resetLiquidConfirm()`
- `window.completeLiquidConfirm()`
