import { describe, expect, it } from "vitest";
import type { OwnerAttentionItem } from "./owner-attention";
import { getOperationalAttentionItems } from "./owner-attention-display";

function item(
  id: string,
  domain: OwnerAttentionItem["domain"],
  priority: OwnerAttentionItem["priority"] = "critical",
): OwnerAttentionItem {
  return {
    id, domain, priority, title: id, detail: "", href: "/hq",
    actionLabel: "", sourceLabel: "", affectedCount: 1, observedAt: null, dueAt: null,
  };
}

describe("HQ Overview operational alerts", () => {
  const lead = item("lead:website", "leads");
  const overflow = item("lead:overflow", "leads", "high");
  const followUp = item("sales-lead:overdue", "sales");
  const clock = item("clock:overdue", "field");
  const charge = item("billing:failed", "billing");
  const sync = item("sync:stale", "systems", "high");
  const retention = item("sales-retention:reconcile", "sales", "high");

  it("omits request and sales follow-up reminders even when marked critical", () => {
    const result = getOperationalAttentionItems([lead, overflow, followUp, clock, charge, sync, retention]);
    expect(result.allItems).toEqual([clock, charge, sync, retention]);
    expect(result.summaryItems).toEqual([clock, charge]);
  });

  it("limits the default view without losing other operational alerts", () => {
    const alerts = [clock, charge, item("dispatch:missing", "dispatch"), item("health:blocked", "systems"), sync];
    expect(getOperationalAttentionItems(alerts)).toEqual({
      summaryItems: alerts.slice(0, 3), allItems: alerts,
    });
    expect(getOperationalAttentionItems([lead, overflow, followUp])).toEqual({ summaryItems: [], allItems: [] });
  });
});
