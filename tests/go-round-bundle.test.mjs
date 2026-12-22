import test from "node:test";
import assert from "node:assert/strict";
import {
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

test("only target purchases with two prior sold/reserved slots require a partner", () => {
  const soldCounts = { wonhee: 1 };
  assert.deepEqual(goRoundBundleRequirements({}, members, soldCounts, [
    { memberId: "wonhee" }
  ]), []);
  soldCounts.wonhee = 2;
  assert.equal(goRoundBundleRequirements({}, members, soldCounts, [
    { memberId: "wonhee" }
  ])[0].targetName, "ウォンヒ");
  soldCounts.wonhee = 4;
  assert.equal(goRoundBundleRequirements({}, members, soldCounts, [
    { memberId: "wonhee" }
  ]).length, 1);
  assert.deepEqual(goRoundBundleRequirements({}, members, { iroha: 2 }, [
    { memberId: "iroha" },
    { memberId: "minju" }
  ]), []);
  assert.deepEqual(goRoundBundleRequirements({
    roundBundleRule: { enabled: false }
  }, members, { wonhee: 2 }, [{ memberId: "wonhee" }]), []);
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
