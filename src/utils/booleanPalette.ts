import definitions from '../data/booleanPalette.json';

/** Immutable identities; display substitutions never change artwork or rig rules. */
export const BOOLEAN_PALETTE = Object.freeze(definitions.map(tone => Object.freeze(tone)));
export type BooleanToneId = typeof definitions[number]['id'];
export interface BooleanPaletteContext {
  greyscaleMode?: boolean;
  darkMode?: boolean;
  emergency?: boolean;
}
const byId = new Map(BOOLEAN_PALETTE.map(tone => [tone.id, tone]));

export function resolveBooleanTone(id: string, context: BooleanPaletteContext = {}): string {
  const tone = byId.get(id);
  if (!tone) throw new Error(`Unknown Boolean palette tone: ${id}`);
  // Reserved red requires explicit emergency context; ordinary selection is purple.
  const permitted = tone.family === 'red' && !context.emergency
    ? byId.get('purple.primary')! : tone;
  // Lighten structural surfaces on dark paper while retaining their source identity.
  const darkStructural: Record<string, string> = {
    'purple.deep': '#BFBFBF', 'purple.medium': '#808080', 'neutral.black': '#FFFFFF',
  };
  if (context.darkMode && darkStructural[permitted.id]) return darkStructural[permitted.id];
  return context.greyscaleMode ? permitted.grey : permitted.hex;
}

/** Objective=true permits normalization. Human=false preserves authored color. */
export function normalizeBooleanColor(source: string, toneId: string, objective: boolean): string {
  if (!objective) return source;
  const tone = byId.get(toneId);
  if (!tone) throw new Error(`Unknown Boolean palette tone: ${toneId}`);
  return tone.normalizable ? tone.hex : source;
}
