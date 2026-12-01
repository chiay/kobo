---
id: SPEC-0002
title: 'Task Description Markdown Rendering & Preview'
status: implemented
labels:
  - implemented
created: 2026-12-01
updated: 2026-12-01
---

# Task Description Markdown Rendering & Preview

## Problem Statement

Artisans connecting to Kobo via MCP frequently write structured specifications, checklists, tables, links, and code blocks as Markdown inside a Task's `description` field. However, the Foreman Dashboard currently renders every Task description inside a small, three-row editable `<textarea>` in the Task Inspector—even on terminal Tasks whose descriptions cannot be edited—and provides no rendered view or authoring preview when creating a Task. As a result, Foremen reading rich Artisan-authored descriptions must parse raw Markdown syntax inside an input box rather than reading cleanly formatted prose.

## Solution

Add Dashboard UI-only GitHub Flavored Markdown (GFM) rendering and previewing for `Task.description` without altering shared data contracts, REST APIs, MongoDB documents, or MCP tool schemas:

- **Read-First Task Inspector:** Opening a Task displays its description in a readable container within the modal's scrollable content area with a `Markdown` / `Plain` display toggle (defaulting to `Markdown` and remembered across Tasks for the current browser session) alongside an `Edit` button for non-terminal Tasks.
- **Draft Preview & Terminal Protection:** Switching from `Edit` back to `Markdown` or `Plain` previews unsaved draft edits before saving, while terminal Tasks (`completed`, `cancelled`) present Title, Description, and Priority as read-only while keeping the `Markdown` / `Plain` toggle active.
- **Create Task Preview:** Creating a Task provides a `Write` / `Preview` toggle on the Description field so Foremen authoring Markdown can verify formatting before submitting.
- **Strict Rendering Safety & Full Localization:** Raw HTML is escaped as literal text, links are restricted to safe protocols opening in a new tab, Markdown images render as safe links rather than external image requests, and all new UI labels ship across all four Dashboard locales (`en`, `ja`, `zh-CN`, `zh-TW`).

## User Stories

1. As a Foreman inspecting a Task created by an Artisan, I want its Markdown description to render as formatted GFM by default (headings, emphasis, lists, read-only task checklists, tables, strikethrough, inline code, fenced code blocks, and links), so that I can read structured specifications cleanly without raw syntax clutter.
2. As a Foreman inspecting a Task, I want to toggle the description display between `Markdown` and `Plain` text, so that I can inspect raw Markdown formatting, indentation, or exact characters whenever needed.
3. As a Foreman switching between multiple Tasks in the same session, I want my chosen `Markdown` or `Plain` preference to stay active across Task selections, so that I do not have to re-toggle my preferred view for every Task.
4. As a Foreman reloading the Dashboard, I want the description display mode to reset to `Markdown` by default without persisting UI state in browser storage, so that the Dashboard behaves consistently with other session preferences.
5. As a Foreman inspecting a non-terminal Task (`pending`, `ready`, `in_progress`, `awaiting_review`, or `failed`), I want to click an `Edit` button to open the description `<textarea>`, so that I can modify the raw description text intentionally rather than accidentally typing into a read view.
6. As a Foreman editing a Task description, I want toggling back to `Markdown` or `Plain` before clicking `Save Changes` to preview my unsaved draft edits, so that I can verify how my changes render prior to saving.
7. As a Foreman saving changes to a non-terminal Task, I want the raw description string to be saved and the description view to return to read mode automatically, so that I immediately see the formatted result of my edit.
8. As a Foreman inspecting a Task with an empty description, I want to see a clear muted placeholder message instead of a blank box, so that it is obvious no description was provided.
9. As a Foreman inspecting a terminal Task (`completed` or `cancelled`), I want Title and Priority controls to be read-only/disabled and the `Edit` and `Save Changes` buttons to be hidden, so that the UI matches the backend's rule forbidding terminal Task edits while still letting me toggle `Markdown` / `Plain`.
10. As a Foreman inspecting a `failed` Task, I want to still edit its description, Title, and Priority before re-queuing it, so that operational recovery workflows remain unobstructed.
11. As a Foreman creating a new Task in the Create Task modal, I want to switch the Description field between `Write` and `Preview`, so that I can preview how my Markdown will look before submitting the Task.
12. As a Foreman previewing an empty Description in the Create Task modal, I want to see a helpful empty-preview placeholder, so that the preview pane clearly communicates there is nothing to render yet.
13. As a Foreman viewing untrusted or Artisan-generated descriptions containing raw HTML (`<script>`, inline event handlers, or arbitrary tags), I want raw HTML to be escaped as literal text rather than executed or injected into the DOM, so that the Dashboard is protected against XSS.
14. As a Foreman viewing descriptions with unsafe link protocols (such as `javascript:` or `data:`), I want those links to be neutralized into inert text while safe `http:`, `https:`, and `mailto:` links open in a new tab with `noopener noreferrer`, so that clicking links cannot navigate or execute scripts inside the Dashboard tab.
15. As a Foreman viewing descriptions containing Markdown image syntax, I want images to render as safe clickable links (or inert text labels if the URL is unsafe) without mounting `<img>` tags, so that external image hosts cannot leak IP addresses or trigger unintended network requests.
16. As a Foreman viewing a Markdown task checklist (`- [ ]` / `- [x]`), I want checklist checkboxes to render read-only/disabled, so that clicking a read view does not imply persisted state mutation.
17. As a Foreman using the Dashboard in English, Japanese, Simplified Chinese, or Traditional Chinese, I want all new Markdown/Plain, Edit, Write/Preview, and empty-state labels to appear in my selected language, so that the experience remains fully localized.
18. As an Artisan creating or updating Tasks via MCP, I want `Task.description` to remain a plain string with no extra format flag required, so that existing MCP contracts and prompts continue working seamlessly.

