const { test } = require("node:test");
const assert = require("node:assert/strict");
const { goRoundBundleViolations } = require("../functions/go-round-bundle");

const members = [
  { id: "wonhee", name: "ウォニ" },
  { id: "iroha", name: "イ ロ ハ" },
  { id: "yuna", name: "ユナ" },
  { id: "minju", name: "ミンジュ" }
];

test("server rule uses sold/reserved counts and starts at the third purchase", () => {
  const soldCounts = { wonhee: 1 };
  assert.deepEqual(goRoundBundleViolations({}, members, { wonhee: 1 }, [
    { memberId: "wonhee" }
  ]), []);
  soldCounts.wonhee += 1;
  assert.deepEqual(goRoundBundleViolations({}, members, soldCounts, [
    { memberId: "wonhee" }
  ]), [{
    targetName: "ウォニ",
    partnerNames: ["ユナ", "ミンジュ"]
  }]);
  soldCounts.wonhee += 1;
  assert.equal(goRoundBundleViolations({}, members, soldCounts, [
    { memberId: "wonhee" }
  ]).length, 1);
});

test("either configured partner satisfies the server rule and explicit off disables it", () => {
  assert.deepEqual(goRoundBundleViolations({}, members, { iroha: 2 }, [
    { memberId: "iroha" },
    { memberId: "minju" }
  ]), []);
  assert.deepEqual(goRoundBundleViolations({
    roundBundleRule: { enabled: false }
  }, members, { iroha: 2 }, [{ memberId: "iroha" }]), []);
});

test("custom target and partner names are normalized", () => {
  assert.deepEqual(goRoundBundleViolations({
    roundBundleRule: {
      enabled: true,
      targetMembers: [" ウォ ン ヒ "],
      partnerMembers: [" ミンジュ "]
    }
  }, members, { wonhee: 2 }, [
    { memberId: "wonhee" },
    { memberId: "minju" }
  ]), []);
});
