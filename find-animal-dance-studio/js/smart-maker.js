/**
 * SmartMakerEngine v2 - Scene-Intelligent Viral Placement Brain
 *
 * Placement Tiers:
 *  1. Optional Google Gemini Vision AI (true semantic scene understanding for any custom image/video)
 *  2. Curated Semantic Surface Maps for built-in studio backdrops (respecting zoom/pan & safe zones)
 *  3. Disciplined Horizontal-Support Geometry Scanner (offline fallback for custom images/videos:
 *     finds flat floors/boats/roofs/ledges, rejects vertical walls/pots/sky/water, keeps characters
 *     upright, normalizes size across all GIF resolutions, and grounds feet accurately).
 */

class SmartMakerEngine {
  constructor() {
    this.scanCanvas = document.createElement('canvas');
    this.scanCtx = this.scanCanvas.getContext('2d', { willReadFrequently: true });
    this.aiCanvas = document.createElement('canvas');
    this.aiCtx = this.aiCanvas.getContext('2d');
    this.lastAnalysis = null;
    this.geminiApiKeyStorageKey = 'ads_gemini_api_key_v1';
    this._activeAbortController = null;
  }

  abortCurrentRequest(isUserCancel = true) {
    if (this._activeAbortController) {
      this._userAborted = !!isUserCancel;
      try { this._activeAbortController.abort(); } catch (e) {}
      this._activeAbortController = null;
    }
  }

