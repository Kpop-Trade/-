const assert = require("node:assert/strict");
const test = require("node:test");
const { goCurrentRound } = require("../functions/go-round-inventory");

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
