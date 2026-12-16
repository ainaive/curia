# 0015. Private attachments: direct browser upload, served through an authenticated route

- Status: Accepted
- Date: 2026-12-12
- Source: 237a819

## Context

Requirement documents are internal. Vercel caps request bodies at 4.5 MB, which is too small for
design documents and screenshots.

## Decision

- The browser uploads straight to a **private** Vercel Blob store with `@vercel/blob`'s
  `upload()`. `/api/blob/upload` issues the token only to a signed-in user, for paths under
  `requirements/`, for allowed content types, up to 20 MB, with a random suffix.
- The client then calls `addAttachmentAction`. It accepts only Blob-store URLs (`isBlobUrl`) and
  checks that the user may edit the requirement.
- `/api/attachments/[id]` streams the file, with `private, max-age=300` caching and `nosniff`,
  to any signed-in user who can see the requirement. That is everyone, except for another
  user's requirement that was never submitted (`getAttachment()` in `src/server/queries.ts`).
- Without `BLOB_READ_WRITE_TOKEN`, attachments are disabled and the UI says so.

## Consequences

- Files never pass through a function body, and nothing is publicly reachable.
- Stored files are only deleted by the demo-data clear, after its transaction commits, and only
  when no surviving attachment uses them. Other files stay in the store.