  async fetchWithTimeout(url, fetchOpts = {}, timeoutMs = 15000) {
    this.abortCurrentRequest(false);
    this._userAborted = false;
    const controller = new AbortController();
    this._activeAbortController = controller;
    const timer = setTimeout(() => {
      this._userAborted = false;
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
    try {
      return await fetch(url, { ...fetchOpts, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (this._userAborted) {
          throw new Error('Aborted by user');
        }
        throw new Error(`AI Vision request timed out (${Math.round(timeoutMs / 1000)}s)`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (this._activeAbortController === controller) {
        this._activeAbortController = null;
      }
    }
  }

  getSavedApiKey() {
    try {
      return (localStorage.getItem(this.geminiApiKeyStorageKey) || '').trim();
    } catch (e) {
      return '';
    }
  }

  saveApiKey(key) {
    try {
      const clean = (key || '').trim();
      if (clean) localStorage.setItem(this.geminiApiKeyStorageKey, clean);
      else localStorage.removeItem(this.geminiApiKeyStorageKey);
    } catch (e) {}
  }

  /**
   * Computes normalized [0..1] safe-zone rectangles for Title, Subtitle, Timer, and Watermark.
   */
  getExcludedZones(studio) {
    const zones = [];
    const w = studio.canvasWidth || 1080;
    const h = studio.canvasHeight || 1920;
    const scale = w / 1080;

    if (studio.title && studio.title.text && studio.title.text.trim().length > 0) {
      const tx = studio.title.nx ?? 0.5;
      const ty = studio.title.ny ?? 0.11;
      const lines = studio.title.text.split(/\r?\n/).filter(Boolean);
      const lineCount = Math.max(1, lines.length);
      const fontSize = (studio.title.fontSize || 64) * scale;
      const maxChars = Math.max(4, ...lines.map(l => l.length));
      const estTitleW = Math.min(0.92, Math.max(0.45, (maxChars * fontSize * 0.56) / w)) + 0.06;
      const estTitleH = ((fontSize * 1.18 * lineCount) / h) + 0.035;

      let totalTop = ty - estTitleH * 0.5;
      let totalBottom = ty + estTitleH * 0.5;
      let maxHalfW = estTitleW * 0.5;

      if (studio.title.showSubtitle && studio.title.subtitle && studio.title.subtitle.trim().length > 0) {
        const subFontSize = (studio.title.subtitleFontSize || 28) * scale;
        const gap = (studio.title.gap !== undefined ? studio.title.gap : 40) * scale;
        const subCenterY = ty + estTitleH * 0.5 + (gap / h) + (subFontSize * 0.5 / h);
        const subH = (subFontSize * 1.45) / h + 0.02;
        const subW = Math.min(0.92, Math.max(0.42, (studio.title.subtitle.length * subFontSize * 0.52) / w)) + 0.06;
        totalBottom = Math.max(totalBottom, subCenterY + subH * 0.5);
        maxHalfW = Math.max(maxHalfW, subW * 0.5);
      }

      zones.push({
        name: 'title',
        x1: Math.max(0, tx - maxHalfW),
        y1: Math.max(0, totalTop),
        x2: Math.min(1, tx + maxHalfW),
        y2: Math.min(1, totalBottom)
      });
    }

    if (studio.timer && studio.timer.enabled && studio.timer.style && studio.timer.style !== 'none') {
      if (studio.timer.style === 'top_bar') {
        zones.push({ name: 'timer', x1: 0, y1: 0, x2: 1, y2: 0.045 });
      } else if (studio.timer.style === 'bottom_bar') {
        zones.push({ name: 'timer', x1: 0, y1: 0.955, x2: 1, y2: 1 });
      } else {
        const tnx = studio.timer.nx ?? 0.88;
        const tny = studio.timer.ny ?? 0.08;
        const diameter = (studio.timer.size || 130) * scale;
        const isPill = ['digital_badge', 'cyber_pill', 'arcade_retro', 'split_flip'].includes(studio.timer.style);
        const halfW = ((isPill ? diameter * 1.6 : diameter) * 0.5 + 24 * scale) / w;
        const halfH = ((isPill ? diameter * 0.8 : diameter) * 0.5 + 24 * scale) / h;
        zones.push({
          name: 'timer',
          x1: Math.max(0, tnx - halfW),
          y1: Math.max(0, tny - halfH),
          x2: Math.min(1, tnx + halfW),
          y2: Math.min(1, tny + halfH)
        });
      }
    }

    if (studio.watermark && studio.watermark.enabled && studio.watermark.text) {
      const wnx = studio.watermark.nx ?? 0.5;
      const wny = studio.watermark.ny ?? 0.97;
      zones.push({
        name: 'watermark',
        x1: Math.max(0, wnx - 0.22),
        y1: Math.max(0, wny - 0.04),
        x2: Math.min(1, wnx + 0.22),
        y2: Math.min(1, wny + 0.04)
      });
    }

    return zones;
  }

  isInsideZones(nx, ny, radiusX, radiusY, zones) {
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (nx + radiusX > z.x1 && nx - radiusX < z.x2 && ny + radiusY > z.y1 && ny - radiusY < z.y2) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes exact `scale` property for a given character so its visible body width
   * equals `targetWidthRatio * canvasWidth`, normalizing across 200px and 500px GIFs!
   */
  computeNormalizedScale(studio, charId, targetWidthRatio) {
    const gifData = studio.loadedGifs?.get(charId);
    const cw = studio.canvasWidth || 1080;
    const resScale = cw / 1080;
    const baseW = (gifData ? gifData.width : 200) * 0.9 * resScale;
    const bounds = gifData?.contentBounds || { minX: 0.1, minY: 0.1, maxX: 0.9, maxY: 0.92, widthRatio: 0.8, heightRatio: 0.82 };
    const visibleBaseW = Math.max(20, baseW * bounds.widthRatio);
    const desiredVisiblePx = cw * targetWidthRatio;
    return Math.max(0.03, Math.min(3.5, parseFloat((desiredVisiblePx / visibleBaseW).toFixed(3))));
  }

  /**
   * Converts a surface foot coordinate `(footX, footY)` into exact center `(nx, ny)`
   * using the GIF's opaque `contentBounds.maxY` so the character's feet sit flush on the surface.
   */
  footToCenterPos(studio, charId, footX, footY, scale, peekSide = 'none', peekAmount = 1.0) {
    const gifData = studio.loadedGifs?.get(charId);
    const cw = studio.canvasWidth || 1080;
    const ch = studio.canvasHeight || 1920;
    const resScale = cw / 1080;
    const baseH = (gifData ? gifData.height : 200) * 0.9 * resScale;
    const drawH = baseH * scale;
    const bounds = gifData?.contentBounds || { minX: 0.1, minY: 0.1, maxX: 0.9, maxY: 0.92 };

    // Bottom of visible sprite relative to center:
    // Full body: (bounds.maxY - 0.5) * drawH
    // Bottom-peek: (-0.5 + peekAmount) * drawH
    const visibleBottomNorm = (peekSide === 'bottom' && peekAmount < 0.99)
      ? (peekAmount - 0.5)
      : (bounds.maxY - 0.5);

    const ny = footY - (visibleBottomNorm * drawH) / ch;
    return {
      nx: Math.max(0.04, Math.min(0.96, parseFloat(footX.toFixed(4)))),
      ny: Math.max(0.06, Math.min(0.95, parseFloat(ny.toFixed(4))))
    };
  }

  /**
   * Maps a normalized point `(bx, by)` in the original unzoomed background image
   * to the current studio canvas coordinates (accounting for zoom, pan, aspect fit).
   */
  mapPresetPointToCanvas(studio, bx, by) {
    const cw = studio.canvasWidth || 1080;
    const ch = studio.canvasHeight || 1920;
    const media = studio.bg?.isVideo ? studio.bg.video : studio.bg?.img;
    const mediaW = media ? (media.naturalWidth || media.videoWidth || media.width || 768) : 768;
    const mediaH = media ? (media.naturalHeight || media.videoHeight || media.height || 1376) : 1376;

    const mediaRatio = mediaW / mediaH;
    const canvasRatio = cw / ch;
    let baseW, baseH;
    if (mediaRatio > canvasRatio) {
      baseH = ch;
      baseW = ch * mediaRatio;
    } else {
      baseW = cw;
      baseH = cw / mediaRatio;
    }

    const drawW = baseW * (studio.bg.zoom ?? 1.0);
    const drawH = baseH * (studio.bg.zoom ?? 1.0);
    const drawX = (cw - drawW) / 2 + ((studio.bg.panX || 0) * (cw / 1080));
    const drawY = (ch - drawH) / 2 + ((studio.bg.panY || 0) * (ch / 1920));

    return {
      nx: (drawX + bx * drawW) / cw,
      ny: (drawY + by * drawH) / ch
    };
  }

  /**
   * Hand-verified semantic surface spots for the 3 built-in scene presets.
   * Coordinates `(fx, fy)` mark the exact FOOT/SURFACE contact point on real objects!
   */
  getBuiltinPresetSpots(presetId) {
    const maps = {
      rustic_water_village: [
        // Hero Foreground Boats & Lower Boardwalk
        { fx: 0.45, fy: 0.85, tier: 'hero', wPct: 0.19, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Inside foreground wooden boat' },
        { fx: 0.74, fy: 0.90, tier: 'hero', wPct: 0.16, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Inside right foreground boat' },
        { fx: 0.13, fy: 0.78, tier: 'hero', wPct: 0.15, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Lower left boardwalk' },
        // Midground Walkways, Boats & Docks
        { fx: 0.44, fy: 0.55, tier: 'mid', wPct: 0.068, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Curved boardwalk path' },
        { fx: 0.40, fy: 0.62, tier: 'mid', wPct: 0.075, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Boardwalk middle deck' },
        { fx: 0.70, fy: 0.61, tier: 'mid', wPct: 0.072, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Middle rowboat deck' },
        { fx: 0.91, fy: 0.49, tier: 'mid', wPct: 0.065, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Right wooden dock' },
        { fx: 0.21, fy: 0.36, tier: 'mid', wPct: 0.068, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Upstairs porch floor' },
        { fx: 0.34, fy: 0.67, tier: 'mid', wPct: 0.078, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Boardwalk near railing' },
        { fx: 0.20, fy: 0.83, tier: 'mid', wPct: 0.062, rot: 0, peek: 'bottom', amt: 0.70, flip: false, label: 'Peeking from hanging basket' },
        { fx: 0.92, fy: 0.75, tier: 'mid', wPct: 0.075, rot: 6, peek: 'none', amt: 1.0, flip: true, label: 'Lower right roof edge' },
        // Hidden Micro Spots (Roofs, Distant Boats, Balconies, Ledges)
        { fx: 0.10, fy: 0.40, tier: 'hidden', wPct: 0.042, rot: 5, peek: 'none', amt: 1.0, flip: false, label: 'Left corrugated awning' },
        { fx: 0.32, fy: 0.28, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.72, flip: true, label: 'Upper balcony ledge' },
        { fx: 0.43, fy: 0.26, tier: 'hidden', wPct: 0.034, rot: 4, peek: 'none', amt: 1.0, flip: false, label: 'Mid-left hut roof' },
        { fx: 0.56, fy: 0.24, tier: 'hidden', wPct: 0.032, rot: 0, peek: 'bottom', amt: 0.75, flip: true, label: 'Center thatch roof ridge' },
        { fx: 0.68, fy: 0.21, tier: 'hidden', wPct: 0.028, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Distant stilt roof' },
        { fx: 0.85, fy: 0.26, tier: 'hidden', wPct: 0.035, rot: -4, peek: 'none', amt: 1.0, flip: true, label: 'Right hut roof' },
        { fx: 0.62, fy: 0.46, tier: 'hidden', wPct: 0.034, rot: 0, peek: 'bottom', amt: 0.72, flip: false, label: 'Far river boat' },
        { fx: 0.74, fy: 0.48, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.74, flip: true, label: 'Mid-far cargo boat' },
        { fx: 0.84, fy: 0.55, tier: 'hidden', wPct: 0.040, rot: 0, peek: 'bottom', amt: 0.74, flip: false, label: 'Right canal boat' },
        { fx: 0.69, fy: 0.42, tier: 'hidden', wPct: 0.029, rot: 0, peek: 'bottom', amt: 0.70, flip: false, label: 'Far-end boat' },
        { fx: 0.96, fy: 0.86, tier: 'hidden', wPct: 0.042, rot: 0, peek: 'bottom', amt: 0.72, flip: true, label: 'Right dock basket' },
        { fx: 0.23, fy: 0.52, tier: 'hidden', wPct: 0.042, rot: 0, peek: 'bottom', amt: 0.72, flip: false, label: 'Market bench' },
        { fx: 0.52, fy: 0.81, tier: 'hidden', wPct: 0.045, rot: 0, peek: 'bottom', amt: 0.68, flip: true, label: 'Inside foreground basket' },
        { fx: 0.89, fy: 0.36, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.74, flip: true, label: 'Right porch railing' }
      ],
      cozy_cat_room: [
        // Hero Foreground Rug & Armchair
        { fx: 0.52, fy: 0.88, tier: 'hero', wPct: 0.19, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Foreground Persian rug' },
        { fx: 0.24, fy: 0.66, tier: 'hero', wPct: 0.15, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Velvet armchair cushion' },
        // Midground Furniture, Cat Tree & Tables
        { fx: 0.18, fy: 0.74, tier: 'mid', wPct: 0.075, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Coffee table top' },
        { fx: 0.87, fy: 0.66, tier: 'mid', wPct: 0.072, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Cat tree lower platform' },
        { fx: 0.88, fy: 0.52, tier: 'mid', wPct: 0.068, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Cat tree mid perch' },
        { fx: 0.70, fy: 0.62, tier: 'mid', wPct: 0.070, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Leather chair seat' },
        { fx: 0.42, fy: 0.58, tier: 'mid', wPct: 0.065, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Wooden ladder step' },
        { fx: 0.30, fy: 0.88, tier: 'mid', wPct: 0.065, rot: 0, peek: 'bottom', amt: 0.68, flip: false, label: 'Peeking from yarn basket' },
        { fx: 0.50, fy: 0.76, tier: 'mid', wPct: 0.065, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Stacked books on floor' },
        // Hidden Micro Spots (Shelves, Clock, Window Sill, Cat Tree Top)
        { fx: 0.80, fy: 0.35, tier: 'hidden', wPct: 0.044, rot: 0, peek: 'bottom', amt: 0.75, flip: true, label: 'Cat tree top bowl' },
        { fx: 0.71, fy: 0.52, tier: 'hidden', wPct: 0.040, rot: 0, peek: 'bottom', amt: 0.74, flip: false, label: 'Window sill ledge' },
        { fx: 0.27, fy: 0.33, tier: 'hidden', wPct: 0.038, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Top of grandfather clock' },
        { fx: 0.14, fy: 0.28, tier: 'hidden', wPct: 0.034, rot: 0, peek: 'bottom', amt: 0.74, flip: false, label: 'Upper left bookshelf' },
        { fx: 0.12, fy: 0.46, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.76, flip: false, label: 'Middle bookshelf' },
        { fx: 0.46, fy: 0.32, tier: 'hidden', wPct: 0.034, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Loft bottle shelf' },
        { fx: 0.66, fy: 0.32, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.70, flip: true, label: 'Behind fern plant pot' },
        { fx: 0.72, fy: 0.69, tier: 'hidden', wPct: 0.040, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Right book stack' },
        { fx: 0.89, fy: 0.76, tier: 'hidden', wPct: 0.038, rot: 0, peek: 'bottom', amt: 0.72, flip: true, label: 'Inside cat cubby hole' },
        { fx: 0.56, fy: 0.45, tier: 'hidden', wPct: 0.035, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Center shelf ledge' },
        { fx: 0.22, fy: 0.19, tier: 'hidden', wPct: 0.032, rot: 0, peek: 'bottom', amt: 0.74, flip: false, label: 'High bookshelf top' }
      ],
      asian_street_market: [
        // Hero Foreground Alley
        { fx: 0.46, fy: 0.88, tier: 'hero', wPct: 0.18, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Alley stone walkway' },
        { fx: 0.22, fy: 0.89, tier: 'hero', wPct: 0.14, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Left foreground pavement' },
        // Midground Stalls, Crates, Baskets
        { fx: 0.84, fy: 0.78, tier: 'mid', wPct: 0.075, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Right bin lid' },
        { fx: 0.08, fy: 0.72, tier: 'mid', wPct: 0.072, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Left wooden counter' },
        { fx: 0.21, fy: 0.78, tier: 'mid', wPct: 0.065, rot: 0, peek: 'bottom', amt: 0.68, flip: false, label: 'Inside bicycle basket' },
        { fx: 0.80, fy: 0.64, tier: 'mid', wPct: 0.064, rot: 0, peek: 'bottom', amt: 0.74, flip: true, label: 'Takoyaki stall counter' },
        { fx: 0.16, fy: 0.68, tier: 'mid', wPct: 0.068, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Yellow milk crates' },
        { fx: 0.21, fy: 0.59, tier: 'mid', wPct: 0.060, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Ramen dining ledge' },
        // Hidden Micro Spots (Signs, Eaves, Scooter, Ledges)
        { fx: 0.21, fy: 0.34, tier: 'hidden', wPct: 0.040, rot: -6, peek: 'bottom', amt: 0.76, flip: false, label: 'Top of Ramen sign' },
        { fx: 0.80, fy: 0.31, tier: 'hidden', wPct: 0.040, rot: 6, peek: 'bottom', amt: 0.76, flip: true, label: 'Top of Takoyaki sign' },
        { fx: 0.51, fy: 0.36, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'Green neon gate top' },
        { fx: 0.33, fy: 0.35, tier: 'hidden', wPct: 0.035, rot: 0, peek: 'none', amt: 1.0, flip: false, label: 'AC unit ledge' },
        { fx: 0.67, fy: 0.67, tier: 'hidden', wPct: 0.038, rot: 0, peek: 'bottom', amt: 0.74, flip: true, label: 'Parked scooter seat' },
        { fx: 0.96, fy: 0.55, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Vending machine top' },
        { fx: 0.15, fy: 0.23, tier: 'hidden', wPct: 0.036, rot: 5, peek: 'none', amt: 1.0, flip: false, label: 'Left wooden roof eave' },
        { fx: 0.84, fy: 0.21, tier: 'hidden', wPct: 0.036, rot: -5, peek: 'none', amt: 1.0, flip: true, label: 'Right wooden roof eave' },
        { fx: 0.37, fy: 0.62, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'bottom', amt: 0.72, flip: false, label: 'Stack of white crates' },
        { fx: 0.47, fy: 0.66, tier: 'hidden', wPct: 0.036, rot: 0, peek: 'none', amt: 1.0, flip: true, label: 'Mid-alley cobblestones' }
      ]
    };
    return maps[presetId] || null;
  }

  /**
   * Tier 1: True Semantic Placement via Vision AI (supports Google Gemini OR Groq Vision).
   * Auto-detects key type: `gsk_...` -> Groq Llama-4 Scout Vision; otherwise -> Gemini Flash Vision.
   */
  async generateWithGeminiVision(studio, opts, apiKey) {
    const cw = studio.canvasWidth || 1080;
    const ch = studio.canvasHeight || 1920;
    const maxDim = 768;
    const ratio = cw / ch;
    const aiW = ratio >= 1 ? maxDim : Math.max(240, Math.round(maxDim * ratio));
    const aiH = ratio >= 1 ? Math.max(240, Math.round(maxDim / ratio)) : maxDim;

    this.aiCanvas.width = aiW;
    this.aiCanvas.height = aiH;
    this.aiCtx.clearRect(0, 0, aiW, aiH);
    studio.renderBackground(this.aiCtx, aiW, aiH);

    const dataUrl = this.aiCanvas.toDataURL('image/jpeg', 0.84);
    const base64Data = (dataUrl.split(',')[1] || '').trim();
    if (!base64Data || base64Data.length < 100) {
      throw new Error('Could not capture background frame for AI scan.');
    }
    const reportProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const excludedZones = this.getExcludedZones(studio);
    const zoneDesc = excludedZones.map(z =>
      `${z.name}: x=${z.x1.toFixed(2)}..${z.x2.toFixed(2)}, y=${z.y1.toFixed(2)}..${z.y2.toFixed(2)}`
    ).join('; ');

    const count = opts.count;
    const heroTarget = (count >= 16 && opts.preset !== 'extreme_camo') ? 2 : 1;
    const midTarget = Math.max(1, Math.round(count * 0.32));
    const hiddenTarget = Math.max(0, count - heroTarget - midTarget);

    const prompt = `You are an expert art director for viral "Find the Hidden Dancing Ducks" Reels/Shorts.
Look carefully at this ${studio.aspectRatio} scene image (${aiW}x${aiH}, normalized x: 0.0..1.0 left-to-right, y: 0.0..1.0 top-to-bottom).
I need EXACTLY ${count} placement spots where animated characters will stand or peek naturally in this scene.

CRITICAL PLACEMENT RULES (Follow strictly):
1. EVERY spot (fx, fy) MUST be the character's FOOT / BASE contact point resting ON TOP OF a real horizontal surface or inside a real open container/ledge visible in the image (e.g. inside a wooden boat, on a boardwalk/path/grass/floor, on a tree branch/roof ridge/treehouse deck, on a balcony/railing, on a stair step/ladder rung, on a wagon/table/shelf, inside a hanging bucket rim).
2. NEVER place any character floating in empty sky or open air, on open water, on a person's face/head/body, pasted sideways on a vertical wall/pillar/post, or glued onto the middle of a round clay pot/jar!
3. AVOID these HUD safe zones completely: ${zoneDesc || 'top 0.00..0.20 (title area)'}.
4. Keep margins: fx between 0.06 and 0.94; fy between 0.16 and 0.92.
5. Spread spots evenly across the whole image with ZERO overlapping boxes.
6. Size & Depth Pyramid (${count} total):
   - ${heroTarget} "hero" spot(s) in the lower foreground (fy ~0.72..0.90) on solid ground/grass/boat/path: wPct between 0.15 and 0.20, peek "none", rot 0.
   - ${midTarget} "mid" spots in midground (fy ~0.35..0.72) on decks/branches/walkways/tables/ledges/buckets: wPct between 0.055 and 0.085.
   - ${hiddenTarget} "hidden" spots tucked into distant roofs, upper branches, shelves, far boats, railings, grass flowers: wPct between 0.026 and 0.046.
7. Rotation "rot": Keep 0 for 90% of spots! Only use -6 to +6 on gently sloped roofs/branches. NEVER tilt sideways!
8. Peeking: Only use peek="bottom" (amt between 0.66 and 0.80) when a character's feet are genuinely tucked behind a boat rim, bucket rim, roof ridge, shelf, or railing. Otherwise peek="none", amt=1.0.

Return ONLY valid JSON array of ${count} objects, no markdown fences, matching this exact schema:
[{"fx":0.45,"fy":0.85,"tier":"hero","wPct":0.18,"rot":0,"peek":"none","amt":1.0,"flip":false,"label":"On grass near wagon"}]`;

    const parseSpots = (rawText) => {
      const cleaned = (rawText || '').replace(/```json\s*/gi, '').replace(/```/g, '').trim();
      let parsed = null;
      try {
        parsed = JSON.parse(cleaned);
      } catch (e) {
        const firstBracket = cleaned.indexOf('[');
        const lastBracket = cleaned.lastIndexOf(']');
        if (firstBracket !== -1 && lastBracket > firstBracket) {
          parsed = JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
        } else {
          throw e;
        }
      }
      if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
        const firstArr = Object.values(parsed).find(v => Array.isArray(v));
        if (firstArr) parsed = firstArr;
      }
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('Vision returned empty spot list');
      return parsed.slice(0, count).map(item => ({
        fx: Math.max(0.05, Math.min(0.95, Number(item.fx) || 0.5)),
        fy: Math.max(0.14, Math.min(0.93, Number(item.fy) || 0.6)),
        tier: ['hero', 'mid', 'hidden'].includes(item.tier) ? item.tier : 'mid',
        wPct: Math.max(0.024, Math.min(0.22, Number(item.wPct) || 0.06)),
        rot: opts.enableAngleTilt ? Math.max(-8, Math.min(8, Math.round(Number(item.rot) || 0))) : 0,
        peek: (opts.enableHalfBody && item.peek === 'bottom') ? 'bottom' : 'none',
        amt: (opts.enableHalfBody && item.peek === 'bottom') ? Math.max(0.62, Math.min(0.84, Number(item.amt) || 0.72)) : 1.0,
        flip: !!item.flip,
        label: item.label || 'AI Vision spot'
      }));
    };

    const cleanKey = (apiKey || '').replace(/^["'\s]+|["'\s]+$/g, '');
    const extractApiError = (errBody, fallbackStatus) => {
      try {
        const parsed = JSON.parse(errBody);
        return parsed?.error?.message || parsed?.message || `HTTP ${fallbackStatus}`;
      } catch (e) {
        return (errBody || `HTTP ${fallbackStatus}`).replace(/\s+/g, ' ').slice(0, 220);
      }
    };

    // Auto-route Groq keys (`gsk_...`) to Groq Vision
    if (cleanKey.startsWith('gsk_')) {
      const groqModels = ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct', 'llama-3.2-90b-vision-preview'];
      let lastErr = null;
      for (const model of groqModels) {
        try {
          reportProgress(`Scanning scene via ${model.split('/').pop()}...`);
          const res = await this.fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${cleanKey}`
            },
            body: JSON.stringify({
              model,
              temperature: 0.3,
              max_tokens: 3072,
              messages: [{
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: dataUrl } }
                ]
              }]
            })
          }, 15000);
          if (!res.ok) {
            const errBody = await res.text();
            const msg = extractApiError(errBody, res.status);
            const e = new Error(`Groq (${model}): ${msg}`);
            if (res.status === 401 || res.status === 403) throw e;
            lastErr = e;
            continue;
          }
          const payload = await res.json();
          const rawText = payload?.choices?.[0]?.message?.content || '';
          return { spots: parseSpots(rawText), mode: `groq_vision (${model})` };
        } catch (err) {
          lastErr = err;
          console.warn('Groq Vision attempt notice:', model, err);
          if (/401|403|invalid/i.test(err.message)) break;
        }
      }
      throw lastErr || new Error('Groq Vision failed');
    }

    const candidateModels = ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-1.5-flash'];
    let lastError = null;
    let triedDynamicDiscovery = false;

    const callGeminiModel = async (model) => {
      reportProgress(`Scanning scene via ${model}...`);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
      const genConfig = {
        temperature: 0.35,
        maxOutputTokens: 4096
      };
      // Disable slow multi-second reasoning on 2.5 thinking models so Vision returns in ~1-3s
      if (model.includes('2.5')) {
        genConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      let response = await this.fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/jpeg', data: base64Data } }
            ]
          }],
          generationConfig: genConfig
        })
      }, 15000);

      // Retry without thinkingConfig if a variant rejects thinkingBudget: 0
      if (!response.ok && response.status === 400 && genConfig.thinkingConfig) {
        const previewErr = await response.text();
        if (/thinking/i.test(previewErr)) {
          delete genConfig.thinkingConfig;
          response = await this.fetchWithTimeout(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: 'image/jpeg', data: base64Data } }
                ]
              }],
              generationConfig: genConfig
            })
          }, 15000);
        } else {
          const msg = extractApiError(previewErr, response.status);
          const err = new Error(`Gemini (${model}): ${msg}`);
          err.status = response.status;
          throw err;
        }
      }

      if (!response.ok) {
        const errBody = await response.text();
        const msg = extractApiError(errBody, response.status);
        const err = new Error(`Gemini (${model}): ${msg}`);
        err.status = response.status;
        throw err;
      }

      const payload = await response.json();
      const cand = payload?.candidates?.[0];
      if (!cand) {
        const blockReason = payload?.promptFeedback?.blockReason;
        throw new Error(blockReason ? `Gemini blocked image (${blockReason})` : 'Gemini returned no candidates');
      }
      const parts = cand?.content?.parts || [];
      const rawText = parts
        .filter(p => !p.thought && typeof p.text === 'string')
        .map(p => p.text)
        .join('\n')
        .trim();
      if (!rawText) {
        throw new Error(`Gemini (${model}) returned empty text (finishReason: ${cand.finishReason || 'unknown'})`);
      }
      return { spots: parseSpots(rawText), mode: `gemini_vision (${model})` };
    };

    for (let idx = 0; idx < candidateModels.length; idx++) {
      const model = candidateModels[idx];
      try {
        return await callGeminiModel(model);
      } catch (err) {
        lastError = err;
        console.warn('Gemini Vision attempt notice:', model, err);
        const isAuthError = err.status === 400 && /API key|API_KEY|invalid/i.test(err.message);
        if (isAuthError || err.status === 401 || err.status === 403) {
          throw err;
        }
        // If 404 model not found, dynamically discover available Flash models on this key once
        if (err.status === 404 && !triedDynamicDiscovery) {
          triedDynamicDiscovery = true;
          try {
            const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`);
            if (listRes.ok) {
              const listJson = await listRes.json();
              const available = (listJson.models || [])
                .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
                .map(m => (m.name || '').replace(/^models\//, ''))
                .filter(name => /gemini.*flash/i.test(name) && !candidateModels.includes(name));
              if (available.length > 0) candidateModels.push(...available.slice(0, 3));
            }
          } catch (e) {}
        }
      }
    }

    throw lastError || new Error('Gemini Vision failed');
  }

  /**
   * Quick 1-click key verification for Section 5 ("Test Key" button).
   */
  async testVisionApiKey(rawKey) {
    const cleanKey = (rawKey || '').replace(/^["'\s]+|["'\s]+$/g, '');
    if (!cleanKey) return { ok: false, message: 'Please paste a Gemini or Groq API key first.' };

    if (cleanKey.startsWith('gsk_')) {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { 'Authorization': `Bearer ${cleanKey}` }
      });
      if (!res.ok) {
        const txt = await res.text();
        let msg = `HTTP ${res.status}`;
        try { msg = JSON.parse(txt)?.error?.message || msg; } catch (e) {}
        return { ok: false, message: `Groq key error: ${msg}` };
      }
      return { ok: true, provider: 'Groq Vision', message: 'Groq Vision key verified & active!' };
    }

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`);
    if (!res.ok) {
      const txt = await res.text();
      let msg = `HTTP ${res.status}`;
      try { msg = JSON.parse(txt)?.error?.message || msg; } catch (e) {}
      return { ok: false, message: `Gemini key error: ${msg}` };
    }
    const json = await res.json();
    const flashModels = (json.models || [])
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent') && /gemini.*flash/i.test(m.name || ''))
      .map(m => (m.name || '').replace(/^models\//, ''));
    return {
      ok: true,
      provider: 'Gemini Vision',
      model: flashModels[0] || 'gemini-flash',
      message: `Gemini key valid! Ready (${flashModels[0] || 'Vision model'})`
    };
  }

  /**
   * Tier 3: Disciplined Horizontal-Support Geometry Scanner (Offline fallback for custom images/videos).
   * Looks specifically for horizontal ledges/floors/roofs with clean space above and rejects
   * vertical walls, round jars/clutter, open sky, and reflective water channels.
   */
  analyzeBackground(studio) {
    const cw = studio.canvasWidth || 1080;
    const ch = studio.canvasHeight || 1920;
    const maxDim = 360;
    const ratio = cw / ch;
    const scanW = ratio >= 1 ? maxDim : Math.max(120, Math.round(maxDim * ratio));
    const scanH = ratio >= 1 ? Math.max(120, Math.round(maxDim / ratio)) : maxDim;

    this.scanCanvas.width = scanW;
    this.scanCanvas.height = scanH;
    const ctx = this.scanCtx;
    ctx.clearRect(0, 0, scanW, scanH);
    studio.renderBackground(ctx, scanW, scanH);

    let imgData;
    try {
      imgData = ctx.getImageData(0, 0, scanW, scanH);
    } catch (e) {
      return this.buildFallbackAnalysis(studio, scanW, scanH);
    }

    const data = imgData.data;
    const totalPixels = scanW * scanH;
    const luma = new Float32Array(totalPixels);
    const sat = new Float32Array(totalPixels);
    const blueBias = new Float32Array(totalPixels);

    for (let i = 0; i < totalPixels; i++) {
      const p = i * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      sat[i] = maxC > 0 ? (maxC - minC) / maxC : 0;
      blueBias[i] = b - 0.5 * (r + g);
    }

    const absGx = new Float32Array(totalPixels);
    const absGy = new Float32Array(totalPixels);
    const edgeMag = new Float32Array(totalPixels);
    const rawGx = new Float32Array(totalPixels);
    const rawGy = new Float32Array(totalPixels);

    for (let y = 1; y < scanH - 1; y++) {
      const rowOffset = y * scanW;
      for (let x = 1; x < scanW - 1; x++) {
        const idx = rowOffset + x;
        const tl = luma[idx - scanW - 1], tc = luma[idx - scanW], tr = luma[idx - scanW + 1];
        const ml = luma[idx - 1], mr = luma[idx + 1];
        const bl = luma[idx + scanW - 1], bc = luma[idx + scanW], br = luma[idx + scanW + 1];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        rawGx[idx] = gx;
        rawGy[idx] = gy;
        absGx[idx] = Math.abs(gx);
        absGy[idx] = Math.abs(gy);
        edgeMag[idx] = Math.min(1, Math.hypot(gx, gy) / 360);
      }
    }

    const stride = 5;
    const cols = Math.floor((scanW - 16) / stride);
    const rows = Math.floor((scanH - 16) / stride);
    const cells = [];
    const excludedZones = this.getExcludedZones(studio);

    // Note: Here (fx, fy) represents the FOOT CONTACT LINE of a standing character!
    for (let r = 0; r < rows; r++) {
      const footPy = 10 + r * stride;
      const fy = footPy / scanH;
      for (let c = 0; c < cols; c++) {
        const footPx = 8 + c * stride;
        const fx = footPx / scanW;

        // 1. Sample Wide Horizontal Support Strip (footPx - 8 .. footPx + 8)
        let fHoriz = 0, fVert = 0, fLuma = 0, fCount = 0;
        let sumGx = 0, sumGy = 0;
        let aboveR = 0, aboveG = 0, aboveB = 0, aboveN = 0;
        let belowR = 0, belowG = 0, belowB = 0, belowN = 0;
        let belowSatSum = 0, belowLumaSum = 0, belowLumaSqSum = 0;
        for (let yy = Math.max(1, footPy - 1); yy <= Math.min(scanH - 2, footPy + 7); yy++) {
          const rOff = yy * scanW;
          for (let xx = Math.max(1, footPx - 8); xx <= Math.min(scanW - 2, footPx + 8); xx++) {
            const idx = rOff + xx;
            fHoriz += absGy[idx];
            fVert += absGx[idx];
            fLuma += luma[idx];
            sumGx += rawGx[idx];
            sumGy += rawGy[idx];
            fCount++;
            const p = idx * 4;
            if (yy >= footPy + 1) {
              belowR += data[p]; belowG += data[p + 1]; belowB += data[p + 2];
              belowSatSum += sat[idx];
              belowLumaSum += luma[idx];
              belowLumaSqSum += luma[idx] * luma[idx];
              belowN++;
            }
          }
        }
        const meanHoriz = fHoriz / (fCount * 220);
        const meanVert = fVert / (fCount * 220);
        const footLuma = (fLuma / fCount) / 255;
        const belowMeanRaw = belowN > 0 ? (belowLumaSum / belowN) : (footLuma * 255);
        const belowAvgLuma = belowMeanRaw / 255;
        const belowStd = belowN > 0 ? Math.sqrt(Math.max(0, (belowLumaSqSum / belowN) - belowMeanRaw * belowMeanRaw)) / 55 : 0.25;
        const belowAvgSat = belowN > 0 ? (belowSatSum / belowN) : 0.3;

        // Connected Horizontal Ledge Run-Length: count contiguous horizontal-edge pixels along footPy +- 1
        let ledgeRun = 0;
        for (let dir = -1; dir <= 1; dir += 2) {
          for (let step = 1; step <= 11; step++) {
            const sx = footPx + dir * step;
            if (sx < 1 || sx >= scanW - 1) break;
            let hit = false;
            for (let dy = -1; dy <= 2; dy++) {
              const sy = footPy + dy;
              if (sy < 1 || sy >= scanH - 1) continue;
              const sIdx = sy * scanW + sx;
              if (absGy[sIdx] > 28 && absGy[sIdx] >= absGx[sIdx] * 0.85) {
                hit = true;
                break;
              }
            }
            if (hit) ledgeRun++;
            else break;
          }
        }
        const ledgeContinuity = Math.min(1, ledgeRun / 16);

        // 2. Sample Body Space ABOVE feet (y from footPy-14 to footPy-2)
        let bEdge = 0, bVert = 0, bHoriz = 0, bLuma = 0, bLumaSq = 0, bBlue = 0, bSkin = 0, bCount = 0;
        let bodyR = 0, bodyG = 0, bodyB = 0;
        for (let yy = Math.max(1, footPy - 14); yy <= Math.max(2, footPy - 2); yy++) {
          const rOff = yy * scanW;
          for (let xx = Math.max(1, footPx - 5); xx <= Math.min(scanW - 2, footPx + 5); xx++) {
            const idx = rOff + xx;
            const l = luma[idx];
            const p = idx * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            bodyR += r; bodyG += g; bodyB += b;
            if (yy >= footPy - 6) {
              aboveR += r; aboveG += g; aboveB += b; aboveN++;
            }
            // Cartoon warm skin / bright face highlight heuristic (to avoid sitting on faces/arms)
            if (r > 165 && g > 105 && g < r - 12 && b > 65 && b < g - 8) {
              bSkin++;
            }
            bEdge += edgeMag[idx];
            bVert += absGx[idx];
            bHoriz += absGy[idx];
            bLuma += l;
            bLumaSq += l * l;
            bBlue += blueBias[idx];
            bCount++;
          }
        }
        const bodyEdge = bEdge / bCount;
        const bodyVert = bVert / (bCount * 220);
        const bodyHoriz = bHoriz / (bCount * 220);
        const bodyMeanLuma = bLuma / bCount;
        const bodyStd = Math.sqrt(Math.max(0, (bLumaSq / bCount) - bodyMeanLuma * bodyMeanLuma)) / 55;
        const bodyBlue = bBlue / bCount;
        const skinRatio = bSkin / bCount;
        const bgAvgR = Math.round(bodyR / bCount);
        const bgAvgG = Math.round(bodyG / bCount);
        const bgAvgB = Math.round(bodyB / bCount);

        // True RGB contrast boundary across the horizontal ledge (real floor/roof vs flat air)
        let colorBoundary = 0;
        if (aboveN > 0 && belowN > 0) {
          const dR = (aboveR / aboveN) - (belowR / belowN);
          const dG = (aboveG / aboveN) - (belowG / belowN);
          const dB = (aboveB / aboveN) - (belowB / belowN);
          colorBoundary = Math.min(1, Math.hypot(dR, dG, dB) / 110);
        }

        const isVerticalStructure = (meanVert > meanHoriz * 1.02 && meanVert > 0.14) || (bodyVert > bodyHoriz * 1.2 && bodyVert > 0.16);
        const isSky = (fy < 0.50 && bodyStd < 0.20 && bodyEdge < 0.10 && (bodyBlue > 4 || bodyMeanLuma > 165)) ||
                      (bodyStd < 0.08 && meanHoriz < 0.08 && meanVert < 0.08);
        const waveRepeat = bodyHoriz / Math.max(0.05, meanHoriz);
        // Reject sunlit water glare, reflective river ripples, and smooth liquid surface below feet
        const isBrightGlareBelow = belowAvgLuma > 0.64 && belowAvgSat < 0.25 && bodyStd < 0.30;
        const isSmoothWaterBelow = fy > 0.48 && belowStd < 0.14 && belowAvgLuma > 0.34 && meanVert < 0.16;
        const isWaterLike = (fy > 0.38 && bodyHoriz > bodyVert * 1.32 && footLuma > 0.38 && (bodyStd < 0.24 || waveRepeat > 0.70)) ||
                            (fy > 0.48 && isBrightGlareBelow) ||
                            isSmoothWaterBelow;
        const hasSkinFigure = skinRatio > 0.22;

        const gradMag = Math.hypot(sumGx, sumGy);
        const coherence = gradMag / Math.max(1, fHoriz + fVert);
        let roofTilt = 0;
        if (coherence > 0.62 && meanHoriz > meanVert * 1.18) {
          let ang = Math.atan2(sumGy, sumGx) * (180 / Math.PI) - 90;
          while (ang > 90) ang -= 180;
          while (ang < -90) ang += 180;
          if (Math.abs(ang) <= 10) roofTilt = Math.round(ang * 0.5);
        }

        const surfaceSupport = Math.min(1.6, meanHoriz * 1.7 + ledgeContinuity * 0.95 + colorBoundary * 0.85) - Math.min(1.0, meanVert * 1.15);
        const cleanBodyBonus = Math.max(0, 1.0 - bodyEdge * 2.3) - (hasSkinFigure ? 1.2 : 0);

        cells.push({
          fx,
          fy,
          luma: footLuma,
          bgAvgR,
          bgAvgG,
          bgAvgB,
          ledgeContinuity,
          surfaceSupport,
          cleanBodyBonus,
          colorBoundary,
          bodyStd: Math.min(1, bodyStd),
          meanHoriz: Math.min(1, meanHoriz),
          roofTilt,
          isVerticalStructure,
          isSky,
          isWaterLike,
          hasSkinFigure
        });
      }
    }

    this.lastAnalysis = { scanW, scanH, cells, excludedZones, aspect: ch / cw };
    return this.lastAnalysis;
  }

  buildFallbackAnalysis(studio, scanW, scanH) {
    const cells = [];
    const excludedZones = this.getExcludedZones(studio);
    for (let r = 0; r < 24; r++) {
      const fy = 0.22 + (r / 23) * 0.68;
      for (let c = 0; c < 16; c++) {
        const fx = 0.08 + (c / 15) * 0.84;
        cells.push({
          fx, fy, luma: 0.5, surfaceSupport: 0.6, cleanBodyBonus: 0.7,
          bodyStd: 0.35, meanHoriz: 0.3, roofTilt: 0,
          isVerticalStructure: false, isSky: fy < 0.25, isWaterLike: false
        });
      }
    }
    return { scanW, scanH, cells, excludedZones, aspect: (studio.canvasHeight || 1920) / (studio.canvasWidth || 1080) };
  }

  /**
   * Main Smart Maker Entry Point:
   *  1. Uses Gemini Vision AI if user provided a free Gemini API key (unless forceOffline is true).
   *  2. Uses Curated Semantic Anchor Map if on one of the built-in scene presets (and no custom image/video).
   *  3. Falls back to the rewritten Horizontal-Support Geometry Scanner for custom offline images/videos.
   */
  async generateSmartLayout(studio, rawOptions = {}) {
    const opts = {
      count: Math.max(1, Math.min(60, parseInt(rawOptions.count, 10) || 15)),
      preset: rawOptions.preset || 'viral_reels',
      enableHalfBody: rawOptions.enableHalfBody !== false,
      enableAngleTilt: rawOptions.enableAngleTilt !== false,
      enableCamoBlend: rawOptions.enableCamoBlend !== false,
      enablePathCluster: rawOptions.enablePathCluster !== false,
      mixCharacters: !!rawOptions.mixCharacters,
      avoidEdges: rawOptions.avoidEdges !== false,
      onProgress: typeof rawOptions.onProgress === 'function' ? rawOptions.onProgress : null,
      apiKey: (rawOptions.apiKey !== undefined ? rawOptions.apiKey : this.getSavedApiKey()).trim(),
      characterPool: Array.isArray(rawOptions.characterPool) && rawOptions.characterPool.length > 0
        ? rawOptions.characterPool
        : [studio.activeCharType || 'shuba_duck']
    };

    let semanticSpots = null;
    let engineUsed = 'offline_geometry';

    // 1. Try Gemini Vision AI if API key is provided
    if (opts.apiKey && !rawOptions.forceOffline) {
      const aiRes = await this.generateWithGeminiVision(studio, opts, opts.apiKey);
      semanticSpots = aiRes.spots;
      engineUsed = aiRes.mode;
    }

    // 2. Check Curated Semantic Spot Map for built-in scene presets (zero-API instant perfection!)
    if (!semanticSpots && !studio.bg?.isVideo && studio.bg?.presetId) {
      const presetSpots = this.getBuiltinPresetSpots(studio.bg.presetId);
      if (presetSpots && presetSpots.length > 0) {
        semanticSpots = presetSpots.map(sp => {
          const mapped = this.mapPresetPointToCanvas(studio, sp.fx, sp.fy);
          return { ...sp, fx: mapped.nx, fy: mapped.ny };
        });
        engineUsed = `semantic_preset (${studio.bg.presetId})`;
      }
    }

    // Build final animal objects from semanticSpots (if AI/preset) OR clean offline geometry
    if (semanticSpots && semanticSpots.length > 0) {
      return this.materializeFromSemanticSpots(studio, semanticSpots, opts, engineUsed);
    }

    return this.generateFromCleanGeometry(studio, opts);
  }

  materializeFromSemanticSpots(studio, rawSpots, opts, engineUsed) {
    const excludedZones = this.getExcludedZones(studio);
    const aspect = (studio.canvasHeight || 1920) / (studio.canvasWidth || 1080);
    const count = opts.count;

    // Filter spots inside canvas & outside HUD safe zones
    const valid = rawSpots.filter(sp =>
      sp.fx >= 0.04 && sp.fx <= 0.96 &&
      sp.fy >= 0.14 && sp.fy <= 0.94 &&
      !this.isInsideZones(sp.fx, sp.fy - (sp.wPct * 0.45), sp.wPct * 0.45, sp.wPct * 0.45 / aspect, excludedZones)
    );

    const heroes = valid.filter(s => s.tier === 'hero');
    const mids = valid.filter(s => s.tier === 'mid');
    const hiddens = valid.filter(s => s.tier === 'hidden');

    const shuffle = (arr) => {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };

    const targetHeroes = opts.preset === 'extreme_camo' ? 1 : (count >= 12 ? Math.min(2, heroes.length) : 1);
    const targetMids = Math.min(mids.length, Math.max(1, Math.round(count * (opts.preset === 'balanced_classic' ? 0.40 : 0.32))));

    const ordered = [
      ...shuffle(heroes).slice(0, targetHeroes),
      ...shuffle(mids).slice(0, targetMids),
      ...shuffle(hiddens)
    ];
    // Top up if count exceeds curated spots by adding remaining valid spots or clean geometry spots
    const remainingPool = shuffle(valid.filter(v => !ordered.includes(v)));
    while (ordered.length < count && remainingPool.length > 0) {
      ordered.push(remainingPool.shift());
    }

    const placed = [];
    const pickChar = (idx) => (!opts.mixCharacters || opts.characterPool.length <= 1)
      ? opts.characterPool[0]
      : opts.characterPool[idx % opts.characterPool.length];

    const sizeMult = opts.preset === 'extreme_camo' ? 0.78
      : opts.preset === 'balanced_classic' ? 1.15
      : 1.0;

    for (let i = 0; i < Math.min(count, ordered.length); i++) {
      const sp = ordered[i];
      const charId = pickChar(i);
      const wPct = Math.max(0.025, Math.min(0.22, sp.wPct * (sp.tier === 'hero' ? 1.0 : sizeMult)));
      const scale = this.computeNormalizedScale(studio, charId, wPct);

      let peekSide = 'none';
      let peekAmount = 1.0;
      if (opts.enableHalfBody && sp.tier !== 'hero') {
        if (sp.peek === 'bottom') {
          peekSide = 'bottom';
          peekAmount = sp.amt || 0.72;
        } else if (opts.preset === 'peek_pro' && sp.tier === 'hidden' && Math.random() < 0.55) {
          peekSide = 'bottom';
          peekAmount = parseFloat((0.68 + Math.random() * 0.12).toFixed(2));
        }
      }

      const pos = this.footToCenterPos(studio, charId, sp.fx, sp.fy, scale, peekSide, peekAmount);

      let opacity = 1.0;
      if (opts.enableCamoBlend && sp.tier === 'hidden') {
        opacity = parseFloat((opts.preset === 'extreme_camo' ? (0.76 + Math.random() * 0.16) : (0.86 + Math.random() * 0.14)).toFixed(2));
      }

      const rot = opts.enableAngleTilt ? Math.max(-8, Math.min(8, sp.rot || 0)) : 0;

      placed.push({
        id: `animal_${Date.now()}_${i}_${Math.random().toString(36).substr(2, 4)}`,
        index: i + 1,
        charId,
        nx: pos.nx,
        ny: pos.ny,
        scale,
        rotation: rot,
        flipX: !!sp.flip,
        opacity,
        peekSide,
        peekAmount,
        peekFeather: true,
        contactShadow: 0, // Clean look matching cartoon GIFs (no double shadow bar)
        spotLabel: sp.label || '',
        baseWidth: 100,
        baseHeight: 100
      });
    }

    // If user requested more than curated spots, fill remainder with clean geometry scanner
    if (placed.length < count) {
      const extra = this.generateFromCleanGeometry(studio, {
        ...opts,
        count: count - placed.length
      }, placed);
      placed.push(...extra.animals);
    }

    placed.sort((a, b) => a.ny - b.ny);
    placed.forEach((a, idx) => { a.index = idx + 1; });

    return {
      animals: placed,
      engineUsed,
      stats: {
        total: placed.length,
        heroCount: Math.min(targetHeroes, placed.length),
        midCount: targetMids,
        hiddenCount: Math.max(0, placed.length - targetHeroes - targetMids),
        peekingCount: placed.filter(a => a.peekSide !== 'none').length,
        tiltedCount: placed.filter(a => a.rotation !== 0).length
      }
    };
  }

  generateFromCleanGeometry(studio, opts, preExisting = []) {
    const analysis = this.analyzeBackground(studio);
    const { cells, excludedZones, aspect } = analysis;
    const count = opts.count;
    const cw = studio.canvasWidth || 1080;
    const ch = studio.canvasHeight || 1920;

    // 1 hero for <=15, max 2 widely separated heroes for >=16
    const heroCount = preExisting.length > 0 ? 0 : (count >= 16 && opts.preset !== 'extreme_camo' ? 2 : 1);
    const midCount = preExisting.length > 0 ? Math.round(count * 0.35) : Math.max(1, Math.round(count * 0.30));
    const hiddenCount = Math.max(0, count - heroCount - midCount);

    const tierPlan = [];
    for (let i = 0; i < heroCount; i++) tierPlan.push('hero');
    for (let i = 0; i < midCount; i++) tierPlan.push('mid');
    for (let i = 0; i < hiddenCount; i++) tierPlan.push('hidden');

    const widthProfiles = {
      viral_reels:      { hero: [0.16, 0.20], mid: [0.060, 0.082], hidden: [0.028, 0.045] },
      balanced_classic: { hero: [0.16, 0.21], mid: [0.072, 0.100], hidden: [0.040, 0.060] },
      extreme_camo:     { hero: [0.14, 0.17], mid: [0.048, 0.068], hidden: [0.024, 0.036] },
      peek_pro:         { hero: [0.15, 0.19], mid: [0.058, 0.080], hidden: [0.030, 0.048] }
    };
    const wRanges = widthProfiles[opts.preset] || widthProfiles.viral_reels;

    // Track exact rendered bounding boxes so two characters NEVER overlap or pile up
    const getBoxForAnimal = (a) => {
      const gifData = studio.loadedGifs?.get(a.charId);
      const resScale = cw / 1080;
      const baseW = (gifData ? gifData.width : 200) * 0.9 * resScale;
      const baseH = (gifData ? gifData.height : 200) * 0.9 * resScale;
      const bounds = gifData?.contentBounds || { minX: 0.1, minY: 0.1, maxX: 0.9, maxY: 0.92, widthRatio: 0.8, heightRatio: 0.82 };
      const visW = (baseW * a.scale * bounds.widthRatio) / cw;
      const visH = (baseH * a.scale * bounds.heightRatio) / ch;
      return {
        x1: a.nx - visW * 0.5,
        y1: a.ny - visH * 0.5,
        x2: a.nx + visW * 0.5,
        y2: a.ny + visH * 0.5,
        cx: a.nx,
        cy: a.ny,
        w: visW,
        h: visH
      };
    };

    const placed = [...preExisting];
    const placedBoxes = placed.map(getBoxForAnimal);
    const newAnimals = [];

    // 3x4 spatial sector occupancy counter to spread ducks cleanly across Left/Center/Right & Top/Mid/Bottom
    const sectorHits = Array.from({ length: 4 }, () => [0, 0, 0]);
    const getSector = (x, y) => [
      Math.max(0, Math.min(2, Math.floor(x * 3))),
      Math.max(0, Math.min(3, Math.floor(y * 4)))
    ];
    for (const b of placedBoxes) {
      const [sc, sr] = getSector(b.cx, b.cy);
      sectorHits[sr][sc]++;
    }

    const pickChar = (idx) => (!opts.mixCharacters || opts.characterPool.length <= 1)
      ? opts.characterPool[0]
      : opts.characterPool[idx % opts.characterPool.length];

    const pickSpot = (tier, charId, wPct) => {
      const scale = this.computeNormalizedScale(studio, charId, wPct);
      const gifData = studio.loadedGifs?.get(charId);
      const resScale = cw / 1080;
      const baseH = (gifData ? gifData.height : 200) * 0.9 * resScale;
      const bounds = gifData?.contentBounds || { minX: 0.1, minY: 0.1, maxX: 0.9, maxY: 0.92, widthRatio: 0.8, heightRatio: 0.82 };
      const visH = (baseH * scale * bounds.heightRatio) / ch;
      const marginX = Math.max(0.06, wPct * 0.65);
      const padX = Math.max(0.025, wPct * 0.25);
      const padY = Math.max(0.018, visH * 0.22);
      const candidates = [];

      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (c.isSky || c.isWaterLike || c.hasSkinFigure) continue;
        if (c.fx < marginX || c.fx > 1 - marginX) continue;
        if (c.fy < 0.18 || c.fy > 0.93) continue;

        const centerPos = this.footToCenterPos(studio, charId, c.fx, c.fy, scale, 'none', 1.0);
        const box = {
          x1: centerPos.nx - wPct * 0.5,
          y1: centerPos.ny - visH * 0.5,
          x2: centerPos.nx + wPct * 0.5,
          y2: centerPos.ny + visH * 0.5,
          cx: centerPos.nx,
          cy: centerPos.ny
        };

        if (box.y1 < 0.08) continue;
        if (this.isInsideZones(box.cx, box.cy, wPct * 0.52, visH * 0.52, excludedZones)) continue;

        let score = 0;
        const gifDom = gifData?.dominantColor || { r: 235, g: 235, b: 235 };
        const colorDiff = (c.bgAvgR !== undefined)
          ? Math.min(1, Math.hypot(c.bgAvgR - gifDom.r, c.bgAvgG - gifDom.g, c.bgAvgB - gifDom.b) / 380)
          : 0.45;

        if (tier === 'hero') {
          if (c.fy < 0.72 || c.fy > 0.92 || c.isVerticalStructure) continue;
          // If a hero already exists, keep second hero on the opposite side (>= 0.42 away)
          const hasCloseHero = placedBoxes.some(pb => pb.w >= 0.12 && Math.abs(pb.cx - box.cx) < 0.42);
          if (hasCloseHero) continue;
          // Hero wants high GIF-to-background contrast + continuous horizontal support
          score = c.surfaceSupport * 2.1 + c.cleanBodyBonus * 2.4 + (c.ledgeContinuity || 0) * 1.3 + colorDiff * 1.8 + (c.fy - 0.72) * 1.5;
        } else if (tier === 'mid') {
          if (c.fy < 0.34 || c.fy > 0.78 || c.isVerticalStructure) continue;
          if (c.surfaceSupport < 0.22 && c.colorBoundary < 0.22) continue;
          if ((c.ledgeContinuity || 0.3) < 0.18 && c.colorBoundary < 0.25) continue;
          score = c.surfaceSupport * 2.3 + c.cleanBodyBonus * 1.7 + (c.ledgeContinuity || 0) * 1.4 + c.colorBoundary * 1.4 + colorDiff * 0.9;
        } else {
          if (c.fy < 0.18 || c.fy > 0.90) continue;
          if (c.isVerticalStructure && c.surfaceSupport < 0.30) continue;
          if (c.meanHoriz < 0.12 && c.colorBoundary < 0.18) continue;
          // Hidden wants readable contrast (avoid completely washed-out invisible spots) + real ledge
          const readableBonus = (colorDiff >= 0.18 && colorDiff <= 0.75) ? 0.8 : -0.3;
          score = c.surfaceSupport * 2.2 + c.cleanBodyBonus * 1.4 + (c.ledgeContinuity || 0) * 1.2 + c.colorBoundary * 1.3 + readableBonus + (c.fy < 0.55 ? 0.5 : 0.1);
        }

        // Strict full bounding-box non-overlap check against ALL placed boxes
        let overlaps = false;
        let minEdgeGap = Infinity;
        for (let j = 0; j < placedBoxes.length; j++) {
          const ob = placedBoxes[j];
          const overlapX = !(box.x2 + padX < ob.x1 || box.x1 - padX > ob.x2);
          const overlapY = !(box.y2 + padY < ob.y1 || box.y1 - padY > ob.y2);
          if (overlapX && overlapY) {
            overlaps = true;
            break;
          }
          const dist = Math.hypot(box.cx - ob.cx, (box.cy - ob.cy) * aspect);
          if (dist < minEdgeGap) minEdgeGap = dist;
        }
        if (overlaps) continue;

        // Spatial diversity bonus: strongly prefer under-populated sectors & well-spaced spots
        const [sc, sr] = getSector(box.cx, box.cy);
        score -= sectorHits[sr][sc] * 1.35;
        if (placedBoxes.length > 0) {
          score += Math.min(0.28, minEdgeGap) * 1.8;
        }
        score += Math.random() * 0.35;

        candidates.push({ c, score, box, scale });
      }

      if (candidates.length === 0) return null;
      candidates.sort((a, b) => b.score - a.score);
      const topK = Math.min(4, candidates.length);
      return candidates[Math.floor(Math.random() * topK)];
    };

    for (let i = 0; i < tierPlan.length; i++) {
      const tier = tierPlan[i];
      const charId = pickChar(i);
      const [minW, maxW] = wRanges[tier];
      const wPct = minW + Math.random() * (maxW - minW);

      let pick = pickSpot(tier, charId, wPct) || pickSpot('hidden', charId, Math.min(0.045, wPct * 0.8));
      let chosen, scale;
      if (pick) {
        chosen = pick.c;
        scale = pick.scale;
      } else {
        scale = this.computeNormalizedScale(studio, charId, wPct);
        chosen = { fx: 0.15 + Math.random() * 0.70, fy: 0.35 + Math.random() * 0.50, meanHoriz: 0.25, roofTilt: 0 };
      }

      let peekSide = 'none';
      let peekAmount = 1.0;
      const peekProb = opts.preset === 'peek_pro' ? 0.52 : (opts.preset === 'extreme_camo' ? 0.36 : 0.22);
      if (opts.enableHalfBody && tier !== 'hero' && (chosen.meanHoriz || 0) > 0.26 && Math.random() < peekProb) {
        peekSide = 'bottom';
        peekAmount = parseFloat((0.68 + Math.random() * 0.14).toFixed(2));
      }

      const rot = (opts.enableAngleTilt && tier !== 'hero') ? (chosen.roofTilt || 0) : 0;
      let opacity = 1.0;
      if (opts.enableCamoBlend && tier === 'hidden') {
        opacity = parseFloat((opts.preset === 'extreme_camo' ? (0.76 + Math.random() * 0.16) : (0.86 + Math.random() * 0.14)).toFixed(2));
      }

      const pos = this.footToCenterPos(studio, charId, chosen.fx, chosen.fy, scale, peekSide, peekAmount);
      // Smart inward facing: characters near right edge face inward (flipX=true), near left face right (flipX=false)
      const smartFlip = tier === 'hero'
        ? (pos.nx > 0.62)
        : (pos.nx > 0.66 ? true : (pos.nx < 0.34 ? false : Math.random() < 0.45));

      const animal = {
        id: `animal_${Date.now()}_${i}_${Math.random().toString(36).substr(2, 4)}`,
        index: placed.length + 1,
        charId,
        nx: pos.nx,
        ny: pos.ny,
        scale,
        rotation: rot,
        flipX: smartFlip,
        opacity,
        peekSide,
        peekAmount,
        peekFeather: true,
        contactShadow: 0,
        baseWidth: 100,
        baseHeight: 100
      };

      const box = getBoxForAnimal(animal);
      const [sc, sr] = getSector(box.cx, box.cy);
      sectorHits[sr][sc]++;
      placedBoxes.push(box);
      placed.push(animal);
      newAnimals.push(animal);
    }

    if (preExisting.length === 0) {
      newAnimals.sort((a, b) => a.ny - b.ny);
      newAnimals.forEach((a, idx) => { a.index = idx + 1; });
    }

    return {
      animals: newAnimals,
      engineUsed: 'offline_geometry',
      stats: {
        total: newAnimals.length,
        heroCount,
        midCount,
        hiddenCount,
        peekingCount: newAnimals.filter(a => a.peekSide !== 'none').length,
        tiltedCount: newAnimals.filter(a => a.rotation !== 0).length
      }
    };
  }

  /**
   * Smart-relocates ONE selected animal onto a fresh clean surface spot without touching others.
   */
  relocateSingleAnimal(studio, targetAnimal) {
    if (!targetAnimal) return null;
    const others = (studio.animals || []).filter(a => a.id !== targetAnimal.id);
    const gifData = studio.loadedGifs?.get(targetAnimal.charId);
    const cw = studio.canvasWidth || 1080;
    const resScale = cw / 1080;
    const baseW = (gifData ? gifData.width : 200) * 0.9 * resScale;
    const bounds = gifData?.contentBounds || { widthRatio: 0.8 };
    const curWPct = Math.max(0.028, Math.min(0.20, (baseW * targetAnimal.scale * bounds.widthRatio) / cw));

    const res = this.generateFromCleanGeometry(studio, {
      count: 1,
      preset: curWPct > 0.12 ? 'balanced_classic' : 'viral_reels',
      enableHalfBody: targetAnimal.peekSide !== 'none',
      enableAngleTilt: true,
      enableCamoBlend: (targetAnimal.opacity ?? 1) < 0.98,
      mixCharacters: false,
      characterPool: [targetAnimal.charId]
    }, others);

    return res?.animals?.[0] || null;
  }
}

window.smartMaker = new SmartMakerEngine();
