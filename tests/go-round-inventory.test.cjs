const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applyGoRoundOrderInventoryDelta,
  goCurrentRound,
  goRoundActiveStatusDelta,
  goRoundUnavailableMemberIds
} = require("../functions/go-round-inventory");

const members = [{ id: "A" }, { id: "B" }, { id: "C" }];

test("initial inventory opens three slots for every member", () => {
  const result = goCurrentRound({ A: 0, B: 0, C: 0 }, members);

  assert.equal(result.round, 3);
  assert.equal(result.remainingMembers, 3);
});

test("a filled member waits while members with initial stock remain available", () => {
  const result = goCurrentRound({ A: 3, B: 1, C: 0 }, members);

  assert.equal(result.round, 3);
  assert.equal(result.remainingMembers, 2);
});

test("one additional slot opens for all members only after all initial slots are used", () => {
  const result = goCurrentRound({ A: 3, B: 3, C: 3 }, members);

  assert.equal(result.round, 4);
  assert.equal(result.remainingMembers, 3);
});

test("replenishment remains round-balanced when some members are behind", () => {
  const result = goCurrentRound({ A: 4, B: 4, C: 3 }, members);

  assert.equal(result.round, 4);
  assert.deepEqual(result.counts, { A: 4, B: 4, C: 3 });
  assert.equal(result.remainingMembers, 1);
});

test("a paired purchase increments both target and partner reserved counts", () => {
  const items = [
    { memberId: "A", qty: 1 },
    { memberId: "B", qty: 1 }
  ];
  assert.deepEqual(
    applyGoRoundOrderInventoryDelta({ A: 0, B: 2, C: 1 }, items, 1),
    { A: 1, B: 3, C: 1 }
  );
});

test("cancellation restores reserved counts for both paired items", () => {
  const items = [
    { memberId: "A", qty: 1 },
    { memberId: "B", qty: 1 }
  ];
  const reserved = applyGoRoundOrderInventoryDelta({ A: 0, B: 2, C: 1 }, items, 1);
  const cancellationDelta = goRoundActiveStatusDelta(true, false);
  assert.equal(cancellationDelta, -1);
  assert.deepEqual(applyGoRoundOrderInventoryDelta(reserved, items, cancellationDelta), {
    A: 0, B: 2, C: 1
  });
});

test("payment expiry restores reserved counts for both paired items", () => {
  const items = [
    { memberId: "A", qty: 1 },
    { memberId: "B", qty: 1 }
  ];
  const reserved = applyGoRoundOrderInventoryDelta({ A: 1, B: 1, C: 0 }, items, 1);
  const expirationDelta = goRoundActiveStatusDelta(true, false);
  assert.equal(expirationDelta, -1);
  assert.deepEqual(applyGoRoundOrderInventoryDelta(reserved, items, expirationDelta), {
    A: 1, B: 1, C: 0
  });
});

test("a paired order is unavailable when either member has no slots left", () => {
  const pairedItems = [
    { memberId: "A", qty: 1 },
    { memberId: "B", qty: 1 }
  ];
  assert.deepEqual(goRoundUnavailableMemberIds({ A: 2, B: 3 }, pairedItems, 3), ["B"]);
  assert.deepEqual(goRoundUnavailableMemberIds({ A: 2, B: 2 }, pairedItems, 3), []);
});
