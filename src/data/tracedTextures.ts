// Raw archival traces live in public/assets/textures. The ordinary build loads
// them only when used; Vite embeds them for the portable single-file export.
declare const __TRACE_TEXTURE_URLS__: Record<string, string> | undefined;
const urls = typeof __TRACE_TEXTURE_URLS__ !== 'undefined' ? __TRACE_TEXTURE_URLS__ : {
  VECTOR_BORDER: './assets/textures/vector-border.svg',
  ANALOG_PAPER: './assets/textures/analog-paper.svg',
  PAGE_21_PAPER: './assets/textures/page-21-paper.svg',
  PAGE_22_COVER: './assets/textures/page-22-cover.svg',
};
export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
export const VECTOR_BORDER_DATA_URI = urls.VECTOR_BORDER;
export const ANALOG_PAPER_DATA_URI = urls.ANALOG_PAPER;
export const PAGE_21_PAPER_DATA_URI = urls.PAGE_21_PAPER;
export const PAGE_22_COVER_DATA_URI = urls.PAGE_22_COVER;
