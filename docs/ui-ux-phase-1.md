# Phase 1 — transposed, dense week

## Result

- Desktop grid axes are transposed: meal times are rows and Monday–Sunday are columns.
- The grid uses a label column plus `repeat(7, minmax(0, 1fr))` day columns.
- Empty slots are 52 px dense dashed cells with a hover/focus `+` and no repeated instructional copy.
- Day headers show the weekday above the date; the current day receives a tinted full column.
- Day headers and meal labels are sticky inside the calendar scroller.
- Planned meals render emoji and a single-line ellipsized name. Remaining servings appear on hover/focus, while the full name and serving detail are available through `title`.
- An accessible Grid/List toggle is available. Narrow viewports default to the day-grouped List view and retain the tap-to-select placement path.

## Acceptance measurements

- Baseline grid height at 1440×900: **961 px**.
- Phase 1 grid height at 1440×900: **280 px**.
- Reduction: **70.9%**.
- Document height at 1440×900: **900 px**, so the full week is above the fold.
- The grid registered all **28** Angular CDK drop targets after transposition.
- A temporary 57-character recipe name measured 388 px of content in a 39 px rendered name area with `text-overflow: ellipsis`; the grid width did not grow.
- Exact 390×844 emulation selected List view and measured `scrollWidth === clientWidth === 390`, with no page-level horizontal overflow.

## Screenshots

- [1440×900](ui-phase-1/after-1440x900.png)
- [1280×800](ui-phase-1/after-1280x800.png)
- [390×844](ui-phase-1/after-390x844.png)

No new dependency was added.