## Implementation Decisions

- **Dashboard UI-Only Scope:** Markdown rendering is strictly a Frontend Workshop Dashboard presentation option. `Task.description` remains a plain string in the Shared Domain Contracts, MongoDB persistence, REST API, and MCP Server tools (`KOBO_SCHEMA_VERSION` and backend endpoints are unchanged).
- **Session State in Workshop Context:** The Workshop Context and Provider hold a session-scoped `descriptionRenderMode` (`'markdown' | 'plain'`, defaulting to `'markdown'`) and a `setDescriptionRenderMode` action in React state without using `localStorage`.
- **Shared Safe GFM Renderer Module:** A dedicated Markdown description component wraps `react-markdown` with `remark-gfm` (without `rehype-raw` or `dangerouslySetInnerHTML`) inside a bordered container styled for Kobo's dark `stone`/`amber` theme that expands naturally within the modal's single scrollable content area:
  - Empty or whitespace-only content renders the supplied `emptyText` placeholder.
  - `'plain'` mode renders raw text preserving whitespace and wrapping (`whitespace-pre-wrap break-words`).
  - `'markdown'` mode renders GFM headings, paragraphs, emphasis, lists, blockquotes, horizontal rules, inline and fenced code blocks, tables (horizontally scrollable), strikethrough, and disabled read-only task-list checkboxes.
  - A URL validation helper parses candidate URLs and allows only `http:`, `https:`, and `mailto:` schemes; valid links open with `target="_blank"` and `rel="noopener noreferrer"`, while invalid/unsafe URLs render as inert text.
  - Markdown image nodes never mount `<img>` elements; safe image URLs render as external links labeled by alt text (or the URL), and unsafe image URLs render as inert bracketed text.
  - Raw HTML embedded in Markdown is never parsed as HTML and renders escaped as literal text.
- **Task Inspector Modal Behavior:**
  - The Task Inspector edit form computes terminal status using the shared `isTerminalTaskStatus` lifecycle helper (`completed` and `cancelled` are terminal; `failed` remains editable).
  - Non-terminal Tasks sync form fields from live Task updates only while the form is not dirty, preserving unsaved Foreman edits.
  - Description defaults to read mode using the session `descriptionRenderMode`, with a segmented control (`Markdown`, `Plain`, and—when non-terminal—`Edit`). Switching from `Edit` to `Markdown` or `Plain` previews the current draft buffer; submitting `Save Changes` persists the trimmed description via `updateTask`, clears dirty state, and exits edit mode.
  - Terminal Tasks disable Title and Priority inputs, omit the `Edit` and `Save Changes` buttons, and keep `Markdown` / `Plain` switching available.
