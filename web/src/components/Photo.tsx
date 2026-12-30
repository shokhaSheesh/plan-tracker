import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { pictureUrl } from '../lib/pictures'

/** A plan's photo. Holds its place while it loads. */
export function Photo({ address, alt }: { address: string; alt: string }) {
  const [shown, setShown] = useState<{ address: string; url: string } | null>(null)
  useEffect(() => {
    let current = true
    pictureUrl(address, api.picture).then((url) => { if (current) setShown({ address, url }) }, () => undefined)
    return () => { current = false }
  }, [address])
  return shown?.address === address ? <img src={shown.url} alt={alt} /> : <span className="img" />
}
