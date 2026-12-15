import type { PublicTeam } from '@club/shared'

// Positive values select members, negative values select teachers, zero selects the whole team.
export function ownerFields(value: number) {
  return { owner: value > 0 ? value : null, teacher: value < 0 ? -value : null }
}

export function ownerOptions(
  team: PublicTeam,
  award: boolean,
  submitter: number | null,
  teachers: PublicTeam['people'] = [],
) {
  return [
    { value: 0, label: award ? `团队证书 · ${team.name}` : '全队公共' },
    ...team.people.map((p) => ({ value: p.id, label: p.name + (p.id === submitter ? '（本人）' : '') })),
    ...(award ? teachers.map((p) => ({ value: -p.id, label: `指导老师 · ${p.name}` })) : []),
  ]
}
