import type { ArmatureState, Point2D } from '../types/rig';

export type Framing = 'puppet' | 'lip' | 'head';
export type FilmCamera = { zoom: number; pan: Point2D };
export type ChoicePart = 'hands' | 'feet' | 'head';
export type FilmMark = { text: string; anchor: 'lip' | 'stage' | 'camera'; x: number; y: number; choice?: boolean; ellipsis?: boolean; parts?: ChoicePart[]; next?: string };
export type Shot = {
  id: string; title: string; frames: number; intertitle: boolean;
  framing: Framing; camera?: FilmCamera; pose?: ArmatureState;
  marks: FilmMark[]; advance: 'time' | 'choice'; transition: 'cut' | 'elastisnap'; next?: string;
};
export type Film = { version: 1; fps: 24; shots: Shot[] };
export const newShot = (id: string = crypto.randomUUID()): Shot => ({
  id, title: 'New shot', frames: 24, framing: 'puppet', intertitle: false, marks: [],
  advance: 'time', transition: 'cut',
});
export const awakening: Film = { version: 1, fps: 24, shots: [
  { ...newShot('00'), title: 'Ordinary workspace', frames: 1 },
  { ...newShot('01A'), title: 'Awakening', framing: 'lip', intertitle: true,
    marks: [{ text: 'WELCOME.PYRSYN…', anchor: 'lip', x: 0, y: 0 }] },
  { ...newShot('01B'), title: 'Loading', framing: 'lip', intertitle: true, frames: 72,
    marks: [{ text: 'LOADING PUPPYT.PYRSONA', anchor: 'lip', x: 0, y: 0, ellipsis: true }] },
  { ...newShot('02'), title: 'The question', framing: 'head', transition: 'elastisnap', advance: 'choice', marks: [
    { text: 'HAVE YOU NO NAME?', anchor: 'lip', x: 0, y: -65 },
    { text: 'Y', anchor: 'lip', x: -85, y: 6, choice: true },
    { text: 'N', anchor: 'lip', x: 85, y: 6, choice: true },
  ] },
] };

export function parseFilm(text: string, baseline: ArmatureState): Film {
  const film = JSON.parse(text) as Film;
  if (film?.version !== 1 || film.fps !== 24 || !Array.isArray(film.shots) || !film.shots.length) {
    throw new Error('Expected a version 1 film at 24 fps with at least one shot.');
  }
  const ids = new Set(film.shots.map(shot => shot?.id));
  for (const shot of film.shots) {
    if (!shot || typeof shot.id !== 'string' || !shot.id || ids.size !== film.shots.length ||
        typeof shot.title !== 'string' || !Number.isSafeInteger(shot.frames) || shot.frames < 1 ||
        !['puppet', 'lip', 'head'].includes(shot.framing) || !['time', 'choice'].includes(shot.advance) ||
        !['cut', 'elastisnap'].includes(shot.transition) || typeof shot.intertitle !== 'boolean' ||
        (shot.next !== undefined && !ids.has(shot.next)) ||
        !Array.isArray(shot.marks) || shot.marks.some(mark => !mark || typeof mark.text !== 'string' ||
          (mark.next !== undefined && !ids.has(mark.next)) ||
          (mark.parts !== undefined && (!Array.isArray(mark.parts) || mark.parts.some(part => !['hands', 'feet', 'head'].includes(part)))) ||
          !['lip', 'stage', 'camera'].includes(mark.anchor) || !Number.isFinite(mark.x) || !Number.isFinite(mark.y)) ||
        (shot.camera && (!Number.isFinite(shot.camera.zoom) || shot.camera.zoom <= 0 ||
          !Number.isFinite(shot.camera.pan?.x) || !Number.isFinite(shot.camera.pan?.y))) ||
        (shot.pose && (![shot.pose.rootX, shot.pose.rootY, shot.pose.rootRotation].every(Number.isFinite) ||
          Object.keys(baseline.joints).some(id => {
            const joint = shot.pose?.joints?.[id as keyof ArmatureState['joints']];
            return !joint || ![joint.localAngle, joint.scaleLength, joint.scaleWidth, joint.modeERatio].every(Number.isFinite);
          })))) throw new Error(`Invalid shot ${shot?.id ?? '(missing ID)'}.`);
  }
  return film;
}

export function elastisnap(from: FilmCamera, to: FilmCamera, frame: number): FilmCamera {
  if (frame >= 6) return to;
  const t = Math.max(0, frame) / 6;
  const ease = t * t * (3 - 2 * t);
  const mix = (a: number, b: number) => a + (b - a) * ease;
  return { zoom: mix(from.zoom, to.zoom) * (frame === 4 || frame === 5 ? 0.975 : 1),
    pan: { x: mix(from.pan.x, to.pan.x), y: mix(from.pan.y, to.pan.y) } };
}
