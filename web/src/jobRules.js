// The atlas qualifies individual jobs, even when all rows have the same list
// of jobs. Keep those checks separate from the educational conditions.
export const requiresTechnologistDiploma = job => job==='Медицинский технолог' || job==='Старший медицинский технолог'

export function jobRestriction(rule, job, facts = []) {
  if (rule.closed) return rule.note || 'Приём на должности прекращён.'
  if (!job) return ''

  if (job === 'Врач приемного отделения') {
    return 'Уточните специальность врача в названии должности и проверьте, оказывает ли организация или её подразделение специализированную медицинскую помощь.'
  }
  // I.68·1. The unqualified title «Врач-педиатр» belongs to other rows.
  if (rule.id === 's1-68' && job.startsWith('Врач-педиатр (для оказания')) {
    return 'Проверьте, связана ли работа с помощью в период обучения и воспитания в образовательных организациях, оздоровления или организованного отдыха.'
  }
  // II.3, II.6, II.9, II.10, II.14 and II.32. A matching specialty does
  // not confirm the qualification awarded on the diploma.
  if (requiresTechnologistDiploma(job)) {
    const diploma = facts.some(f => f.type === 'college' && f.name === 'Лабораторная диагностика' && !f.inProgress)
    return diploma
      ? 'Проверьте, указана ли в дипломе СПО по лабораторной диагностике квалификация «Медицинский технолог».'
      : 'Уточните, есть ли диплом СПО по специальности «Лабораторная диагностика» с квалификацией «Медицинский технолог».'
  }
  return ''
}
