# Issue tracker: GitHub

Issues and specs live in https://github.com/rgilles/eedf-manager/issues.

Use the `gh` CLI from this repo. If it is unavailable on PATH,
use `/opt/github/gh/bin/gh`.

## Conventions

- Before creating issues, verify the target with
  `gh repo view --json nameWithOwner`.
- Create: `gh issue create --title "..." --body-file <file>`.
  Use a file for multiline bodies.
- Read: `gh issue view <number> --json number,title,body,labels,comments`.
- List: `gh issue list --state open --json number,title,body,labels`.
- Comment: `gh issue comment <number> --body-file <file>`.
- Label: `gh issue edit <number> --add-label "..."` or
  `--remove-label "..."`.
- Close: post an explanation, then `gh issue close <number>`.
- Link child issues with native GitHub sub-issues when available.
  Otherwise add `Part of #<parent>` to the child and a task list
  to the parent.
- Track blockers with native GitHub issue dependencies when available.
  Otherwise add `Blocked by: #<number>` to the child.
  Work is unblocked when all blockers are closed.

File issues only in the user's repository.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Skill operations

When a skill says "publish to the issue tracker", create a GitHub issue.
When it says "fetch the relevant ticket", read the GitHub issue.

## Wayfinding operations

- Map: one issue labelled `wayfinder:map`, containing Notes,
  Decisions-so-far, and Fog.
- Tickets: child issues labelled `wayfinder:<type>`, where type is
  research, prototype, grilling, or task.
- Frontier: select the first open child in map order with no open
  blockers and no assignee.
- Claim: `gh issue edit <number> --add-assignee @me`.
- Resolve: comment with the answer, close the ticket, and append
  a summary and link to the map's Decisions-so-far.
