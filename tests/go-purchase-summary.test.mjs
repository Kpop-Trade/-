import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCampaignPurchaseSummaries,
  formatPurchaseListText,
  isPurchaseCountableOrder
} from "../js/go-purchase-summary.mjs";

test("purchase totals exclude cancelled orders and split paid versus unpaid quantities", () => {
  const summaries = buildCampaignPurchaseSummaries([
    {
      id: "paid",
      campaignId: "go-a",
      status: "confirmed",
      items: [{ memberId: "wonhee", memberName: "ウォンヒ", qty: 2 }, { memberId: "minju", memberName: "ミンジュ", qty: 1 }]
    },
    {
      id: "unpaid",
      campaignId: "go-a",
      status: "awaiting_payment",
      items: [{ memberId: "wonhee", memberName: "ウォンヒ", qty: 1 }]
    },
    {
      id: "cancelled",
      campaignId: "go-a",
      status: "cancelled",
      items: [{ memberId: "wonhee", memberName: "ウォンヒ", qty: 9 }]
    },
    {
      id: "other",
      campaignId: "go-b",
      status: "paid",
      items: [{ memberId: "yunah", memberName: "ユナ", qty: 3 }]
    }
  ], ["go-a", "go-b"]);

  const campaignA = summaries.find((summary) => summary.campaignId === "go-a");
  const campaignB = summaries.find((summary) => summary.campaignId === "go-b");
  assert.equal(isPurchaseCountableOrder({ status: "cancelled" }), false);
  assert.equal(campaignA.total, 4);
  assert.equal(campaignA.paid, 3);
  assert.equal(campaignA.unpaid, 1);
  assert.deepEqual(campaignA.members.map((member) => [member.label, member.total, member.paid, member.unpaid]), [
    ["ウォンヒ", 3, 2, 1],
    ["ミンジュ", 1, 1, 0]
  ]);
  assert.equal(campaignB.total, 3);
  assert.equal(
    formatPurchaseListText(campaignA, "春の募集"),
    "【春の募集】合計 4枚\n入金済 3枚 / 入金待 1枚\nウォンヒ：3枚（入金済 2枚 / 入金待 1枚）\nミンジュ：1枚（入金済 1枚 / 入金待 0枚）"
  );
});
