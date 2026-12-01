# AI Code Review

The authenticated code-review API is mounted at `/api/code-reviews`. Every
request requires the existing JWT bearer token.

## Endpoints

- `POST /api/code-reviews` creates a review. The JSON body requires `language`
  (`cpp`, `java`, `python`, `javascript`, or `typescript`), `reviewMode`
  (`general`, `bugs`, `security`, `performance`, or `code_quality`), and
  `sourceCode`. `fileName` is optional and, when provided, its extension must
  match the selected language. Source is limited to 50 KiB. The response
  contains structured findings and does not include source code.
- `GET /api/code-reviews?limit=20&offset=0` returns the authenticated user's
  paginated review history. `limit` is 1–100 and `offset` is 0–100,000.
- `GET /api/code-reviews/:reviewId` retrieves one review owned by the
  authenticated user. Unknown and foreign-owned reviews return the same 404.
- `DELETE /api/code-reviews/:reviewId` deletes one owned review and its saved
  source. Unknown and foreign-owned reviews return the same 404.

Review creation is limited to five requests per authenticated user in a
15-minute window using PostgreSQL-backed request counters. A limit response is
HTTP 429. Review output is advisory and does not represent code execution or a
guarantee of security.

## Storage and privacy

Migration `008_code_reviews.sql` creates the review and request-limit tables.
Apply it through the environment's established database migration process
after the base users schema is present. It has not been applied to a live
database as part of this verification.

Source code is sent to the configured AI provider and stored with the review.
It is not logged by the code-review service and is omitted from create, history,
and detail API responses. Users can delete individual reviews; deleting the
owning account removes its reviews and rate-limit row through foreign-key
cascades. No automatic application-level expiry is configured. Provider-side
processing/retention and database backup expiry require separate operational
policy verification.
