function allocateAutoGoMember(pool, wantedMember, preferenceOrder, members, HttpsError) {
  if (!members.length) throw new HttpsError("failed-precondition", "pool has no members");
  const maxParticipants = Math.max(0, Number(pool.maxParticipants) || 0);
  const currentTotal = Math.max(0, Number(pool.totalCount) || 0);
  if (maxParticipants && currentTotal >= maxParticipants) {
    throw new HttpsError("resource-exhausted", "total participant limit reached");
  }
  const defaultCap = members.length === 5 ? 4 : members.length === 4 ? 5 : 0;
  const caps = { ...(pool.memberCaps || {}) };
  const counts = { ...(pool.memberCounts || {}) };
  members.forEach((member) => {
    caps[member] = Number(caps[member]) || defaultCap;
    counts[member] = Number(counts[member]) || 0;
  });
  const autoReplenish = pool.autoReplenish !== false;
  const order = Array.isArray(preferenceOrder) && preferenceOrder.length
    ? preferenceOrder.filter((member) => members.includes(member))
    : (wantedMember ? [wantedMember] : []);
  if (!order.length) throw new HttpsError("invalid-argument", "unknown member");

  let assigned = null;
  let assignedRank = 0;
  for (let i = 0; i < order.length; i += 1) {
    const candidate = order[i];
    if (autoReplenish && caps[candidate] > 0 && counts[candidate] >= caps[candidate]) {
      caps[candidate] = counts[candidate] + 1;
    }
    if (caps[candidate] && counts[candidate] < caps[candidate]) {
      assigned = candidate;
      assignedRank = i + 1;
      break;
    }
  }
  if (!assigned) throw new HttpsError("resource-exhausted", "member slots are full");

  counts[assigned] += 1;
  if (autoReplenish && counts[assigned] >= caps[assigned]) {
    caps[assigned] += 1;
  }
  const capacityTotal = members.reduce((sum, member) => sum + caps[member], 0);
  const targetParticipants = autoReplenish
    ? capacityTotal
    : Number(pool.targetParticipants) || capacityTotal;
  return { assigned, assignedRank, preferenceOrder: order, caps, counts, targetParticipants, members };
}

module.exports = { allocateAutoGoMember };
