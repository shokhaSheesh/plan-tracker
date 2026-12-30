const icon = (d: string) => () => (
  <svg className="icon" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
)
export const Down = icon('M4.5 7 9 11.5 13.5 7')
export const Left = icon('M11 4.5 6.5 9l4.5 4.5')
export const Right = icon('M7 4.5 11.5 9 7 13.5')
export const Check = icon('M3.5 9.5 7 13l7.5-8')
export const Close = icon('M5 5l8 8M13 5l-8 8')
export const Calendar = icon('M3 6.5h12M3 4.5h12v10.5H3zM6 2.5v3M12 2.5v3')
export const Search = icon('M8 13A5 5 0 1 0 8 3a5 5 0 0 0 0 10ZM12 12l3.5 3.5')
export const Eye = icon('M1.5 9S4 4 9 4s7.5 5 7.5 5-2.5 5-7.5 5S1.5 9 1.5 9ZM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z')
export const EyeOff = icon('M1.5 9S4 4 9 4s7.5 5 7.5 5-2.5 5-7.5 5S1.5 9 1.5 9ZM3 15.5 15 2.5')
export const Pencil = icon('M3 15l.8-3.4L12 3.4l2.6 2.6-8.2 8.2L3 15Z')