- **Create Task Modal Behavior:** The Create Task form adds a local `Write` / `Preview` segmented toggle above its Description field; `Write` shows the `<textarea>` and `Preview` renders the current draft through the shared Markdown renderer in `'markdown'` mode with an empty-preview message, always submitting the raw trimmed string on creation.
- **Internationalization:** New translation keys for the Create Task `Write` / `Preview` / empty preview controls and Task Inspector `Markdown` / `Plain` / `Edit` / empty description controls are added to `en`, `ja`, `zh-CN`, and `zh-TW` locale dictionaries.

## Testing Decisions

- **External Behavior Only:** Tests assert observable DOM output, accessibility roles/states (`aria-pressed`, `disabled`), link/image attributes, and transport calls—never internal component state, `react-markdown` internals, or brittle visual snapshots.
- **Single High-Level Seam:** Extend the existing **Dashboard, Workshop Stage & Atelier Seam** (rendering the top-level `<App />` against `FakeWorkshopTransport`) without introducing any new test seams or modifying the backend system seam.
- **Coverage Scenarios:**
  1. Default GFM rendering in the Task Inspector (headings, emphasis, lists, disabled read-only task checkboxes, tables, strikethrough, code blocks, safe `https:` / `mailto:` links with `target="_blank" rel="noopener noreferrer"`).
  2. Toggling between `Markdown` and `Plain`, confirming session persistence across different Tasks and reset to `Markdown` on a fresh `<App />` mount.
  3. Clicking `Edit` on a non-terminal Task, previewing unsaved draft Markdown before saving, and submitting `Save Changes` to persist raw text and return to read mode.
  4. Empty description placeholder rendering in the Task Inspector.
  5. Terminal Tasks (`completed`, `cancelled`) locking Title/Priority and hiding `Edit` / `Save Changes` while keeping `Markdown` / `Plain` active, contrasted with `failed` Tasks remaining editable.
  6. `CreateTaskModal` `Write` / `Preview` toggle (including empty preview state) and raw Markdown submission.
  7. Security invariants: raw `<script>` and inline HTML render escaped as text (zero injected elements), `javascript:` links are neutralized, and Markdown images render as safe links with zero `<img>` elements mounted.
  8. Localization verification across supported locales (e.g., `ja` / `zh-CN`).
- **Prior Art:** Follows the existing `<App transport={transport} />` integration tests in the frontend dashboard seam test suite.

## Out of Scope

- Adding a persisted description format field (e.g., `descriptionFormat`) to `Task`, MongoDB schemas, REST endpoints, or MCP tools.
- Markdown rendering for `Task.result.summary`, `Task.failureReason`, `TaskActivity.message`, or `Project.description`.
- Rendering Task descriptions on Kanban cards or Task Table rows.
- Persisting the `Markdown` / `Plain` toggle across browser reloads via `localStorage`.
- Interactive/clickable task-list checkboxes that mutate the Task description.
- Loading inline external `<img>` tags, rendering raw HTML (`rehype-raw`), rich-text/WYSIWYG formatting toolbars, or syntax-highlighting libraries for fenced code blocks.

## Further Notes

- **Domain Glossary Alignment:** Uses canonical terms from `CONTEXT.md` (**Foreman**, **Artisan**, **Task**) without adding UI-formatting terms to the domain glossary.
- **ADR Alignment:** Consistent with `ADR 0002` (terminal task lifecycle state machine), `ADR 0011` (Vite + React + Tailwind frontend stack), `ADR 0012` (Kanban/Table and Task Inspector layout), and `ADR 0013` (monorepo shared contracts). No new ADR is required because keeping Markdown rendering UI-only is easily reversible.
