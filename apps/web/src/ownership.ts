import type { NamedPerson, Registration, PublicRegistration } from '@club/shared'

export const wholeTeam = 'team'
export function ownerFields(value: string) {
  if (value.startsWith('teacher/')) return { owner: null, teacher: value.slice('teacher/'.length) }
  return { owner: value === wholeTeam ? null : value, teacher: null }
}

export function participant(r: Registration, people: NamedPerson[]): PublicRegistration {
  if (r.kind === 'individual') return { kind: r.kind, id: r.id, name: r.name, member: r.member }
  return {
    kind: r.kind,
    id: r.id,
    name: r.name,
    teamDeleted: r.team === null,
    people: r.people.map((id) => ({ id, name: r.aliases[id] || people.find((p) => p.id === id)!.name })),
  }
}

export function ownerOptions(
  registration: PublicRegistration,
  award: boolean,
  submitter: string | null,
  teachers: NamedPerson[] = [],
) {
  const students =
    registration.kind === 'individual'
      ? [{ value: registration.member, label: registration.name }]
      : [
          ...(registration.teamDeleted
            ? []
            : [{ value: wholeTeam, label: award ? `团队证书 · ${registration.name}` : '全队公共' }]),
          ...registration.people.map((p) => ({
            value: p.id,
            label: p.name + (p.id === submitter ? '（本人）' : ''),
          })),
        ]
  return [
    ...students,
    ...(award ? teachers.map((p) => ({ value: 'teacher/' + p.id, label: `指导老师 · ${p.name}` })) : []),
  ]
}
