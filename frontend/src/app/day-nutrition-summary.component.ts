import { Component, Input, computed, signal } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

import { MealPlanEntry } from './models/meal-planner.models';

/** Atwater factors — fiber is reported separately, not counted as calories. */
const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9 } as const;

type MacroKey = 'protein' | 'carbs' | 'fat';

interface MacroSlice {
  key: MacroKey;
  /** Short label used in the legend and the tooltip. */
  label: string;
  color: string;
  grams: number;
  kcal: number;
  /** Share of the day's calories, 0–1. */
  share: number;
  path: string;
  /** Unit vector along the slice's mid-angle, for the hover "explode". */
  offsetX: number;
  offsetY: number;
}

// Categorical palette, fixed order, never cycled. Verified with the dataviz
// validator against the app's #fdfcf8 surface: passes the lightness band,
// chroma floor, CVD separation (worst adjacent ΔE 13.5 protan) and the
// normal-vision floor. The amber sits just under 3:1 contrast, which the
// always-present legend below the chart discharges.
const MACRO_COLORS: Record<MacroKey, string> = {
  protein: '#158c4a',
  carbs: '#dba21c',
  fat: '#a34430',
};

const MACRO_LABELS: Record<MacroKey, string> = {
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
};

const SIZE = 100;
const CENTER = SIZE / 2;
const OUTER = 42;
const INNER = 24;

@Component({
  selector: 'app-day-nutrition-summary',
  standalone: true,
  imports: [MatTooltipModule],
  templateUrl: './day-nutrition-summary.component.html',
  styleUrl: './day-nutrition-summary.component.scss',
})
export class DayNutritionSummaryComponent {
  private readonly entriesSignal = signal<readonly MealPlanEntry[]>([]);

  @Input({ required: true })
  set entries(value: readonly MealPlanEntry[]) {
    this.entriesSignal.set(value ?? []);
  }

  readonly viewBox = `0 0 ${SIZE} ${SIZE}`;
  readonly center = CENTER;
  readonly outerRadius = OUTER;
  readonly innerRadius = INNER;

  readonly hoveredKey = signal<MacroKey | null>(null);

  readonly totals = computed(() => {
    let protein = 0;
    let carbs = 0;
    let fat = 0;
    let fiber = 0;
    for (const entry of this.entriesSignal()) {
      protein += entry.recipe.protein_per_serving ?? 0;
      carbs += entry.recipe.carbs_per_serving ?? 0;
      fat += entry.recipe.fat_per_serving ?? 0;
      fiber += entry.recipe.fiber_per_serving ?? 0;
    }
    const kcal =
      protein * KCAL_PER_GRAM.protein +
      carbs * KCAL_PER_GRAM.carbs +
      fat * KCAL_PER_GRAM.fat;
    return { protein, carbs, fat, fiber, kcal };
  });

  readonly slices = computed<MacroSlice[]>(() => {
    const { protein, carbs, fat, kcal } = this.totals();
    if (kcal <= 0) {
      return [];
    }
    const raw: Array<{ key: MacroKey; grams: number; kcal: number }> = [
      { key: 'protein', grams: protein, kcal: protein * KCAL_PER_GRAM.protein },
      { key: 'carbs', grams: carbs, kcal: carbs * KCAL_PER_GRAM.carbs },
      { key: 'fat', grams: fat, kcal: fat * KCAL_PER_GRAM.fat },
    ];

    const drawn = raw.filter((slice) => slice.kcal > 0);
    const slices: MacroSlice[] = [];
    let angle = -Math.PI / 2; // start at 12 o'clock

    for (const slice of drawn) {
      const share = slice.kcal / kcal;
      const sweep = share * Math.PI * 2;
      const mid = angle + sweep / 2;
      slices.push({
        key: slice.key,
        label: MACRO_LABELS[slice.key],
        color: MACRO_COLORS[slice.key],
        grams: slice.grams,
        kcal: slice.kcal,
        share,
        // A lone slice is a full ring, which an arc path cannot express.
        path:
          drawn.length === 1
            ? this.fullRingPath()
            : this.donutSlicePath(angle, angle + sweep),
        offsetX: Math.cos(mid),
        offsetY: Math.sin(mid),
      });
      angle += sweep;
    }
    return slices;
  });

  readonly hasData = computed(() => this.totals().kcal > 0);

  formatKcal(value: number): string {
    return `${Math.round(value)}`;
  }

  formatGrams(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
  }

  sliceTooltip(slice: MacroSlice): string {
    return `${slice.label} ${this.formatGrams(slice.grams)}g · ${Math.round(
      slice.share * 100,
    )}%`;
  }

  onEnter(key: MacroKey): void {
    this.hoveredKey.set(key);
  }

  onLeave(): void {
    this.hoveredKey.set(null);
  }

  private fullRingPath(): string {
    const { center: c } = this;
    return [
      `M ${c} ${c - OUTER}`,
      `A ${OUTER} ${OUTER} 0 1 1 ${c - 0.01} ${c - OUTER}`,
      `Z`,
      `M ${c} ${c - INNER}`,
      `A ${INNER} ${INNER} 0 1 0 ${c - 0.01} ${c - INNER}`,
      `Z`,
    ].join(' ');
  }

  private donutSlicePath(start: number, end: number): string {
    const c = CENTER;
    const largeArc = end - start > Math.PI ? 1 : 0;
    const ox1 = c + OUTER * Math.cos(start);
    const oy1 = c + OUTER * Math.sin(start);
    const ox2 = c + OUTER * Math.cos(end);
    const oy2 = c + OUTER * Math.sin(end);
    const ix2 = c + INNER * Math.cos(end);
    const iy2 = c + INNER * Math.sin(end);
    const ix1 = c + INNER * Math.cos(start);
    const iy1 = c + INNER * Math.sin(start);
    return [
      `M ${ox1} ${oy1}`,
      `A ${OUTER} ${OUTER} 0 ${largeArc} 1 ${ox2} ${oy2}`,
      `L ${ix2} ${iy2}`,
      `A ${INNER} ${INNER} 0 ${largeArc} 0 ${ix1} ${iy1}`,
      `Z`,
    ].join(' ');
  }
}
