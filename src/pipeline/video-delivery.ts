import { receiveMedia, receiveMediaFile, type DeliveryOptions } from './media-delivery.ts'
import type { Job } from '../gateway/types.ts'
export type { MediaAttempt as VideoAttempt } from './media-delivery.ts'

export async function receiveVideo(job: Job, validate: (bytes: Uint8Array) => Promise<void>, options: DeliveryOptions = {}) {
  return receiveMedia('videos', job.id, [job.media?.url || '/v1/videos/jobs/' + job.id + '/video', ...(job.media?.fallbackUrl ? [job.media.fallbackUrl] : [])], validate, options)
}

export async function receiveVideoFile(job: Job, validate: (path: string) => Promise<void>, options: DeliveryOptions = {}) {
  return receiveMediaFile('videos', job.id, [job.media?.url || '/v1/videos/jobs/' + job.id + '/video', ...(job.media?.fallbackUrl ? [job.media.fallbackUrl] : [])], validate, options)
}
