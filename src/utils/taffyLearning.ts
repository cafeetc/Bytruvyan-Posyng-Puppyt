export type TaffyPath = 'direct' | 'arc' | 'return';
export type TaffyExperience = {
  attempts: number;
  clean: number;
  scale: number;
  observations?: Partial<Record<TaffyPath, { drag: string; joints: string[]; groundTravel: number }>>;
};
export const initialTaffyExperience: TaffyExperience = { attempts: 0, clean: 0, scale: 1 };

export function chooseTaffyPath(experience: TaffyExperience): TaffyPath {
  if (!experience.clean || experience.attempts % 3 === 0) return 'direct';
  return experience.attempts % 3 === 1 ? 'arc' : 'return';
}

export function learnTaffyGesture(previous: TaffyExperience, clean: boolean): TaffyExperience {
  return {
    attempts: previous.attempts + 1,
    clean: previous.clean + Number(clean),
    scale: clean ? Math.min(1.2, previous.scale + 0.07) : Math.max(0.35, previous.scale * 0.72),
  };
}

export function sampleTaffyPath(path: TaffyPath, progress: number, dx: number, dy: number) {
  const t = Math.max(0, Math.min(1, progress));
  const phase = path === 'return' ? 1 - Math.abs(1 - 2 * t) : t;
  const reach = phase ** 3 * (10 - 15 * phase + 6 * phase ** 2);
  const bend = path === 'arc' ? 0.28 * Math.sin(Math.PI * reach) ** 2 : 0;
  return { x: dx * reach - dy * bend, y: dy * reach + dx * bend, reach };
}
