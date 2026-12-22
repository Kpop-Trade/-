const assert = require("node:assert/strict");
const test = require("node:test");
const { allocateAutoGoMember } = require("../functions/auto-go-member-allocation");

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const allocate = (pool, wantedMember, preferenceOrder = [wantedMember]) =>
  allocateAutoGoMember(pool, wantedMember, preferenceOrder, pool.members || [], HttpsError);

test("missing autoReplenish defaults to one new slot for only the filled member", () => {
  const result = allocate({
    members: ["A", "B"],
    memberCaps: { A: 1, B: 2 },
    memberCounts: { A: 0, B: 0 }
  }, "A");

  assert.deepEqual(result.counts, { A: 1, B: 0 });
  assert.deepEqual(result.caps, { A: 2, B: 2 });
  assert.equal(result.targetParticipants, 4);
});

test("legacy full members become reservable and replenish after the next entry", () => {
  const result = allocate({
    members: ["A", "B"],
    memberCaps: { A: 1, B: 2 },
    memberCounts: { A: 1, B: 0 }
  }, "A");

  assert.deepEqual(result.counts, { A: 2, B: 0 });
  assert.deepEqual(result.caps, { A: 3, B: 2 });
});

test("explicitly disabled replenishment keeps full member slots closed", () => {
  const pool = {
    members: ["A"],
    memberCaps: { A: 1 },
    memberCounts: { A: 0 },
    targetParticipants: 1,
    autoReplenish: false
  };
  const result = allocate(pool, "A");

  assert.equal(result.caps.A, 1);
  assert.equal(result.targetParticipants, 1);
  assert.throws(() => allocate({ ...pool, memberCounts: { A: 1 } }, "A"), {
    code: "resource-exhausted"
  });
});

test("global participant limit remains enforced", () => {
  assert.throws(() => allocate({
    members: ["A"],
    memberCaps: { A: 1 },
    memberCounts: { A: 1 },
    totalCount: 1,
    maxParticipants: 1
  }, "A"), { code: "resource-exhausted" });
});
