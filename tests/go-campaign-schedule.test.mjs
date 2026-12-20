import assert from "node:assert/strict";
import test from "node:test";
import {
  fromJstDateTimeLocal,
  goCampaignStatus,
  toJstDateTimeLocal
} from "../js/go-campaign-schedule.mjs";

const startAt = new Date("2026-12-20T01:00:00.000Z");
const endAt = new Date("2026-12-20T03:00:00.000Z");

test("classifies campaign reception using inclusive start and exclusive end times", () => {
  const campaign = { active: true, startAt, endAt };
  assert.equal(goCampaignStatus(campaign, startAt.getTime() - 1), "受付前");
  assert.equal(goCampaignStatus(campaign, startAt.getTime()), "受付中");
  assert.equal(goCampaignStatus(campaign, endAt.getTime() - 1), "受付中");
  assert.equal(goCampaignStatus(campaign, endAt.getTime()), "受付終了");
});

test("manual deactivation closes reception when the date window is otherwise open", () => {
  assert.equal(goCampaignStatus({ active: false, startAt, endAt }, startAt.getTime()), "受付終了");
  assert.equal(goCampaignStatus({ active: true }), "受付中");
  assert.equal(goCampaignStatus({ active: true, deleted: true }), "受付終了");
});

test("converts date inputs in Japan time to and from Firestore dates", () => {
  const input = "2026-12-20T10:00";
  const date = fromJstDateTimeLocal(input);
  assert.equal(date?.toISOString(), "2026-12-20T01:00:00.000Z");
  assert.equal(toJstDateTimeLocal(date), input);
  assert.equal(fromJstDateTimeLocal("2026-02-30T10:00"), null);
});
