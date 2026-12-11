/** Only text-producing operations may finish without an image file. */
export function isTextImageResult(job: { operation?: string; textOutput?: Record<string, unknown>; results?: unknown[] }): boolean {
  return (job.operation === 'describe' || job.operation === 'shorten') &&
    !job.results?.length && !!job.textOutput && Object.keys(job.textOutput).length > 0
}
