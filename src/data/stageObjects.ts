import { Point2D } from '../types/rig';

export type StageObjectKind =
  | 'planquette_arc'
  | 'sense_orb'
  | 'choice_target_y'
  | 'choice_target_n'
  | 'pressure_plate'
  | 'pencil_surface';

export type StageObjectPhase = 'intro' | 'studio' | 'shared';

export interface StageObjectSpec {
  id: string;
  kind: StageObjectKind;
  label: string;
  phase: StageObjectPhase;
  anchor: Point2D;
  radiusPx?: number;
  interactive: boolean;
  collidable: boolean;
  /** Menu visibility stays off in Studio UI; objects remain wired in code for intro and future scenes. */
  exposedInMenu: false;
  notes: string;
}

export const INTRO_STAGE_OBJECTS: readonly StageObjectSpec[] = [
  {
    id: 'obj-choice-y',
    kind: 'choice_target_y',
    label: 'Yes Target Medallion',
    phase: 'intro',
    anchor: { x: 644, y: 547.25 },
    radiusPx: 42,
    interactive: true,
    collidable: true,
    exposedInMenu: false,
    notes: 'Intro left-side target selected via faceplate drag or finger aim.',
  },
  {
    id: 'obj-choice-n',
    kind: 'choice_target_n',
    label: 'No Target Medallion',
    phase: 'intro',
    anchor: { x: 1004, y: 547.25 },
    radiusPx: 42,
    interactive: true,
    collidable: true,
    exposedInMenu: false,
    notes: 'Intro right-side target selected via faceplate drag or finger aim.',
  },
  {
    id: 'obj-planquette-arc',
    kind: 'planquette_arc',
    label: 'Planquette Name Arc',
    phase: 'intro',
    anchor: { x: 824, y: 560 },
    radiusPx: 430,
    interactive: true,
    collidable: false,
    exposedInMenu: false,
    notes: 'Semicircular letter tiles traced during intro hand calibration.',
  },
  {
    id: 'obj-sense-orb',
    kind: 'sense_orb',
    label: 'Sense Orb Projectile',
    phase: 'shared',
    anchor: { x: 824, y: 540 },
    radiusPx: 26,
    interactive: false,
    collidable: true,
    exposedInMenu: false,
    notes: 'Emitted from the faceplate spotlight; available for future object collisions.',
  },
  {
    id: 'obj-pressure-plate',
    kind: 'pressure_plate',
    label: 'Ground Pressure Plate',
    phase: 'studio',
    anchor: { x: 824, y: 1650 },
    interactive: true,
    collidable: true,
    exposedInMenu: false,
    notes: 'Deformable horizon beam supporting grounded ankle/toe weight absorption.',
  },
  {
    id: 'obj-pencil-surface',
    kind: 'pencil_surface',
    label: 'Persistent Drawing Plane',
    phase: 'studio',
    anchor: { x: 824, y: 1012 },
    interactive: true,
    collidable: false,
    exposedInMenu: false,
    notes: 'World-space drawing layer populated when finger lasers extend in Pencil mode.',
  },
] as const;

export function createStageObjectRegistry(
  overrides: readonly StageObjectSpec[] = INTRO_STAGE_OBJECTS
): Record<string, StageObjectSpec> {
  const registry: Record<string, StageObjectSpec> = {};
  for (const spec of overrides) {
    registry[spec.id] = { ...spec, anchor: { ...spec.anchor } };
  }
  return registry;
}

export function getIntroStageObjects(
  registry: Record<string, StageObjectSpec> = createStageObjectRegistry()
): StageObjectSpec[] {
  return Object.values(registry).filter((obj) => obj.phase === 'intro' || obj.phase === 'shared');
}

export function getStageObjectByKind(
  kind: StageObjectKind,
  registry: Record<string, StageObjectSpec> = createStageObjectRegistry()
): StageObjectSpec | undefined {
  return Object.values(registry).find((obj) => obj.kind === kind);
}
