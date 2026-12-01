import { createJumpMotion, sampleJump, type JumpMotion } from './jump';
import type { PoseEngine } from '../engine/PoseEngine';
import type { ArmatureState, ComputedJoint, JointId, Point2D, RigSystemsConfig } from '../types/rig';
import { computeArmature, createPosePreset, hasArmaturePoseDelta, interpolateArmatures, pullFaceplateToward, solveChainedPinConstraints, solveFaceplateLookIK, solveFingerLaserPointIK, solveJointIK, solveWaistBalanceHula } from '../utils/kinematics';
import { circleRectOverlap, distance, isJumpArmed, JUMP_DURATION_MS, JUMP_FRAME_MS, jumpOffset, segmentDistance } from './geometry';
import type { Gesture, InteractionEvent, JourneyStage, MagneticAnchor, Prop, Release, Side, SpaceAction, Stroke, TapeAttachment } from './types';

const clone = <T,>(v: T): T => structuredClone(v);
const TIP: Record<Side, JointId> = { R: 'fingerTipR', L: 'fingerTipL' };
const CONTACTS = ['footR', 'toeR', 'footL', 'toeL'] as const;
export const OK_INSTRUCTION = 'Tap fingertip to faceplate to say okay (or hit SPACE) to proceed.';
export const STAGE_TEXT: Record<JourneyStage, string> = {
  off: '', loading: 'WELCOME.PYRSYN...\nLOADING PUPPYT.PYRSONA...', choice: 'HAVE YOU NO NAME?',
  name: 'WHAT IS YOUR NAME?\nWARNING RESULTS ARE FINAL',
  artifact: 'OMPTYMYZING PYRSYN.NAME\nFOR BEST RESULTS', stomp: 'LET’S VIEW THE EVIDENCE.',
  gum: 'SILLY PUPPYT. YOU STEPPED IN GUM.\nTHAT’S WHY YOU’RE STUCK TO THE GROUND.\nLET’S VIEW THE EVIDENCE.',
  pose: 'WELCOME BYTRUVYUS\nYOU ARE A PUPPYT.\nSTRIKE A POSE.',
  undo: 'SORRY.PYRSYN\nSYSTEM FORGOT TO TELL YOU ABOUT THE SNAPBACK FEATURE.\nCLICK UNDO TO RETURN TO YOUR PREVIOUS POSE.',
  retain: 'HOLD COMMAND OR DEACTIVATE SNAPBACK TO ACTIVATE WHOLE BODY POSES.',
  gaze: 'OH LOOK. A PENCYL.\nHOLD OPTION WHEN FIRING TO KEEP YOUR EYES ON IT.',
  tapes: 'DUAL LASER TAPE AND FIRE YOUR FACE CANNON\nTO DROP THE PENCYL.', drop: 'OH LOOK. A PENCYL.',
  escape: 'OH NO. YOU’RE PINNED.\nHOLD SHIFT TO BREAK FREE.', absorb: 'REACH FOR THE PENCYL.',
  draw: 'DRAW A LINE.', measure: 'NOW MEASURE IT.', hazard: 'WATCH OUT FOR PYXL.ARTIFACTS!',
  jump: 'WATCH OUT FOR PYXL.ARTIFACTS!\nPULL YOUR LOIN TOWARD THE GROUND.\nTHEN LET GO.', reset: 'RESET TO BEGIN AGAIN.',
};

