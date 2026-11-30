import { JointId } from '../types/rig';

export interface PaletteResolveInput {
  darkMode: boolean;
  greyscaleMode: boolean;
  isModelActive: boolean;
  isModelHovered: boolean;
  hoveredJointId: JointId | null;
  selectedJointId: JointId;
  isFaceplateActive: boolean;
  isFaceplateChargingOrShooting: boolean;
  hasFireball: boolean;
  activeLaserSide: 'R' | 'L' | 'both' | null;
  pencilMode: boolean;
  isPoseActive: boolean;
  colorActivationProgress?: number;
}

export interface ResolvedMannequinPalette {
  bodyStops: [string, string, string];
  bodyHoverStrokeHex: string;
  bodyBaseOutlineHex: string | null;
  bodyBaseOutlineWidth: number;
  thumbBaseHex: string;
  backFillHex: string;
  jointFillHex: string;
  jointRingHex: string;
  jointIKFillHex: string;
  jointIKRingHex: string;
  jointFKFillHex: string;
  jointFKRingHex: string;
  jointOuterStrokeHex: string | null;
  jointPinFillHex: string;
  jointPinRingHex: string;
  jointSwivelAccentHex: string;
  strainCrimsonHex: string;
  faceplateStops: [string, string, string];
  faceplateIsFullSat: boolean;
  faceplateRimHex: string | null;
  faceplateBackGlowHex: string;
  faceplateSpotlightFillHex: string;
  faceplateSpotlightStrokeHex: string;
  fingertipRFullSat: boolean;
  fingertipLFullSat: boolean;
  fingertipRCapHex: string;
  fingertipRRingHex: string;
  fingertipLCapHex: string;
  fingertipLRingHex: string;
  stageBgHex: string;
  coverBgHex: string;
  inkRgb: string;
  groundHex: string;
  groundHoverHex: string;
  groundAirborneHex: string;
  vignetteHex: string;
  activeJointHighlightHex: string;
  canvasFilterCss: string;
  colorActivationProgress: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0,
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToHsl(hex: string): [number, number, number] {
  const [rRaw, gRaw, bRaw] = hexToRgb(hex);
  const r = rRaw / 255;
  const g = gRaw / 255;
  const b = bRaw / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    default:
      h = (r - g) / d + 4;
      break;
  }
  h /= 6;
  return [h, s, l];
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 1) + 1) % 1;
  const sat = clamp01(s);
  const light = clamp01(l);
  if (sat === 0) {
    const gray = Math.round(light * 255);
    return rgbToHex(gray, gray, gray);
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const r = hue2rgb(p, q, hue + 1 / 3) * 255;
  const g = hue2rgb(p, q, hue) * 255;
  const b = hue2rgb(p, q, hue - 1 / 3) * 255;
  return rgbToHex(r, g, b);
}

/**
 * Preserves perceived luminance while dialing chroma down by `saturationKeep` (0 = pure grey, 1 = original).
 */
export function desaturateHex(hex: string, saturationKeep: number): string {
  const keep = clamp01(saturationKeep);
  if (keep >= 0.999) return hex.toUpperCase();
  const [h, s, l] = hexToHsl(hex);
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const mixedL = l * keep + lum * (1 - keep);
  return hslToHex(h, s * keep, mixedL);
}

export function measureSaturation(hex: string): number {
  return hexToHsl(hex)[1];
}

