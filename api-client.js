/* ==========================================================================
   Asynchronous JavaScript & RESTful APIs
   Vanilla JS, no dependencies. Demonstrates a small API client layer built
   on fetch + async/await: CRUD requests, error handling, request
   cancellation, timeouts, retries with backoff, and race-condition-safe
   rendering — patterns that pair with the earlier state-management file.
   ========================================================================== */

"use strict";

/* --------------------------------------------------------------------------
   1. API Client
   Centralizes fetch logic so every call handles headers, JSON parsing,
   and errors the same way instead of repeating boilerplate everywhere.
   -------------------------------------------------------------------------- */
const API_BASE_URL = "https://jsonplaceholder.typicode.com";

class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

async function apiRequest(path, { method = "GET", body, signal, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  // Combine caller-provided signal (e.g. from a cancel button) with a timeout
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  if (signal) signal.addEventListener("abort", () => controller.abort());

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    // Attempt to parse JSON even on error responses, since APIs often
    // return a structured error body worth surfacing to the user.
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;

    if (!response.ok) {
      throw new ApiError(`Request failed with status ${response.status}`, response.status, data);
    }

    return data;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new ApiError("Request timed out or was cancelled.", 0, null);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/* --------------------------------------------------------------------------
   2. Resource-Specific Methods (CRUD)
   Thin wrappers over apiRequest for a single resource. Swap the path or
   base URL to point this at any REST API with the same shape.
   -------------------------------------------------------------------------- */
const PostsApi = {
  list: (signal) => apiRequest("/posts?_limit=10", { signal }),
  get: (id, signal) => apiRequest(`/posts/${id}`, { signal }),
  create: (post, signal) => apiRequest("/posts", { method: "POST", body: post, signal }),
  update: (id, post, signal) => apiRequest(`/posts/${id}`, { method: "PUT", body: post, signal }),
  remove: (id, signal) => apiRequest(`/posts/${id}`, { method: "DELETE", signal }),
};

/* --------------------------------------------------------------------------
   3. Retry with Exponential Backoff
   Wraps any async function and retries on failure, useful for flaky
   networks or rate-limited endpoints (429/503).
   -------------------------------------------------------------------------- */
async function withRetry(fn, { retries = 3, baseDelayMs = 300 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const isRetryable = !(err instanceof ApiError) || err.status === 429 || err.status >= 500;
      if (!isRetryable || attempt === retries) break;

      const delay = baseDelayMs * 2 ** attempt + Math.random() * 100; // jitter
      await sleep(delay);
    }
  }
  throw lastError;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* --------------------------------------------------------------------------
   4. Race-Condition-Safe List Loading
   If the user triggers a second request before the first resolves (e.g.
   fast pagination clicks), only the *latest* request's result should be
   rendered. AbortController on the previous request handles this cleanly.
   -------------------------------------------------------------------------- */
let currentListController = null;

async function loadPosts() {
  const listEl = document.querySelector("#post-list");
  const statusEl = document.querySelector("#load-status");
  if (!listEl) return;

  // Cancel any in-flight request before starting a new one
  currentListController?.abort();
  currentListController = new AbortController();

  setStatus(statusEl, "Loading posts…");
  listEl.setAttribute("aria-busy", "true");

  try {
    const posts = await withRetry(() => PostsApi.list(currentListController.signal));
    renderPosts(listEl, posts);
    setStatus(statusEl, `Loaded ${posts.length} posts.`);
  } catch (err) {
    if (err.message.includes("cancelled")) return; // superseded by a newer request
    setStatus(statusEl, describeError(err), true);
  } finally {
    listEl.setAttribute("aria-busy", "false");
  }
}

/* --------------------------------------------------------------------------
   5. Create / Delete Flows
   Optimistic UI update on delete, with rollback if the request fails.
   -------------------------------------------------------------------------- */
async function createPost(formData) {
  const statusEl = document.querySelector("#form-status");
  setStatus(statusEl, "Saving…");

  try {
    const created = await withRetry(() => PostsApi.create(formData));
    setStatus(statusEl, `Post "${created.title}" saved.`);
    return created;
  } catch (err) {
    setStatus(statusEl, describeError(err), true);
    throw err;
  }
}

async function deletePostOptimistic(id, listEl) {
  const itemEl = listEl.querySelector(`[data-post-id="${id}"]`);
  const previousHtml = itemEl?.outerHTML;

  // Remove immediately for a responsive feel, before the server confirms
  itemEl?.remove();

  try {
    await withRetry(() => PostsApi.remove(id));
  } catch (err) {
    // Roll back on failure so the UI never lies about server state
    if (previousHtml) listEl.insertAdjacentHTML("beforeend", previousHtml);
    setStatus(document.querySelector("#load-status"), describeError(err), true);
  }
}

/* --------------------------------------------------------------------------
   6. Parallel Requests
   Promise.all for independent requests that can run concurrently;
   Promise.allSettled when some failures are acceptable.
   -------------------------------------------------------------------------- */
async function loadPostWithComments(postId, signal) {
  const [postResult, commentsResult] = await Promise.allSettled([
    apiRequest(`/posts/${postId}`, { signal }),
    apiRequest(`/posts/${postId}/comments`, { signal }),
  ]);

  return {
    post: postResult.status === "fulfilled" ? postResult.value : null,
    comments: commentsResult.status === "fulfilled" ? commentsResult.value : [],
    commentsFailed: commentsResult.status === "rejected",
  };
}

/* --------------------------------------------------------------------------
   7. Rendering & Status Helpers
   -------------------------------------------------------------------------- */
function renderPosts(listEl, posts) {
  listEl.innerHTML = "";
  posts.forEach((post) => {
    const li = document.createElement("li");
    li.className = "card";
    li.dataset.postId = post.id;
    li.innerHTML = `
      <p class="card-title">${escapeHtml(post.title)}</p>
      <p class="card-body">${escapeHtml(post.body)}</p>
      <button class="btn btn-outline" data-delete-id="${post.id}">Delete</button>
    `;
    listEl.appendChild(li);
  });
}

function setStatus(el, message, isError = false) {
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("font-error", isError);
}

function describeError(err) {
  if (err instanceof ApiError) {
    if (err.status === 0) return "The request timed out. Please try again.";
    if (err.status === 404) return "That resource could not be found.";
    if (err.status >= 500) return "The server had a problem. Please try again shortly.";
    return `Request failed (status ${err.status}).`;
  }
  return "Something went wrong. Please try again.";
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/* --------------------------------------------------------------------------
   8. Init
   -------------------------------------------------------------------------- */
document.addEventListener("DOMContentLoaded", () => {
  loadPosts();

  document.querySelector("#post-list")?.addEventListener("click", (e) => {
    const deleteId = e.target.closest("[data-delete-id]")?.dataset.deleteId;
    if (deleteId) deletePostOptimistic(Number(deleteId), e.target.closest("#post-list"));
  });

  document.querySelector("#new-post-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const formData = {
      title: form.title.value,
      body: form.body.value,
      userId: 1,
    };
    await createPost(formData);
    form.reset();
    loadPosts();
  });

  document.querySelector("#reload-btn")?.addEventListener("click", loadPosts);
});
