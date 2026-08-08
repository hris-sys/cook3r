# Phase 4 — safer, list-first recipe management

## Result

- The manager opens on the recipe collection; the editor is absent until **New recipe** or **Edit** is chosen.
- The inline editor appears above the collection, is capped at 360 px, and follows Name → Meal time → Servings → Emoji.
- Name-aware emoji suggestions remain automatic until a person explicitly chooses or clears an emoji. Quick picks are primary, with an expanded built-in palette for the long tail.
- Per-row Edit and Delete controls moved behind a labelled overflow disclosure. The trigger reveals on hover or keyboard focus and remains visible on coarse-pointer devices.
- Every recipe reports a global `Used in N planned meal(s)` count. Delete always opens an inline confirmation that shows the count; recipes in use cannot be deleted.
- The API calculates usage across all weeks, locks the recipe during deletion, and returns HTTP 409 if any planned entry still references it. List, create, update, slot, move, and week-plan responses preserve the count.
- The manager traps focus, initially focuses **New recipe**, autofocuses Name only when an editor opens, closes from Escape/backdrop/X, and restores focus to the Manage trigger. Nested palette, action, and confirmation disclosures unwind before the panel.
- New controls have visible focus treatments and reduced-motion behavior.

## Verification

- Backend compilation and the production backend Docker build passed.
- An isolated API round trip scheduled one temporary recipe in two different weeks: list, update, and nested plan responses all reported count 2; delete returned 409 without mutation; clearing both entries restored count 0 and allowed deletion. Temporary data was removed.
- The production Angular build passed at 487.50 kB initial bundle size.
- The component stylesheet compiles at approximately 40.7 kB. The intentional component-style budget is now 44/50 kB; decomposing the established single AppComponent solely for the budget was outside this phase.
- Static accessibility and source review passed for list-first rendering, form order/width, focus trapping and return, usage copy, blocked deletion, touch-visible actions, popup positioning, and reduced motion.
- Automated tests were not run, following the project direction. The existing deletion test was updated to describe the new blocked-while-used contract.

No migration or dependency was added. The database cascade remains a fallback for direct database access, while the application API consistently enforces the safer block policy.
