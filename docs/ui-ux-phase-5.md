# Phase 5 — week-level value

## Open decision resolved before implementation

F1 ("copy last week") implies scheduling every recipe from the source week into
the target week again. Recipe inventory (`total_servings`) is a shared,
non-renewing counter — one scheduled slot, anywhere, in any week, permanently
consumes one serving until that slot is cleared. Cloning last week's plan
would therefore need a *second* serving for every repeated recipe, and would
routinely fail (partially or fully) for exactly the repeated weekly meals this
feature exists to help with, breaking the "copying a week produces an
identical plan" acceptance criterion.

This was flagged rather than guessed, per the plan's rule 3. The resolution:
**bulk week operations (copy, clear, and their undos) do not touch recipe
inventory.** Only manual, single-slot actions (drag-and-drop, the keyboard add
path, direct API slot calls) consume or restore a serving, exactly as before.

This needed one small, deliberate data-model addition: `MealPlanEntry` gained
a `consumes_serving` boolean (migration `20260808_0004`). It records whether
*that specific scheduled instance* was a manual (inventory-consuming)
assignment or a bulk (inventory-neutral) one, so a later single-slot action
that displaces or clears it knows whether to restore a serving. Manually
reassigning a different recipe onto a bulk-populated slot converts it into a
consuming assignment from that point on; re-dropping the same recipe onto its
own slot remains the pre-existing inventory no-op.

## Result

- **F1 — Copy last week.** A header action clones last week's plan into the
  current week via one atomic API call. If the target week already has
  planned meals, a confirm dialog states how many will be replaced; undo
  restores the exact prior state (recipe per slot) via the same bulk
  primitive. If last week is empty, the action reports that instead of doing
  nothing silently.
- **F2 — Coverage metric.** The prior "0 meals · 0 planned servings" summary
  had already been stripped from the template in an earlier phase (only a
  dead `plannedMealCount` getter remained); this phase reintroduces a
  meaningful stat in its place: **"N of 28 slots filled"** with a thin
  progress bar, plus a secondary "N recipes in rotation" (distinct recipes
  scheduled this week).
- **F3 — Clear week.** A header action clears every occupied slot in the
  current week via the same bulk primitive, gated by a confirm dialog (shown
  only when the week has meals; the button is disabled when it's already
  empty) and reversible with undo.
- **F4 — Today + date picker.** The "This week" reset button already existed
  from an earlier phase. This phase adds a date picker: the week-range label
  is now a disclosure button that reveals a native `<input type="date">`;
  picking a date jumps to the containing week (Monday–Sunday).
- Copy, clear, and undo all reuse one new backend primitive,
  `PUT /api/meal-plan/week`, rather than three separate endpoints — it
  bulk-replaces a week's occupied slots (entries omitted from the payload are
  cleared) in one transaction, inventory-neutral throughout.
- New controls (bulk-action buttons, the confirm dialog, the date-picker
  disclosure, the coverage bar) are keyboard-reachable with visible focus
  rings, and the confirm dialog traps focus, autofocuses its primary action,
  closes on Escape/backdrop, and returns focus to its trigger — consistent
  with the manager dialog's existing pattern.

## Verification

- Backend: 11 pytest cases pass (3 new: bulk-apply is inventory-neutral and
  clears omitted slots; validation of out-of-week dates, duplicate slots, and
  unknown recipe ids; manually reassigning a bulk-populated slot starts
  consuming/restoring inventory correctly). `alembic upgrade head` /
  `downgrade -1` round-trip cleanly against a fresh SQLite database.
- The migration and the full stack were also exercised against real
  PostgreSQL via `docker compose up --build`, including a direct
  `PUT /api/meal-plan/week` call and inspecting `total_servings` before/after.
- End-to-end (Playwright against the Angular dev server, backend on
  PostgreSQL): copy into an empty target skips the confirm and applies
  immediately; copy into a non-empty target shows the confirm dialog with
  correct singular/plural copy, sets initial focus on the primary action,
  closes on Escape, and returns focus to the trigger; confirming replaces the
  week and offers undo; undo restores the exact prior coverage; clear week
  behaves the same way; copying when last week is empty shows a message
  instead of a silent no-op.
- Fixed one real bug found during this verification: the date-picker's
  outside-click handler and its own opening click both fired against
  `document:click` in the same tick, and the popover wasn't in the DOM yet
  when the outside-click check ran, so it closed itself immediately after
  opening. Fixed by scoping the outside-click check to the button+popover's
  shared wrapper (`.week-label-row`), the same pattern already used by the
  existing emoji-picker popover.
- Production Angular build passes at 501.35 kB initial bundle size. The
  component stylesheet compiles to 43.94 kB, back under the 44 kB warning
  budget (some new styles were merged into existing near-identical button
  rules — e.g. the bulk-action buttons share `.sidebar-toggle-button`'s base
  styles — instead of being duplicated).
- No new dependency was added.

## Screenshots

- [1440×900](ui-phase-5/after-1440x900.png)
- [1280×800](ui-phase-5/after-1280x800.png)
- [390×844](ui-phase-5/after-390x844.png)
- [Date picker, 1440×900](ui-phase-5/date-picker-1440x900.png)
- [Date picker, 1280×800](ui-phase-5/date-picker-1280x800.png)
- [Copy-last-week confirm](ui-phase-5/copy-confirm-1440x900.png)
- [Copy-last-week, empty source week](ui-phase-5/copy-empty-source-1440x900.png)
- [Clear-week confirm](ui-phase-5/clear-confirm-1440x900.png)
