# Phase 2 — drag, touch, and keyboard hardening

## Result

- Valid targets gain a clear outline only while dragging. The matching meal-time row is emphasized and the other rows are dimmed without being disabled.
- Recipe and planned-meal cards drag from their whole surface; the grip remains as a visual affordance. Nested action buttons suppress drag pickup.
- The calendar and recipe list are registered CDK scroll containers. Mobile Grid view auto-scrolls horizontally near its edge.
- The entered slot renders a compact inline add/replace/swap cue alongside the drag preview.
- A planned meal can be moved to another slot or dragged to an explicit sidebar removal target. Arbitrary off-grid drops remain a no-op, resolving the brief's conflicting removal and snap-back statements safely.
- Removal offers a seven-second, one-level Undo action with inventory and occupied-slot guards.
- Recipe `+` and planned-meal Move actions open a focus-trapped day/meal picker. Escape and backdrop clicks close it, and native controls provide the keyboard/touch path.
- New focus and transition behavior respects `prefers-reduced-motion`.

## Verification

- Production Angular build passed and the Docker frontend was redeployed.
- All **28** drop targets were registered after pickup.
- Whole-card pickup produced the CDK source and preview states with **zero** remaining `cdkDragHandle` restrictions.
- Lunch drag: one affinity row, three dimmed rows, and zero disabled dimmed targets.
- At 390 px in explicit Grid view, the calendar measured 366 px client width and 804 px scroll width; edge dragging moved from `scrollLeft = 0` to the 438 px maximum.
- Entered target: exactly one active slot, inline cue contained within the slot, and drag preview remained visible.
- Incremental exit to the top bar cleared the active target before release and produced no API mutation or undo toast.
- Temporary recipe sequence persisted correctly: 8 servings → add (7) → atomic move (7) → remove (8) → undo (7). The sidebar removal drop path produced the same remove/undo result.
- The picker auto-focused its day control; add, move, remove, and Undo actions were all reachable as native focusable controls.
- The temporary recipe and entries were removed after verification.

## Screenshots

- [1440×900](ui-phase-2/after-1440x900.png)
- [1280×800](ui-phase-2/after-1280x800.png)
- [390×844](ui-phase-2/after-390x844.png)

No dependency was added. The existing Angular component-style budget was adjusted from 27/32 kB to 34/38 kB because the compiled component stylesheet is 33.03 kB.
