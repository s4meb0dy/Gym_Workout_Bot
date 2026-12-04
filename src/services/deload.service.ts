import { prisma } from "../db/client";
import { NON_WORKING_GROUPS } from "./analytics.service";

/**
 * Після стількох повних тижнів поспіль радимо розвантажувальний: 4 тижні роботи + 1 легкий.
 * Під кінець довшого блоку втома накопичується настільки, що «ловиться» застуда.
 */
export const DELOAD_AFTER_WEEKS = 4;
/** Тиждень легкий, якщо робочих підходів менше цієї частки від запланованих програмою. */
const LIGHT_WEEK_SETS_RATIO = 0.75;
const WEEKS_BACK = 12;
const DAY_MS = 86400000;

export interface DeloadStatus {
  /** Повних тренувальних тижнів поспіль від останнього легкого / пропущеного. */
  weeksInARow: number;
  due: boolean;
  advice: string | null;
}

export interface WeekLoad {
  sessions: number;
  /** Робочі підходи (без розминки й постави). */
  sets: number;
}

function weeksWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "тиждень";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "тижні";
  return "тижнів";
}

function weekStart(date: Date): number {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.getTime();
}

/**
 * Тиждень легкий (розвантаження, хвороба, відпустка), якщо тренувань менше ~60% від звичного
 * (медіана) або робочих підходів менше 75% від запланованих: на розвантаженні тренувань стільки ж,
 * а підходів — 2 замість 3–4. Рахуємо повні тижні поспіль після останнього легкого.
 */
export function countWeeksInARow(weeks: WeekLoad[], plannedSetsPerWeek = 0): number {
  if (weeks.length === 0) return 0;
  const sorted = weeks.map((w) => w.sessions).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // Без стабільного графіка (менше 2 тренувань на тиждень) розвантаження не потрібне.
  if (median < 2) return 0;
  let streak = 0;
  for (let i = weeks.length - 1; i >= 0; i--) {
    const { sessions, sets } = weeks[i];
    const lightBySessions = sessions === 0 || sessions < median * 0.6;
    const lightBySets = plannedSetsPerWeek > 0 && sets < plannedSetsPerWeek * LIGHT_WEEK_SETS_RATIO;
    if (lightBySessions || lightBySets) break;
    streak++;
  }
  return streak;
}

/**
 * @param includeCurrentWeek для недільного підсумку: тиждень уже фактично завершено,
 * тож рахуємо і його — і порада стосується наступного тижня.
 */
export async function getDeloadStatus(
  userId: string,
  { includeCurrentWeek = false }: { includeCurrentWeek?: boolean } = {},
): Promise<DeloadStatus> {
  const end = weekStart(new Date()) + (includeCurrentWeek ? 7 * DAY_MS : 0);
  const from = end - WEEKS_BACK * 7 * DAY_MS;

  const [sessions, exercises] = await Promise.all([
    prisma.workoutSession.findMany({
      where: { userId, completedAt: { gte: new Date(from), lt: new Date(end) } },
      select: { completedAt: true, sets: { select: { reps: true, exercise: { select: { muscleGroup: true } } } } },
    }),
    prisma.exercise.findMany({ where: { targetSets: { gt: 0 } }, select: { targetSets: true, muscleGroup: true } }),
  ]);

  const plannedSets = exercises
    .filter((e) => !NON_WORKING_GROUPS.has(e.muscleGroup))
    .reduce((sum, e) => sum + e.targetSets, 0);

  const weeks: WeekLoad[] = Array.from({ length: WEEKS_BACK }, () => ({ sessions: 0, sets: 0 }));
  for (const s of sessions) {
    const index = Math.floor((weekStart(s.completedAt!) - from) / (7 * DAY_MS));
    if (index < 0 || index >= WEEKS_BACK) continue;
    weeks[index].sessions += 1;
    weeks[index].sets += s.sets.filter((x) => x.reps > 0 && !NON_WORKING_GROUPS.has(x.exercise.muscleGroup)).length;
  }

  const weeksInARow = countWeeksInARow(weeks, plannedSets);
  const due = weeksInARow >= DELOAD_AFTER_WEEKS;
  return {
    weeksInARow,
    due,
    advice: due
      ? `${weeksInARow} ${weeksWord(weeksInARow)} поспіль без розвантаження — час для легкого тижня: ті самі робочі ваги, ` +
        "2 підходи замість 3–4, 3 повтори в запасі, без відмови й дотисків; бокс і кікбокс у пів сили. " +
        "Втома спаде, імунітет не просяде, а сила після нього піде вгору."
      : null,
  };
}
