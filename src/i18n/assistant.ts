import type { SupportedLocale } from './locale.ts'

/** A per-run default, not a request to translate existing creative material. */
export function assistantLanguageInstruction(locale: SupportedLocale): string {
  const language = locale === 'en' ? 'English' : 'Simplified Chinese'
  return [
    '## User-facing language',
    'The interface language for this run is ' + language + '.',
    'Use it as the default for explanations, questions, and new creative work only when the user has not specified a language and the existing conversation does not establish a different one.',
    'An explicit user language request and the established language of existing creative work take precedence over this default.',
    'Preserve quotations, user-authored material, names, file paths, model IDs, JSON keys, tool arguments, reference tokens, and protocol markers in their original form.',
  ].join('\n')
}
