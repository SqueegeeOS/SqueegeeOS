import { describe, expect, it } from "vitest";
import { briefBounds, briefWeekFor, calculateWeeklyBrief, isBriefSunday, type BriefWork, type BriefSpan } from "./weekly-brief";

const row = (id:string, value:number, props:Partial<BriefWork>={}):BriefWork => ({
  id,date:"2026-11-22",customer:id,service:"Windows",jobNumber:null,jobKey:id,valueCents:value,
  invoiceStatus:"paid",closeoutId:id,before:0,after:0,followUp:false,tipCents:null,tipUpdatedAt:null,technicianTipCents:null,...props,
});
const span = (job:string|null,start:string,end:string|null):BriefSpan=>({job,start:"2026-11-22T"+start+"Z",end:end===null?null:"2026-11-22T"+end+"Z"});

describe("weekly field brief",()=>{
  it("keeps pending technician reports separate from owner confirmations, including confirmed zero", () => {
    const summary = calculateWeeklyBrief([
      row("a", 31000, { tipCents: 4000, technicianTipCents: 5000 }),
      row("b", 60000, { technicianTipCents: 2400 }),
      row("c", 20000, { tipCents: 0, technicianTipCents: 2000 }),
      row("d", 10000, { technicianTipCents: 0 }),
      row("e", 10000),
    ], [], []);
    expect(summary).toMatchObject({
      valueCents: 131000,
      tipCents: 4000,
      pendingTechnicianTipCents: 2400,
    });
  });

  it("uses the Pacific Sunday boundary and handles DST",()=>{
    expect(briefWeekFor(new Date("2026-11-22T07:59:59Z"))).toBe("2026-11-15");
    expect(briefWeekFor(new Date("2026-11-22T08:00:00Z"))).toBe("2026-11-22");
    const fall = briefBounds("2026-11-01");
    expect((Date.parse(fall.end)-Date.parse(fall.start))/3600000).toBe(169);
    expect(isBriefSunday("2026-11-22")).toBe(true);
    for (const invalid of ["2026-11-23","2026-02-31","not-a-date","2026-99-90"]) expect(isBriefSunday(invalid)).toBe(false);
  });
  it("keeps tips, marked paid and modeled base separate; rates exclude short punches",()=>{
    const data = calculateWeeklyBrief([
      row("a",31000,{tipCents:4000}),
      row("b",60000,{tipCents:10000}),
      row("c",20000,{tipCents:2000,invoiceStatus:"draft"}),
    ],[span("a","15:00:00","18:08:00"),span("b","07:00:00","14:40:00"),span("c","18:10:00","18:11:18")],[]);
    expect(data).toMatchObject({valueCents:111000,paidStatusCents:91000,tipCents:16000,baseCents:22200,matchedJobs:2,valuePerHourCents:8426});
    expect(data.rows.find(r=>r.id==="c")).toMatchObject({timeState:"review",valuePerHourCents:null});
  });
  it("includes confirmed tips and owner-estimated time for the same jobs in the weekly hourly estimate",()=>{
    const data = calculateWeeklyBrief([
      row("a",31000,{tipCents:4000}),
      row("b",60000,{tipCents:10000}),
      row("c",20000,{tipCents:2000,technicianTipCents:10000}),
    ],[span("a","15:00:00","18:08:19"),span("b","07:00:00","14:40:00")],[
      {job:"c",day:"2026-11-22",minutes:120},
    ]);
    expect(data).toMatchObject({
      baseCents:22200,tipCents:16000,
      hourlyWithTips:{rateCents:2983,matchedJobs:3,matchedSeconds:46099,includesOwnerEstimate:true},
    });
  });
  it("excludes both pay and time for pending, unpriced, open or short jobs; confirmed zero qualifies",()=>{
    const data = calculateWeeklyBrief([
      row("zero",30000,{tipCents:0,technicianTipCents:2000}),
      row("pending",60000,{technicianTipCents:10000}),
      row("unpriced",0,{valueCents:null,tipCents:2500}),
      row("open",20000,{tipCents:2000}),
      row("short",10000,{tipCents:2000}),
    ],[
      span("zero","15:00:00","17:00:00"),span("pending","17:00:00","20:00:00"),
      span("open","20:30:00",null),span("short","20:00:00","20:00:30"),
      span(null,"20:01:00","20:10:00"),
    ],[
      {job:"unpriced",day:"2026-11-22",minutes:60},
    ]);
    expect(data.hourlyWithTips).toEqual({rateCents:3000,matchedJobs:1,matchedSeconds:7200,includesOwnerEstimate:false});
    expect(data.fieldJobs).toBe(5);
  });
  it("distinguishes an actual zero measured rate from unavailable coverage",()=>{
    const time=[span("a","15:00:00","16:00:00")];
    expect(calculateWeeklyBrief([row("a",0,{tipCents:0})],time,[]).hourlyWithTips)
      .toEqual({rateCents:0,matchedJobs:1,matchedSeconds:3600,includesOwnerEstimate:false});
    expect(calculateWeeklyBrief([row("a",0,{technicianTipCents:0})],time,[]).hourlyWithTips)
      .toEqual({rateCents:null,matchedJobs:0,matchedSeconds:0,includesOwnerEstimate:false});
  });
  it("unions repeated and overlapping time without double-crediting rate calculations",()=>{
    const original = span("a","15:00:00","16:00:00");
    const data = calculateWeeklyBrief([row("a",10000),row("b",20000)],[
      original,original, span("b","15:30:00","16:30:00"),
    ],[{job:null,day:"2026-11-23",minutes:30}]);
    expect(data).toMatchObject({recordedSeconds:7200,unlinkedSeconds:1800,matchedJobs:0,workingDays:2});
    expect(data.rows.every(r=>r.timeState==="overlap")).toBe(true);
  });
  it("does not count open punches or recurring job totals twice",()=>{
    const data=calculateWeeklyBrief([row("a",20000),row("b",20000,{jobKey:"a"})],[span("a","16:00:00",null)],[]);
    expect(data).toMatchObject({recordedSeconds:0,valuedJobs:0,tipCents:0,baseCents:null});
    expect(data.rows[0].timeState).toBe("open");
  });
  it("does not apply the new commission retroactively",()=>{
    expect(calculateWeeklyBrief([row("a",30000,{date:"2026-11-21",tipCents:4000})],[],[{job:"a",day:"2026-11-21",minutes:60}]))
      .toMatchObject({baseCents:null,valuePerHourCents:30000,hourlyWithTips:{rateCents:null,matchedJobs:0}});
  });
});

it("labels a corrected punch as owner-estimated time without counting the raw clock twice",()=>{
  const brief = calculateWeeklyBrief([row("chris",20000,{date:"2026-11-25"})],[],[{job:"chris",day:"2026-11-25",minutes:120}]);
  expect(brief).toMatchObject({recordedSeconds:7200,valuePerHourCents:10000,basePerHourCents:2000});
  expect(brief.rows[0]).toMatchObject({seconds:7200,ownerEstimated:true,timeState:"available"});
});
