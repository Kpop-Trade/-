import assert from "node:assert/strict";
import test from "node:test";
import {
  crossCampaignBundleLabel,
  crossCampaignIds,
  ordersForCampaignView
} from "../js/go-campaign-order-list.mjs";

test("campaign order views keep only orders that belong to the selected campaign", () => {
  const orders = [
    { id: "a1", campaignId: "go-a" },
    { id: "b1", campaignId: "go-b" },
    { id: "a2", campaignId: "go-a" }
  ];
  assert.deepEqual(ordersForCampaignView(orders, "go-a").map((order) => order.id), ["a1", "a2"]);
  assert.deepEqual(ordersForCampaignView(orders, "").map((order) => order.id), ["a1", "b1", "a2"]);
});

test("cross-campaign bundle labels name the other campaigns without mixing their orders", () => {
  const orders = [
    { id: "a1", campaignId: "go-a" },
    { id: "b1", campaignId: "go-b" },
    { id: "c1", campaignId: "go-c" }
  ];
  assert.deepEqual(crossCampaignIds(orders, "go-a"), ["go-b", "go-c"]);
  assert.equal(
    crossCampaignBundleLabel(orders, "go-a", (id) => ({ "go-b": "春の募集", "go-c": "夏の募集" }[id])),
    "他募集（春の募集、夏の募集）と同梱中"
  );
  assert.equal(crossCampaignBundleLabel([{ id: "a1", campaignId: "go-a" }], "go-a"), "");
});
