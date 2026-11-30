# HQ weekly field brief

Open HQ → Growth and choose a completed Sunday–Saturday Pacific week.
The page reads the live HomeAtlas field records and the latest available Jobber
mirror, not a snapshot of the PDF. Previously sent PDFs remain point-in-time
copies. The original planning screen is still linked underneath the report.

The report distinguishes field evidence, recorded time, attributable job value,
invoice status, owner-confirmed tips and modeled base commission. A missing or
ambiguous whole-job value is not a zero-dollar visit. Short, open and overlapping
punches are marked for review and excluded from hourly rates. Owner duration
corrections do not overwrite clock evidence. Tips are totals received by Tyler
for the specific closeout and are never applied to an invoice or payroll.
Do not infer double pay, bank receipts or prior weeks' commission from the brief.

Deploy the additive weekly brief tips migration before enabling tip writes.
The authenticated founder can add or replace a confirmed job tip in Growth.
An authorized chat operator may record the same total on the exact verified
closeout using the service-role data path. Match technician, job, and service date
before writing; never use a client name alone. Upsert, do not increment, and
reread the exact row. Record the owner instruction reference for chat-originated
changes. This is not an automated chat ingestion endpoint.

For official invoice state, continue marking payments in Jobber. Do not use a
tip edit to set invoice status. If the mirror hasn't yet caught up to an owner
report, distinguish the two sources instead of silently changing paid status.