export function blendHexColors(fromHex: string, toHex: string, ratio: number): string {
  const t = clamp01(ratio);
  if (t <= 0) return fromHex;
  if (t >= 1) return toHex;
  const [r1, g1, b1] = hexToRgb(fromHex);
  const [r2, g2, b2] = hexToRgb(toHex);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

const DARK_BODY_STOPS: [string, string, string] = ['#BBF7D0', '#86EFAC', '#4ADE80'];
// Slightly lighter end-stop in color mode so the silhouette stays crisp without crushing to black
const LIGHT_BODY_STOPS: [string, string, string] = ['#4E1B66', '#3B1152', '#2E0A42'];

const PURPLE_FACEPLATE_STOPS: [string, string, string] = ['#F3E8FF', '#A855F7', '#6B21A8'];
const PURPLE_FACEPLATE_LIGHT_GS_STOPS: [string, string, string] = ['#F5F3FF', '#C084FC', '#7E22CE'];
const PURPLE_FACEPLATE_DARK_GS_STOPS: [string, string, string] = ['#E9D5FF', '#9333EA', '#3B0764'];
const GREEN_FACEPLATE_STOPS: [string, string, string] = ['#4ADE80', '#16A34A', '#15803D'];

const FINGERTIP_R_IDS = new Set<JointId>(['fingerTipR', 'fingerR', 'thumbTipR', 'thumbR']);
const FINGERTIP_L_IDS = new Set<JointId>(['fingerTipL', 'fingerL', 'thumbTipL', 'thumbL']);

export function resolveMannequinPalette(
  input: PaletteResolveInput
): ResolvedMannequinPalette {
  const {
    darkMode,
    greyscaleMode,
    isModelActive,
    isModelHovered,
    hoveredJointId,
    selectedJointId,
    isFaceplateActive,
    isFaceplateChargingOrShooting,
    hasFireball,
    activeLaserSide,
    pencilMode,
    isPoseActive,
    colorActivationProgress,
  } = input;

  // 1. Base mode tokens (Dark Mode uses high-contrast light green body + plum joints + purple faceplate)
  const rawBodyStops: [string, string, string] = darkMode
    ? [...DARK_BODY_STOPS]
    : [...LIGHT_BODY_STOPS];
  const rawBodyOutlineHex = darkMode ? '#052E16' : null;
  const rawThumbHex = darkMode ? '#2DD4BF' : '#532564';
  const rawBackFillHex = darkMode ? '#14532D' : '#143828';

  // Dark Mode joints use saturated plum-violet with pale lilac halo rings for sharp separation
  // against the light-green limbs.
  const rawJointFillHex = darkMode ? '#7E22CE' : '#16A34A';
  const rawJointRingHex = darkMode ? '#F3E8FF' : '#22C55E';
  const rawJointPinFillHex = darkMode ? '#F59E0B' : '#F59E0B';
  const rawJointPinRingHex = darkMode ? '#FDE68A' : '#D97706';
  const rawJointSwivelAccentHex = darkMode ? '#E9D5FF' : '#0D9488';
  const rawStrainCrimsonHex = darkMode ? '#FB7185' : '#9F1239';

  // Faceplate is ALWAYS purple in greyscale mode, and purple in dark mode.
  const rawFaceplateStops: [string, string, string] =
    greyscaleMode || darkMode ? [...PURPLE_FACEPLATE_STOPS] : [...GREEN_FACEPLATE_STOPS];

  const rawGroundHex = darkMode ? '#86EFAC' : '#14532D';
  const rawGroundHoverHex = darkMode ? '#DCFCE7' : '#22C55E';
  const rawGroundAirborneHex = darkMode ? '#FB7185' : '#9F1239';

  // Active highlight determinations
  const faceplateFullSat =
    isFaceplateActive ||
    isFaceplateChargingOrShooting ||
    hasFireball ||
    hoveredJointId === 'lip' ||
    (isPoseActive && selectedJointId === 'lip');

  const isTipHoverR = hoveredJointId !== null && FINGERTIP_R_IDS.has(hoveredJointId);
  const isTipHoverL = hoveredJointId !== null && FINGERTIP_L_IDS.has(hoveredJointId);
  const isTipSelectedActiveR = isPoseActive && FINGERTIP_R_IDS.has(selectedJointId);
  const isTipSelectedActiveL = isPoseActive && FINGERTIP_L_IDS.has(selectedJointId);

  const fingertipRFullSat =
    activeLaserSide === 'R' ||
    activeLaserSide === 'both' ||
    isTipHoverR ||
    isTipSelectedActiveR ||
    (pencilMode && (isModelActive || isModelHovered));
  const fingertipLFullSat =
    activeLaserSide === 'L' ||
    activeLaserSide === 'both' ||
    isTipHoverL ||
    isTipSelectedActiveL ||
    (pencilMode && (isModelActive || isModelHovered));

  // Left-side (R) fingertip accent: purple when pencil/greyscale or dark contrast, emerald otherwise
  const rawTipRCap = pencilMode ? '#A855F7' : darkMode ? '#C084FC' : '#22C55E';
  const rawTipRRing = pencilMode ? '#22C55E' : darkMode ? '#F3E8FF' : '#86EFAC';
  // Right-side (L) fingertip accent: complementary green when pencil, purple/green otherwise
  const rawTipLCap = pencilMode ? '#22C55E' : darkMode ? '#C084FC' : '#22C55E';
  const rawTipLRing = pencilMode ? '#A855F7' : darkMode ? '#F3E8FF' : '#86EFAC';

  const derivedActivation = clamp01(
    colorActivationProgress ??
      Math.max(
        isFaceplateChargingOrShooting || hasFireball ? 1 : isFaceplateActive ? 0.85 : 0,
        activeLaserSide !== null ? 1 : 0
      )
  );

  if (!greyscaleMode) {
    // In Color Mode: lasers & face cannon stay 100% saturated, while canvas & menu
    // desaturate and brighten slightly toward a lighter desaturated end state as activation occurs.
    const baselineStageBg = darkMode ? '#141118' : '#F3F2EE';
    const activeStageBg = darkMode ? '#242328' : '#FAF9F7';
    const baselineCoverBg = darkMode ? '#16131A' : '#DCDBD6';
    const activeCoverBg = darkMode ? '#27262B' : '#EAE9E6';
    const baselineVignette = darkMode ? '#141118' : '#26232B';
    const activeVignette = darkMode ? '#232227' : '#3C3B40';

    const stageBgHex = blendHexColors(baselineStageBg, activeStageBg, derivedActivation);
    const coverBgHex = blendHexColors(baselineCoverBg, activeCoverBg, derivedActivation);
    const vignetteHex = blendHexColors(baselineVignette, activeVignette, derivedActivation);
    const inkRgb = darkMode ? '224, 221, 229' : '38, 32, 42';

    const canvasSaturate = Number((0.46 - 0.34 * derivedActivation).toFixed(2));
    const canvasBrightness = Number((1.04 + 0.08 * derivedActivation).toFixed(2));
    const canvasFilterCss = `saturate(${canvasSaturate}) brightness(${canvasBrightness})`;

    return {
      bodyStops: rawBodyStops,
      bodyHoverStrokeHex: darkMode ? '#F3E8FF' : '#22C55E',
      bodyBaseOutlineHex: rawBodyOutlineHex,
      bodyBaseOutlineWidth: darkMode ? 1.15 : 0,
      thumbBaseHex: rawThumbHex,
      backFillHex: rawBackFillHex,
      jointFillHex: rawJointFillHex,
      jointRingHex: rawJointRingHex,
      jointIKFillHex: '#9333EA', // Distinct rich purple for IK joints
      jointIKRingHex: '#C084FC', // Light lilac purple ring
      jointFKFillHex: darkMode ? '#22C55E' : '#16A34A', // Distinct green for FK joints
      jointFKRingHex: darkMode ? '#86EFAC' : '#22C55E', // Crisp green ring
      jointOuterStrokeHex: null,
      jointPinFillHex: rawJointPinFillHex,
      jointPinRingHex: rawJointPinRingHex,
      jointSwivelAccentHex: rawJointSwivelAccentHex,
      strainCrimsonHex: rawStrainCrimsonHex,
      faceplateStops: rawFaceplateStops,
      faceplateIsFullSat: true,
      faceplateRimHex: null,
      faceplateBackGlowHex: darkMode ? '#4ADE80' : '#8B5CF6',
      faceplateSpotlightFillHex: darkMode ? '#9333EA' : '#16A34A',
      faceplateSpotlightStrokeHex: darkMode ? '#C084FC' : '#22C55E',
      fingertipRFullSat,
      fingertipLFullSat,
      fingertipRCapHex: rawTipRCap,
      fingertipRRingHex: rawTipRRing,
      fingertipLCapHex: rawTipLCap,
      fingertipLRingHex: rawTipLRing,
      stageBgHex,
      coverBgHex,
      inkRgb,
      groundHex: desaturateHex(rawGroundHex, 0.88),
      groundHoverHex: rawGroundHoverHex,
      groundAirborneHex: rawGroundAirborneHex,
      vignetteHex,
      activeJointHighlightHex: darkMode ? '#D8B4FE' : '#22C55E',
      canvasFilterCss,
      colorActivationProgress: derivedActivation,
    };
  }

  // 2. Greyscale Mode selective saturation + high-contrast joints & purple faceplate:
  // - Canvas & menus are strictly greyscale (0% chroma on paper/cover/border/grid)
  // - Figure body stays vaguely saturated (~14% chroma) so it looks almost greyscale
  // - Joints have strong luminance contrast against the silhouette and stay somewhat saturated (~62%) when model is active/hovered
  // - Faceplate stays PURPLE with crisp contrast: muted purple idle -> 100% full saturation when active
  // - Fingertips activate to 100% full saturation when active/hovered/laser/pencil
  const bodySat = 0.14;
  const modelEngaged = isModelActive || isModelHovered;
  const jointSat = modelEngaged ? 0.64 : 0.16;
  const activeJointHighlightSat = modelEngaged ? 0.78 : 0.24;
  const faceplateSat = faceplateFullSat ? 1.0 : 0.22;
  const tipRSat = fingertipRFullSat ? 1.0 : 0.16;
  const tipLSat = fingertipLFullSat ? 1.0 : 0.16;
  const groundSat = modelEngaged ? 0.28 : 0.0;

  // High-contrast luminance targets for joints in greyscale:
  // Light mode has dark charcoal body (L ~ 0.15) -> bright luminous joints (L ~ 0.84) + dark crisp outer stroke
  // Dark mode has pale silver body (L ~ 0.78) -> deep dark high-contrast joints (L ~ 0.20) + white crisp outer stroke
  const gsJointBase = darkMode ? '#3B0764' : '#A7F3D0';
  const gsJointRingBase = darkMode ? '#1E1B24' : '#ECFDF5';
  const gsJointOuterStroke = darkMode ? '#FAFAFA' : '#09090B';

  const gsFaceplateSource = darkMode
    ? PURPLE_FACEPLATE_DARK_GS_STOPS
    : PURPLE_FACEPLATE_LIGHT_GS_STOPS;

  const gsFaceplateRimHex = faceplateFullSat
    ? darkMode
      ? '#18181B'
      : '#FAF5FF'
    : darkMode
    ? '#18181B'
    : '#E4E4E7';

  return {
    bodyStops: [
      desaturateHex(rawBodyStops[0], bodySat),
      desaturateHex(rawBodyStops[1], bodySat),
      desaturateHex(rawBodyStops[2], bodySat),
    ],
    bodyHoverStrokeHex: desaturateHex(darkMode ? '#18181B' : '#DCFCE7', modelEngaged ? 0.64 : 0.22),
    bodyBaseOutlineHex: rawBodyOutlineHex ? desaturateHex(rawBodyOutlineHex, bodySat) : null,
    bodyBaseOutlineWidth: darkMode ? 1.25 : 0,
    thumbBaseHex: desaturateHex(rawThumbHex, bodySat),
    backFillHex: desaturateHex(rawBackFillHex, bodySat),
    jointFillHex: desaturateHex(gsJointBase, jointSat),
    jointRingHex: desaturateHex(gsJointRingBase, jointSat),
    jointIKFillHex: desaturateHex('#9333EA', modelEngaged ? 0.88 : 0.32),
    jointIKRingHex: desaturateHex('#C084FC', modelEngaged ? 0.88 : 0.32),
    jointFKFillHex: desaturateHex(darkMode ? '#22C55E' : '#16A34A', modelEngaged ? 0.65 : 0.22),
    jointFKRingHex: desaturateHex(darkMode ? '#86EFAC' : '#22C55E', modelEngaged ? 0.65 : 0.22),
    jointOuterStrokeHex: gsJointOuterStroke,
    jointPinFillHex: desaturateHex(rawJointPinFillHex, jointSat),
    jointPinRingHex: desaturateHex(rawJointPinRingHex, jointSat),
    jointSwivelAccentHex: desaturateHex(darkMode ? '#1F1233' : '#D1FAE5', jointSat),
    strainCrimsonHex: desaturateHex(rawStrainCrimsonHex, modelEngaged ? 0.72 : 0.22),
    faceplateStops: [
      desaturateHex(gsFaceplateSource[0], faceplateSat),
      desaturateHex(gsFaceplateSource[1], faceplateSat),
      desaturateHex(gsFaceplateSource[2], faceplateSat),
    ],
    faceplateIsFullSat: faceplateFullSat,
    faceplateRimHex: gsFaceplateRimHex,
    faceplateBackGlowHex: desaturateHex('#9333EA', faceplateSat),
    faceplateSpotlightFillHex: desaturateHex('#9333EA', faceplateSat),
    faceplateSpotlightStrokeHex: desaturateHex('#C084FC', faceplateSat),
    fingertipRFullSat,
    fingertipLFullSat,
    fingertipRCapHex: desaturateHex(rawTipRCap, tipRSat),
    fingertipRRingHex: desaturateHex(rawTipRRing, tipRSat),
    fingertipLCapHex: desaturateHex(rawTipLCap, tipLSat),
    fingertipLRingHex: desaturateHex(rawTipLRing, tipLSat),
    stageBgHex: darkMode ? '#0E0E0E' : '#ECECEC',
    coverBgHex: darkMode ? '#0E0E0E' : '#CACACA',
    inkRgb: darkMode ? '222, 222, 222' : '26, 26, 26',
    groundHex: desaturateHex(rawGroundHex, groundSat),
    groundHoverHex: desaturateHex(rawGroundHoverHex, 0.56),
    groundAirborneHex: desaturateHex(rawGroundAirborneHex, 0.56),
    vignetteHex: darkMode ? '#0E0E0E' : '#181818',
    activeJointHighlightHex: desaturateHex(
      darkMode ? '#D8B4FE' : '#4ADE80',
      activeJointHighlightSat
    ),
    canvasFilterCss: 'grayscale(1) contrast(1.04)',
    colorActivationProgress: 0,
  };
}
