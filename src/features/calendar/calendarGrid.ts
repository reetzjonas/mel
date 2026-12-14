/*
 * The days a calendar view shows. Weeks start on Monday, and every step is a
 * calendar day (setDate), never 24 hours of milliseconds — across a DST
 * change a day is 23 or 25 hours long, and adding a fixed amount would land
 * on the wrong date or repeat one.
 */

/** 6 weeks starting on the Monday on/before the 1st of the anchor's month. */
export function monthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const start = new Date(first)
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7))
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return d
  })
}

/** The Monday-to-Sunday week the anchor falls in. */
export function weekGrid(anchor: Date): Date[] {
  const start = new Date(anchor)
  start.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return d
  })
}
