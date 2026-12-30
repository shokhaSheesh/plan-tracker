import { expect, it } from 'vitest'
import cases from '../../../api/internal/server/testdata/funding.json'
import { checkFunding } from './afford'
import { fromISO } from './dates'
import type { Plan, Settings } from './types'

// The API repeats these rules for agents. afford_test.go checks the same cases.
it('answers the shared cases the same as the API', () => {
  for (const c of cases) {
    const f = checkFunding(c.plans as Plan[], c.capacity as NonNullable<Settings['capacity']>, c.som, fromISO(c.now), c.payday)!
    expect({
      fits: f.fits, spare: f.spare, nextOn: f.nextOn,
      rows: f.rows.map((r) => ({ id: r.plan.id, moveTo: r.moveTo, dues: (r.moved ?? r.plan).items.map((i) => i.due), impossible: r.impossible, next: r.next, nextOwn: r.nextOwn, startsOn: r.startsOn })),
    }).toEqual(c.want)
  }
})
