# NEXUS Live Animation Assets

Place your custom transparent animation assets here to override the built-in SVG mascot automatically:

- `skydive-idle.gif` (or `skydive-idle.webp`) — calm floating animation for `IDLE` state.
- `skydive-active.gif` (or `skydive-active.webp`) — stronger glow/active animation for `LISTENING`, `THINKING`, `SPEAKING`, `OBSERVING`, `EXECUTING`.

## Recommended format & specs
- **Format:** Animated WebP (smaller size, full 8-bit alpha transparency) or GIF (transparent background).
- **Resolution:** `256×256` px (square 1:1, clean margins around the mascot for glow effects).
- **Loop:** Seamless infinite loop.
- **Fallback:** If no asset file is placed here, the built-in blue multi-petal SVG mascot with continuous CSS animations is rendered automatically.
