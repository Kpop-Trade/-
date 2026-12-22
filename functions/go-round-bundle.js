function normalizeGoMemberName(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/ウォニ/g, "ウォンヒ");
}

function goRoundBundleViolations(campaign, members, soldCounts, items) {
  const saved = campaign?.roundBundleRule;
  if (saved?.enabled === false) return [];
  const targetMembers = Array.isArray(saved?.targetMembers)
    ? saved.targetMembers.map(String).filter(Boolean)
    : ["ウォンヒ", "イロハ"];
  const configuredPartners = Array.isArray(saved?.partnerMembers)
    ? saved.partnerMembers.map(String).filter(Boolean)
    : ["ユナ", "ミンジュ"];
  const targetNames = new Set(targetMembers.map(normalizeGoMemberName));
  const partnerNames = new Set(configuredPartners.map(normalizeGoMemberName));
  const selectedIds = new Set(items.map((item) => String(item?.memberId || "")));
  const partners = members.filter((member) =>
    partnerNames.has(normalizeGoMemberName(member.name)));

  return members
    .filter((member) => targetNames.has(normalizeGoMemberName(member.name))
      && (Number(soldCounts?.[member.id]) || 0) >= 2
      && selectedIds.has(String(member.id)))
    .filter(() => !partners.some((partner) => selectedIds.has(String(partner.id))))
    .map((target) => ({
      targetName: target.name,
      partnerNames: partners.length ? partners.map((partner) => partner.name) : configuredPartners
    }));
}

module.exports = { goRoundBundleViolations };
