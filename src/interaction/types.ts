import type { ArmatureState, JointId, Point2D } from '../types/rig';
export type Side = 'R' | 'L';
export type SpaceAction = 'draw' | 'return' | null;
export type AnchorOwner = 'manual' | 'gum' | 'prop';
export interface MagneticAnchor { jointId: JointId; target: Point2D; owner: AnchorOwner; active: boolean }
export interface TapeAttachment { side: Side; endpoint: Point2D; targetId?: string }
export interface Stroke { id: number; side: Side; points: Point2D[] }
export interface Prop { id: string; kind: 'artifact' | 'pencyl'; center: Point2D; radius: number; angle: number; state: 'fixed' | 'falling' | 'pinned' | 'free'; startY?: number; bornAt: number }
export type JourneyStage = 'off' | 'loading' | 'choice' | 'name' | 'artifact' | 'stomp' | 'gum' | 'pose' | 'undo' | 'retain' | 'gaze' | 'tapes' | 'drop' | 'escape' | 'absorb' | 'draw' | 'measure' | 'hazard' | 'jump' | 'reset';
export type InteractionEvent =
 | { type: 'gesture:start'; id: number; jointId: JointId; mode: 'ik' | 'fk' }
 | { type: 'pose:resolved'; id: number }
 | { type: 'gesture:release'; id: number; cancelled: boolean }
 | { type: 'ok:confirmed'; source: 'swipe' | 'space' | 'click' | 'command' }
 | { type: 'pin:changed'; jointId: JointId; pinned: boolean }
 | { type: 'anchor:returned'; jointId: JointId }
 | { type: 'tape:attached'; side: Side }
 | { type: 'gaze:retained' }
 | { type: 'orb:impact'; shotId: number; targetId: string }
 | { type: 'jump:apex' | 'jump:landed' | 'puppet:reload' | 'tutorial:reset' };
export interface Gesture { id: number; jointId: JointId; mode: 'ik' | 'fk'; baseline: ArmatureState; changed: boolean; previousTips: Record<Side, Point2D>; swiped: boolean }
export interface Release { faceplateRelease?: { gazePoint?: Point2D; power: number; direction: number }; armature: ArmatureState; cancelled?: boolean; altKey?: boolean; preservePose?: boolean; laserRelease?: { side: Side; dotAtRelease: Point2D }; gazeTarget?: Point2D }
