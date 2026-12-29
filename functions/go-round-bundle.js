function normalizeGoMemberName(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/ウォニ/g, "ウォンヒ");
}

function goRoundBundleRuleParts(campaign) {
  const saved = campaign?.roundBundleRule;
  return {
    enabled: saved?.enabled !== false,
    targetNames: new Set((Array.isArray(saved?.targetMembers)
      ? saved.targetMembers.map(String).filter(Boolean)
      : ["ウォンヒ", "イロハ"]).map(normalizeGoMemberName)),
    partnerNames: new Set((Array.isArray(saved?.partnerMembers)
      ? saved.partnerMembers.map(String).filter(Boolean)
      : ["ユナ", "ミンジュ"]).map(normalizeGoMemberName))
  };
}

function goRoundBundleViolations(campaign, members, counts, items) {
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
      && (Number(counts?.[member.id]) || 0) >= 2
      && selectedIds.has(String(member.id)))
    .filter(() => !partners.some((partner) => selectedIds.has(String(partner.id))))
    .map((target) => ({
      targetName: target.name,
      partnerNames: partners.length ? partners.map((partner) => partner.name) : configuredPartners
    }));
}

function goRoundBundleExemptMemberIds(campaign, members, counts, items) {
  const rule = goRoundBundleRuleParts(campaign);
  if (!rule.enabled) return new Set();
  const selectedIds = new Set((items || []).map((item) => String(item?.memberId || "")));
  const needsPartner = (members || []).some((member) =>
    rule.targetNames.has(normalizeGoMemberName(member.name || member.memberName))
    && (Number(counts?.[member.id]) || 0) >= 2
    && selectedIds.has(String(member.id)));
  if (!needsPartner) return new Set();
  return new Set((members || [])
    .filter((member) => rule.partnerNames.has(normalizeGoMemberName(member.name || member.memberName))
      && selectedIds.has(String(member.id)))
    .map((member) => String(member.id)));
}

module.exports = { goRoundBundleViolations, goRoundBundleExemptMemberIds };