/** Shared procedural interaction state. Pose JSON stays geometry-only; stage/gesture/prop state lives here. */
export class PuppetSession {
  private listeners = new Set<() => void>();
  private version = 0;
  resetVersion = 0;
  jumpCount = 0;
  landedJumpCount = 0;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  private changed() { this.version++; this.listeners.forEach(fn => fn()); }
  stage: JourneyStage = 'off';
  stageAt = 0;
  now = 0;
  name = '';
  optimizedName = '';
  greeting = false;
  notice = '';
  snapback = true;
  selected: JointId = 'lip';
  spaceAction: SpaceAction = null;
  drawing = false;
  drawingSide: Side = 'R';
  hasPencyl = false;
  faceHovered = false;
  anchors: Partial<Record<JointId, MagneticAnchor>> = {};
  tapes: Partial<Record<Side, TapeAttachment>> = {};
  gaze: Point2D | null = null;
  strokes: Stroke[] = [];
  props: Prop[] = [];
  events: InteractionEvent[] = [];
  gesture: Gesture | null = null;
  private sequence = 0;
  private dotRevealUntil = 0;
  get displayName() { return this.dotRevealUntil ? this.name : this.name.replaceAll('.', ' '); }
  private nameTile: string | null = null;
  private retained = false;
  private confirmedGesture = false;
  private poseBeforeSnap: ArmatureState | null = null;
  private preTutorial: { pose: ArmatureState; constraints: RigSystemsConfig; snapback: boolean } | null = null;
  private history: ArmatureState[] = [];
  private redo: ArmatureState[] = [];
  private activeStroke: Stroke | null = null;
  private jump: JumpMotion | null = null;
  private recovery: { from: ArmatureState; to: ArmatureState; elapsed: number } | null = null;
  private lastContacts: Partial<Record<JointId, Point2D>> = {};
  private optimizationStart = 0;
  private rawName = '';
  private stageToken = 0;
  private hitShots = new Set<string>();
  constructor(readonly engine: PoseEngine) { this.rememberGround(); }
  get joints() { return this.engine.getComputedJoints(); }
  get groundY() { const c = this.engine.getConstraints(); return c.pressurePlateY ?? c.groundY; }
  get confirming() { return ['name', 'pose', 'retain'].includes(this.stage); }
  get animating() { return Boolean(this.dotRevealUntil || this.jump || this.recovery || this.props.some(p => p.state === 'falling') || ['loading', 'artifact', 'stomp', 'hazard'].includes(this.stage)); }
  get jumpState() {
    const j = this.joints;
    const shin = distance(j.shinR, j.footR), clearance = this.groundY - j.pelvis.y;
    return { phase: this.jump ? (this.jump.elapsed < JUMP_DURATION_MS / 2 ? 'ascent' : 'descent') :
      this.gesture?.jointId === 'pelvis' && this.gesture.mode === 'ik' && isJumpArmed(j.pelvis, this.groundY, shin) ? 'armed' : 'grounded',
      elapsed: this.jump?.elapsed ?? 0, shinLength: shin, loinClearance: clearance };
  }
  get airborne() { return Boolean(this.jump); }
  get measurement() { return this.tapes.R && this.tapes.L ? distance(this.tapes.R.endpoint, this.tapes.L.endpoint) : null; }
  get stageId() { return this.stageToken; }
  emit(event: InteractionEvent) { this.events.push(event); if (this.events.length > 64) this.events.shift(); }
  private advance(stage: JourneyStage) { this.stage = stage; this.stageAt = this.now; this.stageToken++; this.faceHovered = false; this.nameTile = null; this.activeStroke = null; this.changed(); }
  setNotice(message: string) { if (this.notice !== message) { this.notice = message; this.changed(); } }
  select(jointId: JointId) { this.selected = jointId; if (jointId.endsWith('L')) this.drawingSide = 'L'; else if (jointId.endsWith('R')) this.drawingSide = 'R'; this.changed(); }
  hover(point: Point2D | null) {
    const hovered = Boolean(point && distance(point, this.joints.lip) <= this.faceRadius);
    if (hovered !== this.faceHovered) { this.faceHovered = hovered; this.changed(); }
  }
  get faceRadius() { return 30 * .85 * Math.max(.5, this.engine.getArmature().joints.lip.scaleWidth); }
  stopDrawing() { this.drawing = false; this.activeStroke = null; this.changed(); }
  cancelRecovery() { this.recovery = null; }
  moveGround(armature: ArmatureState, height: number | undefined) {
    this.engine.commitPressurePlate(armature, height);
    for (const id of CONTACTS) {
      const contact = this.lastContacts[id];
      if (contact && Math.abs(contact.y - this.groundY) > 2) delete this.lastContacts[id];
    }
    this.rememberGround();
  }
  begin(jointId: JointId, mode: 'ik' | 'fk') {
    this.cancelRecovery();
    if (this.jump) return false;
    if (this.retained && mode === 'ik') this.retained = false;
    const j = this.joints;
    this.gesture = { id: ++this.sequence, jointId, mode, baseline: clone(this.engine.getArmature()), changed: false,
      previousTips: { R: { x: j.fingerTipR.x, y: j.fingerTipR.y }, L: { x: j.fingerTipL.x, y: j.fingerTipL.y } }, swiped: false };
    this.emit({ type: 'gesture:start', id: this.sequence, jointId, mode });
    this.activeStroke = null; this.confirmedGesture = false;
    return true;
  }
  private rememberGround() {
    const j = this.joints;
    for (const id of CONTACTS) {
      if (Math.abs(j[id].y - this.groundY) <= 2) {
        this.lastContacts[id] = { x: j[id].x, y: this.groundY };
        if (id.startsWith('foot') && this.anchors[id]?.owner !== 'manual') this.anchors[id] = { jointId: id, target: { ...this.lastContacts[id]! }, owner: 'gum', active: true };
      } else if (this.anchors[id]?.owner === 'gum') this.anchors[id]!.active = false;
    }
  }
  private valid(pose: ArmatureState) {
    return Number.isFinite(pose.rootX) && Number.isFinite(pose.rootY) && Number.isFinite(pose.rootRotation) &&
      Object.values(pose.joints).every(j => [j.localAngle, j.scaleLength, j.scaleWidth].every(Number.isFinite)) &&
      Object.values(computeArmature(pose, this.engine.getCanvasOrigin())).every(j => Number.isFinite(j.x) && Number.isFinite(j.y));
  }
  move(candidate: ArmatureState) {
    if (this.jump || this.confirmedGesture) return;
    if (!this.valid(candidate)) { this.setNotice('UNREACHABLE. KEEPING THE LAST VALID POSE.'); return; }
    const gesture = this.gesture, origin = this.engine.getCanvasOrigin();
    let next = candidate;
    if (next.pinnedTargets && Object.keys(next.pinnedTargets).length) next = solveChainedPinConstraints(next, origin, { solver: this.engine.getConstraints().solver, constrainLimits: true });
    // Williams, “Counteraction” and “Overlapping action”: a sustained pull recruits support.
    // Our bounded pelvic displacement is an engineering choice. Actual foot contacts stay fixed.
    if (gesture && /finger|hand/.test(gesture.jointId) && gesture.mode === 'ik' && !this.confirming && this.engine.getConstraints().floorSnap) {
      const base = computeArmature(gesture.baseline, origin), c = computeArmature(next, origin);
      const displacement = c[gesture.jointId].x - base[gesture.jointId].x;
      const load = Math.max(0, Math.min(1, (Math.abs(displacement) - 35) / 160));
      if (load && Math.abs(base.footR.y - this.groundY) <= 2 && Math.abs(base.footL.y - this.groundY) <= 2) {
        next = solveWaistBalanceHula(next, base.pelvis.x - Math.sign(displacement) * load * 6, base.pelvis.y + load * 3,
          { ...base.footR, jointId: 'footR' }, { ...base.footL, jointId: 'footL' }, origin);
      }
    }
    if (this.gaze && gesture?.jointId !== 'lip') {
      const aimed = solveFaceplateLookIK(next, this.gaze.x, this.gaze.y, origin);
      next = { ...next, joints: { ...next.joints, neck: aimed.joints.neck, head: aimed.joints.head, lip: aimed.joints.lip } };
      next = pullFaceplateToward(next, this.gaze, origin);
    }
    for (const side of ['R', 'L'] as const) {
      const tape = this.tapes[side];
      if (tape && gesture?.jointId !== TIP[side] && gesture?.jointId !== `finger${side}`) {
        next = solveFingerLaserPointIK(next, TIP[side] as 'fingerTipR' | 'fingerTipL', tape.endpoint.x, tape.endpoint.y, origin, { constrainLimits: true });
      }
    }
    // Last-contact protection is a named grounded-mode rule; explicit pins and jumping override it.
    if (gesture && this.engine.getConstraints().floorSnap && !next.pinnedTargets && !this.confirming) {
      const j = computeArmature(next, origin);
      if (CONTACTS.every(id => Math.abs(j[id].y - this.groundY) > 2)) {
        const support = CONTACTS.find(id => this.lastContacts[id]);
        if (support) next = solveChainedPinConstraints({ ...next, pinnedTargets: { [support]: this.lastContacts[support] } }, origin, { constrainLimits: true });
        next = { ...next, pinnedTargets: candidate.pinnedTargets };
      }
    }
    if (gesture?.mode === 'fk' && /^(femur|shin|foot|toe)[RL]$/.test(gesture.jointId) &&
        this.engine.getConstraints().floorSnap) {
      const previous = this.engine.getArmature();
      const groundY = this.groundY;
      const depth = (pose: ArmatureState) => {
        const joints = computeArmature(pose, origin);
        return Math.max(...CONTACTS.map(id => Math.max(joints[id].y, joints[id].endY))) - groundY;
      };
      const limit = Math.max(0.5, depth(previous));
      if (depth(next) > limit) {
        let low = 0, high = 1;
        let safe = previous;
        for (let step = 0; step < 8; step++) {
          const t = (low + high) / 2;
          const candidate = interpolateArmatures(previous, next, t, 'linear');
          if (depth(candidate) <= limit) {
            low = t;
            safe = candidate;
          } else {
            high = t;
          }
        }
        next = safe;
      }
    }
    if (!this.valid(next)) return;
    this.engine.setArmature(next);
    this.rememberGround();
    if (gesture) {
      gesture.changed ||= hasArmaturePoseDelta(next, gesture.baseline);
      this.emit({ type: 'pose:resolved', id: gesture.id });
      this.inspectPose(this.joints);
    }
    this.changed();
  }
  private inspectPose(j: Record<JointId, ComputedJoint>) {
    const g = this.gesture!;
    if (this.stage === 'choice' && g.jointId === 'lip') {
      const choices = this.choiceRects();
      if (choices.some(rect => circleRectOverlap(j.lip, this.faceRadius, rect) > .1)) this.advance('name');
    }
    if (this.stage === 'name' && /finger|hand|thumb/.test(g.jointId)) {
      const side: Side = g.jointId.endsWith('L') ? 'L' : 'R';
      const tile = this.letters().find(l => distance(j[TIP[side]], l) < l.radius);
      this.updateBoardTile(tile?.char ?? null);
    }
    if (this.confirming && !g.swiped) {
      for (const side of ['R', 'L'] as const) {
        if (!g.jointId.endsWith(side) || !/finger|hand|thumb/.test(g.jointId)) continue;
        const previous = g.previousTips[side], tip = j[TIP[side]];
        // Physical swipe, not passive overlap. One confirmation belongs to one gesture.
        if (distance(previous, tip) > 1 && segmentDistance(j.lip, previous, tip) <= this.faceRadius) {
          g.swiped = true; this.confirm('swipe'); break;
        }
      }
    }
    if (this.drawing && this.hasPencyl && !this.confirming && /finger|hand/.test(g.jointId) && g.mode === 'ik') {
      const p = j[TIP[this.drawingSide]];
      if (!this.activeStroke) { this.activeStroke = { id: ++this.sequence, side: this.drawingSide, points: [] }; this.strokes.push(this.activeStroke); }
      if (!this.activeStroke.points.length || distance(p, this.activeStroke.points.at(-1)!) > .75) this.activeStroke.points.push({ x: p.x, y: p.y });
    }
    const prop = this.props.find(p => p.kind === 'pencyl');
    if (prop?.state === 'pinned' && g.mode === 'fk') {
      const freeSide: Side = prop.center.x < j.pelvis.x ? 'R' : 'L';
      if (segmentDistance(prop.center, j[`hand${freeSide}`], j[TIP[freeSide]]) < prop.radius + 16) this.freePencyl(prop);
    }
    if (prop?.state === 'free' && ['R', 'L'].some(side => distance(j[TIP[side as Side]], prop.center) < prop.radius + 14)) this.absorbPencyl();
    g.previousTips = { R: { x: j.fingerTipR.x, y: j.fingerTipR.y }, L: { x: j.fingerTipL.x, y: j.fingerTipL.y } };
  }
  release(info: Release): boolean {
    const g = this.gesture;
    this.gesture = null; this.activeStroke = null; this.nameTile = null;
    if (!g) return Boolean(this.jump);
    this.emit({ type: 'gesture:release', id: g.id, cancelled: Boolean(info.cancelled) });
    if (info.cancelled) { this.engine.setArmature(g.baseline); this.confirmedGesture = false; this.changed(); return true; }
    if (this.confirmedGesture) { this.confirmedGesture = false; this.changed(); return true; }
    if (info.altKey && info.laserRelease && !this.confirming) this.attachTape(info.laserRelease.side, info.laserRelease.dotAtRelease);
    if (info.altKey && info.gazeTarget && !this.confirming) { this.gaze = { ...info.gazeTarget }; this.emit({ type: 'gaze:retained' }); if (this.stage === 'gaze') this.advance('tapes'); }
    const current = this.engine.getArmature();
    const j = this.joints;
    if (g.changed && g.mode === 'ik' && g.jointId === 'pelvis' && isJumpArmed(j.pelvis, this.groundY, distance(j.shinR, j.footR))) {
      if (this.startJump()) return true;
    }
    if (g.changed) { this.history.push(clone(g.baseline)); this.history = this.history.slice(-100); this.redo = []; }
    if (this.stage === 'gum' && g.changed && ['pelvis', 'footR', 'footL', 'shinR', 'shinL', 'femurR', 'femurL'].includes(g.jointId) &&
        (Math.abs(j.footR.y - this.groundY) > 4 || Math.abs(j.footL.y - this.groundY) > 4)) {
      this.optimizedName = 'BYTRUVYUS'; this.greeting = true; this.recover(current, this.defaultPose()); this.advance('pose');
    } else if (this.stage === 'pose' && g.changed) {
      this.poseBeforeSnap = clone(current); // Confirmation must not lose the user's pose en route to the faceplate.
    } else if (this.stage === 'draw' && this.strokes.some(s => s.points.length > 2 && distance(s.points[0], s.points.at(-1)!) > 12)) {
      this.drawing = false; this.advance('measure');
    }
    if (info.faceplateRelease?.gazePoint) {
      this.gaze = { ...info.faceplateRelease.gazePoint };
      this.recovery = null;
      this.emit({ type: 'gaze:retained' });
      this.changed();
      return false; // The canvas release owns the recoil and its final gaze pose.
    }
    const persistent = !this.snapback || info.preservePose || Object.keys(this.tapes).length || this.gaze || Object.keys(current.pinnedTargets ?? {}).length;
    if (this.stage === 'off' && !persistent && (info.faceplateRelease || info.laserRelease)) {
      this.changed();
      return false;
    }
    if (persistent || this.stage === 'pose' || this.stage === 'retain' || this.drawing) this.retained = true;
    else if (!this.recovery && g.changed) this.recover(current, this.defaultPose());
    this.changed(); return true;
  }
  private defaultPose() { return createPosePreset('tpose', { ...this.engine.getArmature(), rootX: this.engine.getCanvasOrigin().x, rootY: this.engine.getCanvasOrigin().y + this.engine.groundOffsetY, isAnchorPinned: this.engine.groundOffsetY === 0 }); }
  private recover(from: ArmatureState, to: ArmatureState) { this.recovery = { from: clone(from), to: clone(to), elapsed: 0 }; }
  confirmPointer(point: Point2D, command: boolean): boolean {
    if (!this.confirming || !this.faceHovered || (!command && distance(point, this.joints.lip) > this.faceRadius)) return false;
    this.confirm(command ? 'command' : 'click');
    return true;
  }
  confirm(source: 'swipe' | 'space' | 'click' | 'command') {
    if (!this.confirming || (source === 'space' && !this.faceHovered)) return;
    if (this.stage === 'name' && !this.name.replaceAll('.', ' ').trim()) { this.setNotice('ENTER YOUR NAME WITH A FINGERTIP.'); return; }
    if (this.stage === 'pose' && !this.poseBeforeSnap) { this.setNotice('STRIKE A POSE FIRST.'); return; }
    this.emit({ type: 'ok:confirmed', source }); this.confirmedGesture = true;
    this.drawing = false;
    if (this.stage === 'name') { this.rawName = this.name.replaceAll('.', ' ').trim(); this.optimizedName = this.rawName; this.optimizationStart = this.now; this.advance('artifact'); }
    else if (this.stage === 'pose') { this.engine.setArmature(this.defaultPose()); this.advance('undo'); }
    else if (this.stage === 'retain') { this.spawnPencyl(); this.advance('gaze'); }
  }
  arm(action: SpaceAction) { this.spaceAction = action; this.changed(); }
  space() {
    if (this.confirming) { if (this.faceHovered) this.confirm('space'); else this.setNotice('HOVER THE FACEPLATE, THEN HIT SPACE.'); return; }
    if (this.spaceAction === 'return') this.returnToAnchor(this.selected);
    else if (this.spaceAction === 'draw' && this.hasPencyl) { this.drawing = !this.drawing; this.activeStroke = null; this.changed(); }
  }
  toggleSnapback() { this.snapback = !this.snapback; this.changed(); }
  togglePin(jointId = this.selected) {
    const point = this.joints[jointId];
    const active = Boolean(this.engine.getArmature().pinnedTargets?.[jointId]);
    this.anchors[jointId] = { jointId, target: active ? (this.anchors[jointId]?.target ?? { x: point.x, y: point.y }) : { x: point.x, y: point.y }, owner: 'manual', active: !active };
    this.engine.togglePin(jointId); this.emit({ type: 'pin:changed', jointId, pinned: !active }); this.changed();
  }
  returnToAnchor(jointId: JointId) {
    const anchor = this.anchors[jointId];
    if (!anchor) { this.setNotice('THIS JOINT HAS NO REMEMBERED ANCHOR.'); return false; }
    let next = distance(this.joints[jointId], anchor.target) <= 2 ? this.engine.getArmature() : solveJointIK(this.engine.getArmature(), jointId, anchor.target.x, anchor.target.y, this.engine.getCanvasOrigin(), { constrainLimits: true });
    if (Object.keys(next.pinnedTargets ?? {}).length) next = solveChainedPinConstraints(next, this.engine.getCanvasOrigin(), { constrainLimits: true });
    const result = computeArmature(next, this.engine.getCanvasOrigin())[jointId];
    if (distance(result, anchor.target) > 2) { this.setNotice('ANCHOR IS OUT OF REACH. RELEASE CONFLICTING PINS.'); return false; }
    this.engine.setArmature(next); anchor.active = true;
    if (anchor.owner === 'manual' && !next.pinnedTargets?.[jointId]) this.engine.togglePin(jointId);
    this.emit({ type: 'anchor:returned', jointId }); this.notice = ''; this.changed(); return true;
  }
  attachTape(side: Side, endpoint: Point2D) {
    const prop = this.props.find(p => distance(endpoint, p.center) <= p.radius + 20);
    this.tapes[side] = { side, endpoint: { ...endpoint }, targetId: prop?.id };
    this.emit({ type: 'tape:attached', side });
    if (this.stage === 'tapes' && this.tapes.R?.targetId === prop?.id && this.tapes.L?.targetId === prop?.id && prop) this.advance('drop');
    if (this.stage === 'measure' && this.measurement !== null) {
      const stroke = this.strokes.find(s => s.points.length > 2);
      if (stroke) { const a = stroke.points[0], b = stroke.points.at(-1)!;
        if ((distance(this.tapes.R!.endpoint, a) < 18 && distance(this.tapes.L!.endpoint, b) < 18) || (distance(this.tapes.L!.endpoint, a) < 18 && distance(this.tapes.R!.endpoint, b) < 18)) this.advance('hazard'); }
    }
    this.changed();
  }
  removeTape(side: Side) { delete this.tapes[side]; this.changed(); }
  clearGaze() { this.gaze = null; this.changed(); }
  undoPose() {
    this.recovery = null;
    const previous = this.stage === 'undo' ? this.poseBeforeSnap : this.history.pop();
    if (!previous) return;
    this.redo.push(clone(this.engine.getArmature())); this.engine.setArmature(clone(previous));
    if (this.stage === 'undo') { this.snapback = false; this.advance('retain'); }
    this.changed();
  }
  redoPose() { const next = this.redo.pop(); if (next) { this.history.push(clone(this.engine.getArmature())); this.engine.setArmature(next); this.changed(); } }
  startJump() {
    if (this.jump) return false;
    if (Object.keys(this.engine.getArmature().pinnedTargets ?? {}).length || Object.keys(this.tapes).length) { this.setNotice('RELEASE PINS AND LASER TAPES BEFORE JUMPING. THEIR ANCHORS ARE REMEMBERED.'); return false; }
    const j = this.joints, shin = distance(j.shinR, j.footR);
    if (!isJumpArmed(j.pelvis, this.groundY, shin) || !CONTACTS.some(id => Math.abs(j[id].y - this.groundY) <= 2)) return false;
    this.recovery = null;
    this.jumpCount++;
    this.jump = createJumpMotion(this.engine.getArmature(), this.engine.getCanvasOrigin(), this.groundY);
    this.notice = '';
    Object.values(this.anchors).forEach(a => { if (a?.owner === 'gum') a.active = false; });
    this.changed(); return true;
  }
  spawnArtifact() {
    if (this.props.some(p => p.kind === 'artifact')) return;
    const j = this.joints;
    this.props.push({ id: `artifact-${++this.sequence}`, kind: 'artifact', center: { x: j.lip.x + 300, y: j.lip.y - 50 }, radius: 26, angle: 0, state: 'fixed', bornAt: this.now }); this.changed();
  }
  spawnPencyl() {
    if (this.props.some(p => p.kind === 'pencyl')) return;
    const j = this.joints;
    this.props.push({ id: `pencyl-${++this.sequence}`, kind: 'pencyl', center: { x: j.pelvis.x + 170, y: j.head.y - 80 }, radius: 34, angle: 0, state: 'fixed', bornAt: this.now }); this.changed();
  }
  orbSegment(shotId: number, from: Point2D, to: Point2D) {
    for (const prop of [...this.props]) {
      const key = `${shotId}:${prop.id}`;
      if (this.hitShots.has(key) || segmentDistance(prop.center, from, to) > prop.radius) continue;
      this.hitShots.add(key); this.emit({ type: 'orb:impact', shotId, targetId: prop.id });
      if (prop.kind === 'artifact') { this.props = this.props.filter(p => p !== prop); if (this.stage === 'artifact') this.advance('stomp'); }
      else if (prop.state === 'fixed') {
        if (this.stage === 'gaze' || this.stage === 'tapes') { this.setNotice('KEEP YOUR GAZE, THEN ATTACH BOTH LASER TAPES FIRST.'); continue; }
        prop.state = 'falling'; prop.bornAt = this.now; prop.startY = prop.center.y;
      }
      this.changed();
    }
  }
  private freePencyl(prop: Prop) {
    const pins = this.engine.getArmature().pinnedTargets ?? {};
    for (const id of ['handR', 'handL'] as const) if (this.anchors[id]?.owner === 'prop' && pins[id]) { this.engine.togglePin(id); this.anchors[id]!.active = false; }
    prop.state = 'free'; prop.angle = Math.PI / 3; prop.center.x += 30;
    this.advance(this.stage === 'escape' ? 'absorb' : this.stage);
  }
  absorbPencyl() {
    this.props = this.props.filter(p => p.kind !== 'pencyl'); this.hasPencyl = true;
    this.spaceAction = 'draw'; this.drawing = false;
    // Acquisition is independent of narrative; the director decides its scene choreography.
    if (this.stage === 'absorb') this.advance('draw'); this.changed();
  }
  updateBoardTile(tile: string | null) {
    if (this.stage !== 'name') return;
    if (tile && tile !== this.nameTile && /^[A-Z.]$/.test(tile) && this.name.length < 32) {
      this.name += tile;
      if (this.name.includes('.')) this.dotRevealUntil = this.now + 2000;
      this.changed();
    }
    this.nameTile = tile;
  }
  letters() {
    const j = this.joints, radius = Math.max(150, distance(j.handR, j.handL) / 2);
    const center = { x: j.pelvis.x, y: j.lip.y + 100 };
    return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ.'.split('').map((char, i) => ({ char, x: center.x + radius * Math.cos(Math.PI + i / 26 * Math.PI), y: center.y + radius * Math.sin(Math.PI + i / 26 * Math.PI), radius: Math.max(9, radius * .047) }));
  }
  choiceRects() { const c = this.engine.getCanvasOrigin(); const y = this.joints.lip.y - 30; return [-1, 1].map(sign => ({ x: c.x + sign * 120 - 30, y, width: 60, height: 60 })); }
  startJourney(entry: 'loading' | 'name' = 'loading') {
    if (this.stage !== 'off') return;
    this.preTutorial = { pose: clone(this.engine.getArmature()), constraints: this.engine.getConstraints(), snapback: this.snapback };
    this.clearRuntime(); this.engine.clearPins(); this.engine.resetToTPose({ preserveConstraints: false });
    this.snapback = true; this.greeting = false; this.name = ''; this.optimizedName = ''; this.advance(entry);
  }
  exitJourney() {
    const saved = this.preTutorial;
    this.clearRuntime(); this.stage = 'off'; this.preTutorial = null; this.stageToken++;
    if (saved) { this.engine.setConstraints(saved.constraints); this.engine.setArmature(saved.pose); this.snapback = saved.snapback; }
    this.changed();
  }
  fullReset() {
    this.clearRuntime(); this.preTutorial = null; this.stage = 'off'; this.stageToken++;
    this.engine.clearPins(); this.engine.resetToTPose({ preserveConstraints: false }); this.snapback = true;
    this.greeting = true; this.emit({ type: 'tutorial:reset' }); this.rememberGround(); this.changed();
  }
  private clearRuntime() {
    this.dotRevealUntil = 0;
    this.resetVersion++;
    this.jump = null; this.recovery = null; this.gesture = null; this.props = []; this.tapes = {}; this.gaze = null; this.anchors = {}; this.lastContacts = {};
    this.strokes = []; this.activeStroke = null; this.drawing = false; this.hasPencyl = false; this.spaceAction = null; this.notice = ''; this.faceHovered = false;
    this.retained = false; this.confirmedGesture = false; this.poseBeforeSnap = null; this.hitShots.clear(); this.history = []; this.redo = []; this.events = [];
  }
  /** On-demand authored clock; caller shares one active session scheduler. No idle solving. */
  tick(ms: number) {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.now += ms;
    if (this.dotRevealUntil && this.now >= this.dotRevealUntil) { this.dotRevealUntil = 0; this.changed(); }
    if (this.stage === 'loading' && this.now - this.stageAt >= 3000) this.advance('choice');
    if (this.stage === 'artifact') {
      const progress = Math.min(.8, (this.now - this.optimizationStart) / 8000);
      const count = Math.floor(progress * 'BYTRUVYUS'.length);
      this.optimizedName = 'BYTRUVYUS'.slice(0, count) + this.rawName.slice(count);
      if (this.now - this.stageAt >= 3000) this.spawnArtifact();
    }
    if (this.stage === 'stomp' && this.now - this.stageAt >= 250) { this.engine.setArmature(this.defaultPose()); this.advance('gum'); }
    if (this.recovery) {
      const recovery = this.recovery; recovery.elapsed += ms;
      // Williams, timing/spacing: cushioning communicates weight with rigid geometry.
      // Project-specific 250ms smoothstep; interpolate local angles, never world joint positions.
      const t = Math.min(1, recovery.elapsed / 250), eased = t * t * (3 - 2 * t);
      const next = clone(recovery.from);
      next.rootX += (recovery.to.rootX - next.rootX) * eased; next.rootY += (recovery.to.rootY - next.rootY) * eased;
      for (const id of Object.keys(next.joints) as JointId[]) next.joints[id].localAngle += (recovery.to.joints[id].localAngle - next.joints[id].localAngle) * eased;
      this.engine.setArmature(next); if (t === 1) { this.engine.setArmature(recovery.to); this.recovery = null; }
    }
    if (this.jump) {
      const jump = this.jump; jump.elapsed += ms;
      const next = sampleJump(jump, jump.elapsed, this.engine.getCanvasOrigin());
      this.engine.setArmature(next);
      if (!jump.apex && jump.elapsed >= JUMP_FRAME_MS * 4) {
        jump.apex = true; this.emit({ type: 'jump:apex' });
        if (this.stage === 'jump') this.props.push({ id: `hazard-${++this.sequence}`, kind: 'artifact', center: { x: this.joints.pelvis.x, y: this.groundY - 8 }, radius: 8, state: 'free', angle: 0, bornAt: this.now });
      }
      for (const p of this.props.filter(p => p.id.startsWith('hazard-'))) p.center.x += ms * 2;
      if (jump.elapsed >= JUMP_DURATION_MS) {
        this.jump = null; this.landedJumpCount++; this.rememberGround(); this.emit({ type: 'jump:landed' });
        if (this.stage === 'jump') { this.props = this.props.filter(p => !p.id.startsWith('hazard-')); this.advance('reset'); }
      }
    }
    for (const prop of this.props.filter(p => p.state === 'falling')) {
      const t = Math.min(1, (this.now - prop.bornAt) / 750);
      prop.angle = Math.PI * t; prop.center.y = prop.startY! + (this.groundY - 34 - prop.startY!) * t * t;
      // Williams, “Anticipation”/“Overlapping action”: authored catch follows the prop, never vice versa.
      const side: Side = prop.center.x > this.engine.getCanvasOrigin().x ? 'L' : 'R';
      const handId = `hand${side}` as JointId;
      const next = solveJointIK(this.engine.getArmature(), handId, prop.center.x, prop.center.y + 34, this.engine.getCanvasOrigin(), { constrainLimits: true });
      this.engine.setArmature(next);
      for (const tape of Object.values(this.tapes)) if (tape?.targetId === prop.id) tape.endpoint = { ...prop.center };
      if (t === 1) {
        const hand = this.joints[handId];
        if (distance(hand, { x: prop.center.x, y: this.groundY }) > 20) { this.setNotice('THE HAND CANNOT REACH. RELEASE OTHER PINS AND TRY THE PENCYL AGAIN.'); prop.state = 'free'; if (this.stage === 'drop') this.advance('absorb'); }
        else {
          prop.state = 'pinned'; this.engine.togglePin(handId);
          this.anchors[handId] = { jointId: handId, owner: 'prop', target: { x: hand.x, y: hand.y }, active: true };
          if (this.stage === 'drop') this.advance('escape');
        }
        this.tapes = {};
      }
    }
    if (this.stage === 'hazard' && this.now - this.stageAt >= 500) {
      this.engine.clearPins(); this.engine.resetToTPose({ preserveConstraints: false }); this.tapes = {}; this.gaze = null;
      this.emit({ type: 'puppet:reload' }); this.advance('jump');
    }
    for (const prop of this.props.filter(p => p.id.startsWith('hazard-'))) {
      const j = this.joints;
      if (CONTACTS.some(id => distance(j[id], prop.center) < prop.radius)) {
        this.jump = null; this.props = this.props.filter(p => p !== prop); this.engine.clearPins(); this.engine.resetToTPose({ preserveConstraints: false }); this.emit({ type: 'puppet:reload' }); this.advance('jump');
      }
    }
    this.changed();
  }
  describe() { return { coordinates: 'world; x right, y down', stage: this.stage, notice: this.notice, name: this.name, optimizedName: this.optimizedName, confirming: this.confirming, faceHovered: this.faceHovered,
    spaceAction: this.confirming ? (this.faceHovered ? 'ok' : null) : this.spaceAction, drawing: this.drawing, hasPencyl: this.hasPencyl, selected: this.selected,
    anchors: this.anchors, tapes: this.tapes, gaze: this.gaze, measurement: this.measurement, props: this.props, strokes: this.strokes.map(s => ({ id: s.id, points: s.points.length })), airborne: this.airborne, jump: this.jumpState,
    joints: Object.fromEntries(['pelvis', 'lip', 'handR', 'handL', 'fingerTipR', 'fingerTipL', ...CONTACTS].map(id => { const j = this.joints[id as JointId]; return [id, { x: j.x, y: j.y }]; })), events: this.events.slice(-5) }; }
}
