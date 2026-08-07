# Phase 3 — scalable recipe library

## Result

- The recipe filter now includes **All** while recipe creation remains constrained to the four real meal times.
- A labelled, live search filters recipe names locally and composes with every meal-time filter. Clearing it keeps keyboard focus in the search field.
- Available recipes remain ahead of the distinct **Run out** group for every filter and search result.
- The recipe sidebar can be collapsed from the calendar toolbar. Its state persists in guarded local storage, the same control remains reachable for expansion, and the calendar fills the released space.
- Breakfast, lunch, dinner, and snack now share a consistent tint system across library cards, row headings, grid cells, and drag previews.
- The desktop sidebar is viewport-bounded and gives its remaining height to one recipe-list scroller. On narrow screens the list remains horizontally reachable without page-level overflow.
- New controls include visible focus states and respect reduced-motion preferences.

## Acceptance measurements

- A temporary **44-recipe** collection rendered all 44 cards exactly once: 32 available followed by 12 run out.
- A trimmed, mixed-case lunch search returned exactly 11 recipes (8 available and 3 run out); combining the prefix search with Dinner returned the corresponding 11 recipes.
- A run-out-only search returned all 12 disabled run-out cards and no available heading.
- At 1440×900 the recipe list measured 362 px client height and 3416 px scroll height; the final card was reachable at maximum scroll.
- Collapsing the sidebar expanded the calendar from 1017 px to 1339 px, a gain of **322 px**. The preference survived reload and the toolbar control expanded it again.
- At 1280×800, all 44 cards were scroll-reachable with no page overflow.
- At 390×844, all 44 cards were horizontally reachable, the final card intersected the scrollport, and `scrollWidth === clientWidth === 390` for the document.
- Each meal type resolved the same four tint variables on its card, row heading, and slot; the four accent values were distinct.
- All 44 temporary recipes were deleted after verification.

## Screenshots

- [1440×900](ui-phase-3/after-1440x900.png)
- [1280×800](ui-phase-3/after-1280x800.png)
- [390×844](ui-phase-3/after-390x844.png)

No dependency was added. The production Angular build passed and the Docker frontend was redeployed. The compiled component stylesheet is 37.53 kB, below the current 38 kB error budget.
