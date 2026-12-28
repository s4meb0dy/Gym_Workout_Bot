import { prisma } from "../src/db/client";
import { classifyMuscleGroup, workoutProgram } from "./workout-program";

/**
 * v16 → v17, Верх B: 26 → 24 робочі підходи, без втрати історії:
 * - зведення в кросовері → зведення гантелей на похилій лаві (перейменування тієї ж
 *   вправи, тож підходи лишаються), 3 → 2 підходи, одразу після жиму на похилій;
 * - горизонтальна тяга 4 → 3 підходи.
 * Ідемпотентний: повторний запуск лише звіряє день із сідом.
 *
 *   npx tsx prisma/migrate-program-v17.ts --dry
 */
const DRY = process.argv.includes("--dry");
const DAY = 3;
const OLD_FLY = "Зведення в кросовері знизу вгору (верх грудей)";
const NEW_FLY = "Зведення гантелей на похилій лаві (30°)";
const ROW = "Горизонтальна тяга в блоці сидячи (вузький хват)";

function log(message: string) {
  console.log(`${DRY ? "[dry] " : ""}${message}`);
}

async function main() {
  const seedDay = workoutProgram.find((d) => d.dayNumber === DAY);
  const flySeed = seedDay?.exercises.find((e) => e.name === NEW_FLY);
  const rowSeed = seedDay?.exercises.find((e) => e.name === ROW);
  if (!seedDay || !flySeed || !rowSeed) throw new Error(`Day ${DAY} seed is missing the v17 exercises`);

  const day = await prisma.workoutDay.findUniqueOrThrow({ where: { dayNumber: DAY }, include: { exercises: true } });
  const active = day.exercises.filter((e) => e.targetSets > 0);
  const flies = active.filter((e) => e.name === OLD_FLY || e.name === NEW_FLY);
  const rows = active.filter((e) => e.name === ROW);
  if (flies.length !== 1 || rows.length !== 1) {
    throw new Error(`Expected one fly and one row, got ${flies.length} and ${rows.length}`);
  }
  const [fly] = flies;
  const [row] = rows;

  // Після перейменування активні вправи мають точно збігатися з сідом, інакше порядок не вирівняти.
  const names = active.map((e) => (e.id === fly.id ? NEW_FLY : e.name)).sort();
  const seedNames = seedDay.exercises.map((e) => e.name).sort();
  if (names.join("|") !== seedNames.join("|")) {
    throw new Error(`Active exercises differ from seed:\n${names.join("\n")}\n---\n${seedNames.join("\n")}`);
  }

  log(`"${fly.name}" ${fly.targetSets} → "${NEW_FLY}" ${flySeed.targetSets}`);
  log(`"${ROW}" ${row.targetSets} → ${rowSeed.targetSets}`);
  if (DRY) {
    log("Done.");
    return;
  }

  const setsBefore = await prisma.set.count();
  await prisma.$transaction(async (tx) => {
    await tx.exercise.update({
      where: { id: fly.id },
      data: {
        name: NEW_FLY,
        block: flySeed.block,
        targetSets: flySeed.targetSets,
        targetRepsMin: flySeed.targetRepsMin,
        targetRepsMax: flySeed.targetRepsMax,
        muscleGroup: classifyMuscleGroup(NEW_FLY, flySeed.exerciseType),
        progressionStep: flySeed.progressionStep ?? 2,
        restTimeInSeconds: flySeed.restTimeInSeconds,
        baselineWeightMin: flySeed.baselineWeightMin ?? null,
        baselineWeightMax: flySeed.baselineWeightMax ?? null,
        baselineNote: flySeed.baselineNote ?? null,
        technique: flySeed.technique ?? null,
      },
    });
    await tx.exercise.update({ where: { id: row.id }, data: { targetSets: rowSeed.targetSets } });

    // Унікальний індекс (день, порядок): спершу відсуваємо всі вправи дня далеко вниз.
    const all = await tx.exercise.findMany({ where: { workoutDayId: day.id }, orderBy: { orderIndex: "asc" } });
    const offset = Math.max(...all.map((e) => e.orderIndex)) + 1000;
    for (const e of all) {
      await tx.exercise.update({ where: { id: e.id }, data: { orderIndex: e.orderIndex + offset } });
    }

    // Активні — у порядку сіду, архівні — після них.
    let order = 1;
    for (const s of seedDay.exercises) {
      const e = all.find((x) => x.name === s.name && x.targetSets > 0);
      if (!e) throw new Error(`"${s.name}" missing`);
      await tx.exercise.update({ where: { id: e.id }, data: { orderIndex: order++ } });
    }
    for (const e of all.filter((x) => x.targetSets === 0)) {
      await tx.exercise.update({ where: { id: e.id }, data: { orderIndex: order++ } });
    }
  });

  const setsAfter = await prisma.set.count();
  const result = await prisma.exercise.findMany({
    where: { workoutDayId: day.id, targetSets: { gt: 0 } },
    orderBy: { orderIndex: "asc" },
  });
  for (const e of result) {
    log(`#${e.orderIndex} ${e.name} ${e.targetSets}×${e.targetRepsMin}–${e.targetRepsMax} [${e.muscleGroup}]`);
  }
  log(`Sets in history: ${setsBefore} → ${setsAfter}`);
  log("Done.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
