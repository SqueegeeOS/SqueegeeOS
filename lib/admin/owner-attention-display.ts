import type { OwnerAttentionItem } from "./owner-attention";

/** The overview is not a second Requests inbox or a second sales desk. */
export function getOperationalAttentionItems(items: readonly OwnerAttentionItem[]) {
  const allItems = items.filter(
    (item) => item.domain !== "leads" && !item.id.startsWith("sales-lead:"),
  );
  const summaryItems = allItems.filter((item) => item.priority === "critical").slice(0, 3);
  return { summaryItems, allItems };
}
