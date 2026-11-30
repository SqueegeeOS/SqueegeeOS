import { describe, expect, it } from "vitest";
import { safeHqReturnPath } from "./hq-return-path";

describe("HQ landing destination",()=>{
  it("lands on Today when no valid HQ destination was requested",()=>{
    for(const value of [undefined,["/hq/memberships"],"/hq","/hq/","/hq/../","/hq/%2e%2e/","https://example.org/hq/","//other.example","/hq/\\other.example"])
      expect(safeHqReturnPath(value)).toBe("/hq/today");
  });
  it("keeps a requested private workspace and its search",()=>{
    expect(safeHqReturnPath("/hq/memberships?tab=active")).toBe("/hq/memberships?tab=active");
    expect(safeHqReturnPath("/hq/overview")).toBe("/hq/overview");
  });
});
