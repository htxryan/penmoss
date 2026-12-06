Driftwood is a small, open-source feed reader that keeps everything on your own disk. 0.4 is about **offline reading** and a faster first sync. Ship date: **Friday, November 20**. #driftwood #release

## Milestones

| Milestone             | Owner | Status      | Due    |
| --------------------- | ----- | ----------- | ------ |
| Offline article cache | Ana   | Done        | Oct 30 |
| Parallel feed fetch   | Theo  | In review   | Nov 9  |
| OPML import           | Wren  | In progress | Nov 13 |
| Release and notes     | Ana   | Not started | Nov 20 |

## How a refresh works

```mermaid
flowchart LR
  A[Feed list] --> B(Fetch in parallel)
  B --> C{Changed?}
  C -->|yes| D[Parse and store]
  C -->|no| E[Keep cached copy]
  D --> F[Inbox]
  E --> F
```

## Before we ship

- [x] Cache articles and images for offline reading
- [x] Respect each feed's ETag and Last-Modified
- [x] Fetch up to eight feeds at once
- [ ] Import subscriptions from OPML
- [ ] Draft the [[Release notes 0.4]]
- [ ] Test on a slow connection
