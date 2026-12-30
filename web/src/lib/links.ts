/** A full web address, or null. Only http and https, so a link can never run code. */
export function safeUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') ? url.href : null
  } catch {
    return null
  }
}

/** "uzum.uz/product/macbook" from a full address */
export function shortUrl(url: string): string {
  const { hostname, pathname } = new URL(url)
  let path = pathname === '/' ? '' : pathname
  try { path = decodeURI(path) } catch { /* keep it encoded */ }
  const text = hostname.replace(/^www\./, '') + path
  return text.length > 48 ? `${text.slice(0, 47)}…` : text
}
