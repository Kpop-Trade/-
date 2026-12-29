export const DEFAULT_GO_ROUND_BUNDLE_RULE = Object.freeze({
  enabled: true,
  targetMembers: Object.freeze(["ウォンヒ", "イロハ"]),
  partnerMembers: Object.freeze(["ユナ", "ミンジュ"])
});

export function normalizeGoMemberName(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/ウォニ/g, "ウォンヒ");
}

export function goRoundBundleRule(campaign) {
  const saved = campaign?.roundBundleRule;
  return {
    enabled: saved?.enabled !== false,
    targetMembers: Array.isArray(saved?.targetMembers)
      ? saved.targetMembers.map(String).filter(Boolean)
      : [...DEFAULT_GO_ROUND_BUNDLE_RULE.targetMembers],
    partnerMembers: Array.isArray(saved?.partnerMembers)
      ? saved.partnerMembers.map(String).filter(Boolean)
      : [...DEFAULT_GO_ROUND_BUNDLE_RULE.partnerMembers]
  };
}

export function goRoundBundleRequirements(campaign, members, counts, items) {
  const rule = goRoundBundleRule(campaign);
  if (!rule.enabled) return [];

  const targets = new Set(rule.targetMembers.map(normalizeGoMemberName));
  const partners = new Set(rule.partnerMembers.map(normalizeGoMemberName));
  const selectedIds = new Set(items.map((item) => String(item?.memberId || "")));
  const availablePartners = members.filter((member) =>
    partners.has(normalizeGoMemberName(member.name || member.memberName)));
  const partnerLabels = availablePartners.length
    ? availablePartners.map((partner) => String(partner.name || partner.memberName))
    : rule.partnerMembers;

  return members
    .filter((member) => targets.has(normalizeGoMemberName(member.name || member.memberName))
      && (Number(counts?.[member.id]) || 0) >= 2
      && selectedIds.has(String(member.id)))
    .map((member) => ({
      targetName: String(member.name || member.memberName),
      partnerNames: partnerLabels,
      satisfied: availablePartners.some((partner) => selectedIds.has(String(partner.id)))
    }))
    .filter((requirement) => !requirement.satisfied);
}

export function goRoundBundleExemptMemberIds(campaign, members, counts, items) {
  const rule = goRoundBundleRule(campaign);
  if (!rule.enabled) return new Set();
  const targets = new Set(rule.targetMembers.map(normalizeGoMemberName));
  const partners = new Set(rule.partnerMembers.map(normalizeGoMemberName));
  const selectedIds = new Set((items || []).map((item) => String(item?.memberId || "")));
  const needsPartner = (members || []).some((member) =>
    targets.has(normalizeGoMemberName(member.name || member.memberName))
    && (Number(counts?.[member.id]) || 0) >= 2
    && selectedIds.has(String(member.id)));
  if (!needsPartner) return new Set();
  return new Set((members || [])
    .filter((member) => partners.has(normalizeGoMemberName(member.name || member.memberName))
      && selectedIds.has(String(member.id)))
    .map((member) => String(member.id)));
}
