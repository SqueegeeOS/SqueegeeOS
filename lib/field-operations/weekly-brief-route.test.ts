import { afterEach, describe, expect, it, vi } from "vitest";
import { GET,PATCH } from "@/app/api/admin/weekly-brief/route";
import { loadWeeklyBrief, saveBriefTip } from "./weekly-brief-server";

vi.mock("./weekly-brief-server",()=>({loadWeeklyBrief:vi.fn(),saveBriefTip:vi.fn()}));
const endpoint="https://www.squeegeeking.net/api/admin/weekly-brief";
const headers={"x-admin-pin":"test-only","Content-Type":"application/json"};
const closeoutId="b951a0b0-eeb8-4132-838c-497a7f4c4b9c";

afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
describe("owner weekly brief API",()=>{
  it("never loads or stores private report data in ungated private-beta mode",async()=>{
    vi.stubEnv("ADMIN_PIN","");
    vi.stubEnv("ADMIN_PRIVATE_BETA","true");
    expect((await GET(new Request(endpoint))).status).toBe(401);
    expect((await PATCH(new Request(endpoint,{method:"PATCH",headers,body:JSON.stringify({closeoutId,amountCents:2000})}))).status).toBe(401);
    expect(loadWeeklyBrief).not.toHaveBeenCalled();
    expect(saveBriefTip).not.toHaveBeenCalled();
  });
  it("gates valid private reads and prevents caching",async()=>{
    vi.stubEnv("ADMIN_PIN","test-only");
    vi.mocked(loadWeeklyBrief).mockResolvedValueOnce(null);
    const response=await GET(new Request(endpoint+"?week=2026-11-22",{headers}));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(loadWeeklyBrief).toHaveBeenCalledWith("2026-11-22");
  });
  it("only accepts a validated total amount and never accepts caller-supplied provenance",async()=>{
    vi.stubEnv("ADMIN_PIN","test-only");
    const req=(body:unknown,extras:Record<string,string>={})=>new Request(endpoint,{method:"PATCH",headers:{...headers,...extras},body:JSON.stringify(body)});
    expect((await PATCH(req({closeoutId,amountCents:-1}))).status).toBe(400);
    expect((await PATCH(req({closeoutId,amountCents:4000,source:"owner_chat"}))).status).toBe(400);
    expect((await PATCH(req({closeoutId,amountCents:4000},{"sec-fetch-site":"cross-site"}))).status).toBe(403);
    vi.mocked(saveBriefTip).mockResolvedValueOnce(true);
    expect((await PATCH(req({closeoutId,amountCents:4000}))).status).toBe(200);
    expect(saveBriefTip).toHaveBeenCalledExactlyOnceWith(closeoutId,4000);
  });
});
