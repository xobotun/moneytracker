/** `rows`, in order, grouped by their day: a run of rows on one day is one group (the Transactions list and a budget's page). */
export function groupByDay<R>(
  rows: readonly R[],
  dayOf: (row: R) => string,
): { day: string; rows: R[] }[] {
  const result: { day: string; rows: R[] }[] = []
  for (const row of rows) {
    const day = dayOf(row)
    const last = result[result.length - 1]
    if (last?.day === day) last.rows.push(row)
    else result.push({ day, rows: [row] })
  }
  return result
}
