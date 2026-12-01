# Boolean Base roadmap for FK and IK

## What we have

The studio’s FK cutout and Legacy view render the same armature. The audited standalone FK HTML is the reference for Boolean controls and mechanical branching. Its `feature` and `evaluateDetectors` functions distinguish configured behavior from observed pose. The live studio already has pickup bend capture, several limb solvers, planted stance refinement, and digit coupling in `kinematics.ts`. Canvas gesture code chooses the first solver pass, then PuppetSession can further change its candidate for support, gaze, or attached tapes. These are the paths to reconcile before adding a second rig or solver.

## Equal control in both modes

| Mode | Artist controls | Solver authority | Example |
|---|---|---|---|
| FK | Local angle of the selected joint | Forward transforms propagate the change through its descendants. Explicitly enabled relationships can compensate using other joints. | Turn the thigh and carry the shin and foot with it. With a planted toe, let the other leg joints absorb as much of the change as feasible. |
| IK | World-space target and optional end orientation | The eligible chain finds a pose using its pickup bend and available range. | Move the wrist while preserving the elbow’s fold side. |
| Stacked | An explicit target plus a manually shaped joint or a second constraint | Preserve the manually set joint as a target in the solve. Use the remaining degrees of freedom for the end target and optional reactions. | Aim the finger at a point while shaping the elbow. Attach one hand while posing the other in FK. |

FK and IK each get their own direct control, persistent pins, limits, undo, touch input, and meaningful constraint feedback. An FK joint carried by a parent still follows ordinary FK. An IK target set explicitly in world space stays there until released or explicitly moved. Converting a live gesture between modes rebases from the committed pose at the crossover and preserves the current pointer offset. Preserve Shift FK outside existing contextual gestures and add no new modifier during the pilot.

## Shared rules and solve order

- **Rules authorize movement.** Resolve global, chain, and joint permissions before solving. Use inherit, allow, and deny, with explicit denial winning for optional behavior. Denying an optional reaction leaves mechanical connectivity and explicit constraints intact. Default existing gestures to their verified behavior during migration.
- **Contacts describe the current pose.** Capture support and the preferred limb bend at pickup. Heel, toe, and free are support states. Give contact entry and exit different thresholds so small motion near the floor cannot toggle them every frame. Preserve the toe’s world point during heel roll. A deliberate lift can clear the implicit contact. Explicit user pins survive until released.
- **Priority.** Keep valid geometry, locked joints, enabled hard limits, and explicit world pins feasible first. Honor implicit ground contacts for ordinary grounded gestures, with a deliberate lift as the explicit release path. Then satisfy the active angle or point target as closely as possible. Optional compensation and expressive motion use the remaining freedom. If hard constraints conflict, keep the last valid pose, preserve the requested target for feedback, and report the conflict.
- **One commit.** Resolve the input, solve the primary control, apply permitted secondary compensation, and verify the result before committing one pose. Keep provisional geometry inside the solve. Rendering, history, film cues, and TAFFY read that committed pose. Detectors read pose and residuals after the solve and publish feedback separately. A detector’s visual color cannot select a solver branch.
- **One source for the mode switch.** Initially use the existing gesture mode and pickup snapshot. Add a small internal gesture contract with the active joint or effector, requested angle or point, pickup pose and bend, contact ownership, and allowed compensation. Persist only authored selections and explicit pins. Existing pose JSON requires no migration in the pilot.

## Incremental implementation and release gates

| Stage | Work | Gate before expansion |
|---|---|---|
| 0. Baseline | Record mirrored drags with Floor Snap on and off, pinned and unpinned poses, and near-straight limbs. Trace actual pose writers and record per-drag solver time, armature computations, and browser frame intervals. | A repeatable fixture reports target error, contact drift, angle discontinuity, and committed frames. Use the same fixtures after every stage. |
| 1. One heel lift | Feed one pickup contact record to the existing leg solve across heel, toe, and free. Route ankle FK and ankle IK through the same contact resolver. Keep the gesture opt-in while comparing outcomes. | Both sides roll smoothly, preserve heel or toe position within 0.25 world pixels while supported, stay above the floor within the same tolerance, and respect explicit pins. Reverse direction slowly and under a burst of input to expose contact chatter. |
| 2. Shared limb intent | Introduce the gesture contract for one arm and one leg. Carry pickup bend into analytical and FABRIK. Rebase on an explicit mode switch. Exercise near-straight targets, pinned roots, and unreachable targets. | FK reproduces requested angles where feasible. IK meets reachable targets to the baseline solver tolerance. A near-straight limb folds on the pickup side, and mode switches add no visible jump. |
| 3. Stack constraints | Start with one explicit hand pin plus an FK elbow edit, then an IK hand target plus a manually shaped elbow. Preserve sparse joint ownership and use remaining freedom only. Add a bounded fallback for incompatible requests. | The pinned hand stays planted while the elbow moves through the feasible range. The inverse case retains the chosen shape wherever reachable. TAFFY records the competing control and residual on an impossible request. |
| 4. Add body reactions | Let selected gestures recruit torso, hips, or support legs through explicitly enabled channels. Start with a finger reach and a planted toe. Move solver-affecting session corrections into the shared transaction one path at a time. | Forearm and body reactions remain continuous. The aim stays within baseline tolerance and planted feet stay within 0.25 world pixels. Locked channels remain fixed. Laser, face cannon, snapback, jump, and Journey regressions pass. |
| 5. Promote verified behavior | Expose the smallest set of per-chain controls that proved useful. Report accepted/clamped/blocked and the limiting rule to TAFFY. Preserve a reversible comparison path until mouse, touch, and both model views pass. | Use the same fixtures and device classes as Stage 0. Compare median and p95 solver time and frame intervals. Promote only with equivalent or better interaction responsiveness and no loss of controls or pose compatibility. |

