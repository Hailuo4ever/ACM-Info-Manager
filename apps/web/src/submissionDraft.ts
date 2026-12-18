import { attachment, id, z, type Kind, type PublicItem } from '@club/shared'

const group = z.object({
  batch: id,
  files: z.array(attachment),
  values: z.object({
    owner: z.string().optional(),
    category: z.string().optional(),
    custom: z.string().optional(),
    awardDate: z.string().optional(),
    amount: z.string().optional(),
    note: z.string().optional(),
    reported: z.boolean().optional(),
  }),
})
const draft = z.object({ started: z.number(), groups: z.array(group).min(1) })
// Keep single-item drafts and their staged upload IDs usable after the upgrade.
const savedDraft = draft.or(
  group.extend({ started: z.number() }).transform(({ started, ...item }) => ({ started, groups: [item] })),
)
export type SubmissionGroup = z.infer<typeof group>
export type SubmissionDraft = z.infer<typeof draft>

export const entryDraft = (slug: string, registration: string, person: string, type: Kind) =>
  `collection/${slug}/${registration}/${person}/${type}`
export const supplementDraft = (receipt: string, item: PublicItem) =>
  `supplement/${receipt}/${item.id}/${item.version}`

// Temporary uploads are collected by the server after 24 hours, even if the form is still being edited.
const lifetime = 24 * 60 * 60 * 1000

export function readDraft(key: string) {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const result = savedDraft.safeParse(JSON.parse(raw))
    if (result.success && Date.now() - result.data.started < lifetime) return result.data
    sessionStorage.removeItem(key)
  } catch {
    // A malformed or inaccessible draft must not prevent starting a new submission.
  }
}

export function storeDraft(key: string, data?: SubmissionDraft) {
  try {
    if (data) sessionStorage.setItem(key, JSON.stringify(data))
    else sessionStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
