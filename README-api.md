# Asynchronous JavaScript & RESTful APIs

A vanilla JavaScript file demonstrating a small, dependency-free API client layer built on `fetch` + `async/await`: CRUD requests, error handling, cancellation, timeouts, retries with backoff, and race-condition-safe rendering.

## Files

- `api-client.js` — self-contained script, no dependencies, no build step

## Architecture overview

| Section | Purpose |
|---|---|
| API Client | `apiRequest()` centralizes headers, JSON parsing, and error handling for every call |
| Resource Methods | `PostsApi` — thin CRUD wrappers (`list`, `get`, `create`, `update`, `remove`) |
| Retry Logic | `withRetry()` — exponential backoff with jitter for flaky/rate-limited requests |
| Race-Safe Loading | Cancels a previous in-flight request when a newer one starts |
| Create / Delete Flows | Optimistic UI updates, with rollback on failure |
| Parallel Requests | `Promise.allSettled` for independent calls where partial failure is OK |
| Rendering & Status | DOM updates and user-facing error messages |
| Init | Wires everything up on `DOMContentLoaded` |

## Key concepts

- **Centralized error type** — every failure surfaces as an `ApiError` with a `status` and parsed `body`, so UI code doesn't need to guess what went wrong
- **Timeout + cancellation** — every request aborts automatically after 8 seconds; an external `AbortSignal` can also be passed in (e.g. a "Cancel" button)
- **Retry with exponential backoff** — only retries genuinely retryable failures (timeouts, `429`, `5xx`); client errors (`4xx` besides 429) fail immediately
- **Avoiding race conditions** — if a user re-triggers a list load before the first request finishes, the stale request is aborted so its result can never overwrite the newer one
- **Optimistic UI** — deleting an item removes it from the screen immediately, then rolls back visually if the server rejects the delete
- **`Promise.all` vs `Promise.allSettled`** — used deliberately: `allSettled` when one endpoint failing (e.g. comments) shouldn't block rendering the other (e.g. the post itself)
- **User-facing error messages** — `describeError()` translates HTTP status codes into plain-language messages instead of showing raw error text

## How to use

The script points at the free test API `jsonplaceholder.typicode.com` by default, so it runs immediately with no setup. To use your own backend, change:

```js
const API_BASE_URL = "https://your-api.example.com";
```

and update the paths inside `PostsApi` to match your endpoints.

Add the matching markup hooks:

```html
<ul id="post-list" aria-busy="false"></ul>
<p id="load-status" role="status"></p>
<button id="reload-btn">Reload</button>

<form id="new-post-form">
  <input name="title" required>
  <textarea name="body" required></textarea>
  <button type="submit">Create post</button>
</form>
<p id="form-status" role="status"></p>

<script src="api-client.js"></script>
```

## Extending

- Add a new resource by copying the `PostsApi` pattern with a new base path (e.g. `UsersApi`)
- Add auth by setting an `Authorization` header inside `apiRequest()`
- Add pagination by extending `PostsApi.list` to accept a page/offset parameter

## Browser support

Uses standard ES2017+ features: `fetch`, `AbortController`, `async/await`, `Promise.allSettled`, optional chaining, and nullish coalescing-adjacent patterns. No transpilation needed for current-generation browsers.

## Related

- `app-logic.js` — state management layer (observable store, form validation)
- `advanced-responsive.css` — provides the `.card`, `.btn` styles this script targets
- `semantic-accessibility-demo.html` — base HTML structure
