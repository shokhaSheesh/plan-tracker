// Pictures already loaded, by address. An address always means the same picture, so each loads once.
const loaded = new Map<string, Promise<string>>()

/** Gives an address that an <img> can show. */
export function pictureUrl(address: string, load: (address: string) => Promise<Blob>): Promise<string> {
  let url = loaded.get(address)
  if (!url) {
    url = load(address).then((picture) => URL.createObjectURL(picture))
    loaded.set(address, url)
    // A failed try is not kept.
    url.catch(() => loaded.delete(address))
  }
  return url
}

export function forgetPictures() {
  for (const url of loaded.values()) url.then((u) => URL.revokeObjectURL(u), () => undefined)
  loaded.clear()
}
