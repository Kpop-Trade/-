const { test } = require("node:test");
const assert = require("node:assert/strict");
const { goRoundBundleExemptMemberIds, goRoundBundleViolations } = require("../functions/go-round-bundle");

const members = [
  { id: "wonhee", name: "ウォニ" },
  { id: "iroha", name: "イ ロ ハ" },
  { id: "yuna", name: "ユナ" },
  { id: "minju", name: "ミンジュ" }
];

test("server rule defaults protect legacy campaigns starting from the third slot", () => {
  assert.deepEqual(goRoundBundleViolations({}, members, { wonhee: 1 }, [
    { memberId: "wonhee" }
  ]), []);
  assert.deepEqual(goRoundBundleViolations({}, members, { wonhee: 2 }, [
    { memberId: "wonhee" }
  ]), [{
    targetName: "ウォニ",
    partnerNames: ["ユナ", "ミンジュ"]
  }]);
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

test("bundled partner purchases are exempt from inventory only when a target needs a partner", () => {
  assert.deepEqual([...goRoundBundleExemptMemberIds({}, members, { wonhee: 2 }, [
    { memberId: "wonhee" },
    { memberId: "yuna" }
  ])], ["yuna"]);
  assert.deepEqual([...goRoundBundleExemptMemberIds({}, members, { wonhee: 1 }, [
    { memberId: "wonhee" },
    { memberId: "yuna" }
  ])], []);
  assert.deepEqual([...goRoundBundleExemptMemberIds({}, members, { yuna: 3 }, [
    { memberId: "yuna" }
  ])], []);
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
