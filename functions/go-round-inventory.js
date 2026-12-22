const DEFAULT_INITIAL_SLOTS_PER_MEMBER = 3;

function goCurrentRound(counts, members, initialSlotsPerMember = DEFAULT_INITIAL_SLOTS_PER_MEMBER) {
  const ids = members.map((member) => member.id);
  const parsedInitialSlots = Number(initialSlotsPerMember);
  const initialSlots = Number.isSafeInteger(parsedInitialSlots) && parsedInitialSlots > 0
    ? parsedInitialSlots
    : DEFAULT_INITIAL_SLOTS_PER_MEMBER;
  if (!ids.length) {
    return { round: 1, counts: {}, remainingMembers: 0 };
  }
  const safeCounts = Object.fromEntries(ids.map((id) => [
    id,
    Math.max(0, Math.floor(Number(counts[id]) || 0))
  ]));
  const round = Math.max(initialSlots, Math.min(...ids.map((id) => safeCounts[id])) + 1);
  return {
    round,
    counts: safeCounts,
    remainingMembers: ids.filter((id) => safeCounts[id] < round).length
  };
}

function goRoundUnavailableMemberIds(soldCounts, items, round) {
  return (Array.isArray(items) ? items : [])
    .map((item) => String(item?.memberId || ""))
    .filter((memberId) => memberId && (Number(soldCounts[memberId]) || 0) >= round);
}

function goRoundActiveStatusDelta(wasActive, willBeActive) {
  if (wasActive === willBeActive) return 0;
  return willBeActive ? 1 : -1;
}

function applyGoRoundOrderInventoryDelta(soldCounts, items, delta) {
  const nextCounts = { ...soldCounts };
  const direction = Math.sign(Number(delta));
  if (!direction) return nextCounts;
  (Array.isArray(items) ? items : []).forEach((item) => {
    const memberId = String(item?.memberId || "");
    if (!memberId || !(memberId in nextCounts)) return;
    const quantity = Math.max(0, Math.floor(Number(item?.qty) || 0));
    nextCounts[memberId] = Math.max(0, nextCounts[memberId] + direction * quantity);
  });
  return nextCounts;
}

module.exports = {
  DEFAULT_INITIAL_SLOTS_PER_MEMBER,
  applyGoRoundOrderInventoryDelta,
  goCurrentRound,
  goRoundActiveStatusDelta,
  goRoundUnavailableMemberIds
};
