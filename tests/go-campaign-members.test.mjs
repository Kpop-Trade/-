import assert from "node:assert/strict";
import test from "node:test";
import { isCampaignMemberSelected } from "../js/go-campaign-members.mjs";

test("campaigns without selectedMemberIds keep all members available", () => {
  assert.equal(isCampaignMemberSelected("wony", undefined), true);
  assert.equal(isCampaignMemberSelected("wony", null), true);
});

test("explicit member selection includes only listed IDs", () => {
  const selectedMemberIds = ["wony", "moka"];
  assert.equal(isCampaignMemberSelected("wony", selectedMemberIds), true);
  assert.equal(isCampaignMemberSelected("moka", selectedMemberIds), true);
  assert.equal(isCampaignMemberSelected("yuna", selectedMemberIds), false);
});

test("an empty explicit selection offers no members", () => {
  assert.equal(isCampaignMemberSelected("wony", []), false);
});
