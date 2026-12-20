export function isCampaignMemberSelected(memberId, selectedMemberIds) {
  return !Array.isArray(selectedMemberIds)
    || selectedMemberIds.some((selectedId) => String(selectedId) === String(memberId));
}
