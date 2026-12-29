# HQ Marketing Studio — private MVP

**Owner entry:** HQ → Growth → Marketing Studio (also More → Business → Marketing Studio), `/hq/marketing`.

Use the three starter ideas or start blank, select recent visit evidence and/or upload existing owner media, write channel-specific captions and edit brief, and set an optional Pacific-time planning target. The selected field source IDs reference existing private photos. No customer names, addresses, notes or original filenames are surfaced in the picker. The owner may upload JPEG/PNG/WebP/MP4/MOV files up to 25 MiB to the dedicated private bucket. The app verifies the stored object metadata before making that upload selectable.

Save a draft; check all three review attestations and approve that exact saved revision. Saving any edits invalidates approval (server-side revision guard). The approval only makes a draft ready for a separate handoff. Caption copying is local. Source photo/video previews use owner-only same-origin routes and short-lived private storage signatures. Raw source files may have sensitive identifying information and embedded GPS metadata; check and strip that before external export. Customer-visible flags are not marketing consent. If a post is a future video edit rather than an already-finished owner video, the final render needs separate review before publishing.

**Intentionally not in this MVP:** video rendering, scheduler/analytics connector, external upload, automated posting, ad spending, external publication-status synchronization. A planned time is not a scheduled post. The status "Ready for handoff" is not "Published."

## Deployment

Apply the additive private migration `20261229191900_private_marketing_queue.sql` in the correct existing SqueegeeOS Supabase project before publishing the code. Verify both tables have forced RLS and no anon/authenticated table privileges, the dedicated bucket is private, and its storage policies don't grant public read/write. No new production env vars are required (uses the existing owner PIN/session and Supabase settings). The route denies private beta, cross-origin changes, and preview deployment writes. Existing billing/enrollment tables and customer visibility flags are untouched.

No production data is needed for the test suite; synthetic fixtures test authorization, direct API requests, field path checks, upload completion, owner review and UI revision workflow.
