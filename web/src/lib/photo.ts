import { api } from './api'
import type { Plan } from './types'

const MAX = 900

/** Shrinks a picture, so pages open fast and backups stay small. */
export async function readPhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file)
  const scale = Math.min(1, MAX / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no picture'))), 'image/jpeg', 0.72)
  })
}

const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/** Puts the pictures themselves into the plans, so a backup file is complete on its own. */
export const withPhotos = (plans: Plan[]): Promise<Plan[]> => Promise.all(plans.map(async (plan) => {
  if (!plan.photo) return plan
  return { ...plan, photo: await toDataUrl(await api.picture(plan.photo)) }
}))