Start with the heel-lift pilot. Keep FK, IK, and stacked examples in the same fixture so early work proves that each mode can hold its own and that combining them has a clear, measurable benefit.

## TAFFY test plan

Run the gates in order. A gate earns a pass from measured assertions. A gesture with no diagnostic flags is recorded as clean exploratory coverage.

| Gate | Live fixture | What TAFFY should record |
|---|---|---|
| Baseline | Replay six mirrored wrist, fingertip and ankle targets in default and Shift modes. Use radial reach paths for IK and pivot arcs for FK. Repeat with mouse and touch at desktop and phone sizes. | Actual grabbed joint and mode, input samples, changed poses, projected frame intervals, peak joint step and opposite toe drift. Trace solver time separately so browser paint cost stays distinguishable. |
| Heel-to-toe support | Start grounded. Lift and lower the heel through toe support, reverse repeatedly near both handoffs, then deliberately lift clear. Mirror in FK and IK. Repeat on an elevated floor and with a conflicting explicit pin. | Contact owner and world-space drift each frame, floor penetration, handoff count, fallback rule and final pose. Assert the 0.25-world-pixel tolerance while planted. |
| Limb intent | Start bent, approach full extension, reverse, then switch FK/IK during a held gesture. Repeat for wrists and ankles, both sides and both limb solvers. | Branch sign before and after extension, target or angle residual, and pose delta across the switch. Confirm unreachable requests remain finite. |
| Stacked constraints | Pin a hand and edit the elbow in FK. Reverse the roles by shaping the elbow and moving the hand target. Run a feasible target followed by an impossible one. | Pin residual, local-angle residual, and the reported limiting rule. Verify the explicit pin survives release and Undo. |
| Whole-body response | Pull a fingertip slowly and abruptly while both feet are planted. Repeat with compensation disabled, one support, and a locked reaction channel. | Aim error, per-joint response onset, root motion, foot drift, and whether the locked channel moved. Run ordinary laser, face cannon, jump, and tutorial regressions. |
| Promotion | Rerun the exact fixtures on both model views. Compare median and p95 frame intervals and solver time against baseline. | Saved baseline and candidate results, replay recurrence, pass/flag/unavailable counts, and pose import compatibility. |

On the first problem frame, save the pickup, preceding and failing poses plus the input, actual drag owner and stage image. Stop that probe before release interpolation can replace the evidence. Retry unavailable hit targets and record a terminal unavailable result. Reserve one in four probes for saved failures when there are replay cases. Keep the ordinary sweep in order between replays. Three consecutive clean replays retire an exploratory case from that rotation. Turn a confirmed defect into a deterministic test with its pickup pose and explicit numeric invariant before closing the corresponding roadmap gate.

## Verified FK integration work — 2026-11-30

The recorded TAFFY pose in `audit/taffy-neck-separation-capture.json` contains a
19.55-world-pixel legacy neck separation. Replaying it before the fix moved both
shoulder-swivel roots off the navel and both collar bases off the thorax by that
amount. The evaluated rig now ignores the deprecated free-translation fields;
neck and thorax share SVG pivot (824, 683), as in the reference HTML. Normal FK
and IK remain available, and imported pose fields remain readable.

`attachmentAudit.ts` checks every child against its parent's transformed rest
pivot. TAFFY publishes the first failing JSON before cancellation or screenshot
work, dispatches `taffy:finding`, and archives it through the local findings API
in development. Neck, head, thorax, lumbar and shoulder roots lead the guided
sweep. Covered invisible controls fall back to actual authored markers or bones.

### Remaining math and device gates

- The reference redistributes the collar's total length into inner/outer links
  (61.892192 / 49.129132 SVG units). That redistribution and rigid
  circle-intersection math are now in the base. Tests verify unchanged total
  reach, tangency, painted endpoints and transformation invariance. Live branch
  interaction still needs browser verification; imported scales can be infeasible.
- Reconcile the reference chin lever/faceplate coordinates and the live face
  cannon/IK contract before changing that topology. Preserve existing pose imports.
- FK world geometry and attachment tolerances must agree across devices. Tune
  touch hit areas, screen-space gesture thresholds, frame scheduling and visual
  detail separately from mechanical limits.
- Verify physical tablet/phone input and authenticated Cloudflare deployment;
  headless emulation and a reachable production URL do not prove those gates.
