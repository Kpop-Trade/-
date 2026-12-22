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

module.exports = { DEFAULT_INITIAL_SLOTS_PER_MEMBER, goCurrentRound };
