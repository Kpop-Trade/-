import test from "node:test";
import assert from "node:assert/strict";
import {
  goRoundBundleExemptMemberIds,
  goRoundBundleRequirements,
  goRoundBundleRule,
  normalizeGoMemberName
} from "../js/go-round-bundle.mjs";

const members = [
  { id: "wonhee", name: "ウォンヒ" },
  { id: "iroha", name: "イ ロ ハ" },
  { id: "yuna", name: "ユナ" },
  { id: "minju", name: "ミンジュ" }
];

test("legacy campaigns default to enabled Wonhee/Iroha partner rules", () => {
  assert.deepEqual(goRoundBundleRule({}), {
    enabled: true,
    targetMembers: ["ウォンヒ", "イロハ"],
    partnerMembers: ["ユナ", "ミンジュ"]
  });
  assert.equal(normalizeGoMemberName(" ウォニ "), "ウォンヒ");
  assert.equal(normalizeGoMemberName("イ ロ ハ"), "イロハ");
});

test("only target purchases from the third slot require at least one configured partner", () => {
  assert.deepEqual(goRoundBundleRequirements({}, members, { wonhee: 1 }, [
    { memberId: "wonhee" }
  ]), []);
  assert.equal(goRoundBundleRequirements({}, members, { wonhee: 2 }, [
    { memberId: "wonhee" }
  ])[0].targetName, "ウォンヒ");
  assert.deepEqual(goRoundBundleRequirements({}, members, { iroha: 2 }, [
    { memberId: "iroha" },
    { memberId: "minju" }
  ]), []);
  assert.deepEqual(goRoundBundleRequirements({
    roundBundleRule: { enabled: false }
  }, members, { wonhee: 2 }, [{ memberId: "wonhee" }]), []);
});

test("partner members bought to satisfy a third-slot bundle do not count as stock use", () => {
  assert.deepEqual([...goRoundBundleExemptMemberIds({}, members, { wonhee: 2 }, [
    { memberId: "wonhee" },
    { memberId: "minju" }
  ])], ["minju"]);
  assert.deepEqual([...goRoundBundleExemptMemberIds({}, members, { wonhee: 1 }, [
    { memberId: "wonhee" },
    { memberId: "minju" }
  ])], []);
});

test("configured members and either partner are honored", () => {
  const campaign = {
    roundBundleRule: {
      enabled: true,
      targetMembers: [" ウォ ニ "],
      partnerMembers: [" ミンジュ "]
    }
  };
  assert.deepEqual(goRoundBundleRequirements(campaign, members, { wonhee: 2 }, [
    { memberId: "wonhee" },
    { memberId: "minju" }
  ]), []);
});
