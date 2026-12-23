export function selectAccountsForPrePublishCheck(selectedAccounts, accountCheckMode) {
  if (!Array.isArray(selectedAccounts) || selectedAccounts.length === 0) return []
  const seen = new Set()
  const unique = []
  for (const account of selectedAccounts) {
    if (!account || seen.has(account.id)) continue
    seen.add(account.id)
    unique.push(account)
  }
  if (accountCheckMode === 'pre-publish') {
    return unique
  }
  return unique.filter(account => account.status !== '正常')
}
