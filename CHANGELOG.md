# Changelog

All notable changes to Git Log are documented in this file.

## 0.1.6

### Changed

- `Pull (Rebase) from…` now offers a target-branch dropdown for the selected remote, case-insensitive filtering as you type, and keyboard selection. Manual branch entry remains available. Clearing the input hides suggestions; opening the dropdown with an empty input puts the current branch's matching remote branch first.
- Branch statistics now filter commit metadata by date before calculating line changes. Only matching non-merge commits require file diffs; periods with no matching commits skip file diffs entirely. Full history traversal is retained to count in-range ancestors with out-of-order timestamps correctly.

### Fixed

- Aligned the Remote and Target branch dropdown arrows and increased their right-side spacing.
- Matched dialog Cancel buttons to the existing secondary action button colors and hover styling.

## 0.1.5

### Added

- Added an in-panel `Git command log` showing the executed command, streamed output, exit status, and operation result. The latest operation's log is kept per repository until dismissed or replaced by another operation.

### Changed

- Replaced Git operation progress notifications with the command log. Checkout, switching back, and creating and checking out a branch show the log only on failure.
- Command logs redact URL user information, retain bounded output, and follow new output only while scrolled to the bottom.

### Fixed

- Merge and rebase actions on local branches now use the full branch reference, preventing Git from selecting a tag with the same name.
- Date-filtered branch statistics no longer omit in-range ancestors when commit timestamps are out of order, including across pages with no matching commits. Git 2.27 compatibility is preserved.

## 0.1.4

### Added

- Added a `Statistics` view for the selected branches with per-author commit and merge counts, added/deleted/net lines, and totals sorted by commit count. The reference tree stays available, and `← Commits` restores the commit layout.
- Added `Today`, `Last 7 Days` (default), `Last 30 Days`, and `All` statistics periods. Calendar periods include today and use the VS Code UI's local time zone, including daylight saving transitions and remote workspaces; `All` covers the full reachable history without date restrictions.
- Statistics query the full selected period independently of log pagination and text/author/date/path filters, deduplicate shared commits across branches, and honor `.mailmap`. Merges count as commits without duplicating line changes; binary files contribute no line counts.
- Added `Pull (Rebase)` and `Pull (Rebase) from…` to More actions, using either the configured upstream or an explicitly selected remote and branch without changing the upstream configuration.
- Added a `Merging` status row with `Continue` and `Abort` actions for merge conflicts. `Continue` stays disabled until conflicts are resolved, and `Abort` requires confirmation.

### Changed

- Standardized product UI copy and date/relative-time formatting on English while preserving repository content in its original language.

### Fixed

- Prevented global toolbar buttons from overflowing their background or overlapping filters, including when the Changed Files pane is narrowed or collapsed.
- Kept commit-hash copy shortcuts from overriding text copying in the statistics view.
- Read the latest HEAD when refreshing statistics and cancelled superseded queries when switching views, branches, periods, or repositories.

## 0.1.3

### Added

- Added `All` to the Branch filter to select Local, Remote, and Tag references together, and `HEAD (local)` to show the current HEAD's history, including detached HEAD ([#6](https://github.com/ascenx/vscode-git-log/issues/6)). Other log filters are preserved.

### Fixed

- Kept `All` filter requests valid for repositories with more than 100 references, including after deselecting an individual reference.
- Cleared `All` mode when selecting HEAD or a specific branch, checking out detached HEAD, switching back, or creating and checking out a branch, so the log follows the requested history.

## 0.1.2

### Added

- Added `Checkout (Detached HEAD)` to remote branch menus to check out a remote ref without creating a local branch.
- Added `Switch Back` (`git switch -`) and `Create Branch and Checkout…` (`git switch -c <name>`) to the detached HEAD menu.
- Added `Push HEAD…` to the detached HEAD menu and toolbar's More actions. Choose a configured remote and an existing or new destination branch to push `HEAD:refs/heads/<branch>` without creating a local branch; non-fast-forward updates are rejected ([#5](https://github.com/ascenx/vscode-git-log/issues/5)).

### Changed

- Detached checkout, switching back, and creating a branch from HEAD now clear the Branch filter while preserving other filters and return the log selection to HEAD, including when its commit hash is unchanged. Subsequent detached HEAD commits remain visible after refresh.

## 0.1.1

### Changed

- Commit Details and Changed Files reuse successful query results in bounded caches that are invalidated on repository refresh; branch and tag labels still reflect the latest ref snapshot.
- Multi-commit selections load up to four commits concurrently while preserving selection order, cancellation, and error reporting.
- Repository refreshes reuse unchanged Git metadata watchers, including shared watchers for linked worktrees, instead of recreating them.

### Fixed

- Fixed context-menu actions such as branch deletion remaining unresponsive after a completed Git operation when a newer query cancelled its post-operation refresh.
- Preserved active operation locks during workspace rescans so write actions cannot be re-enabled prematurely.
- Prevented older commit or parent selections from cancelling newer detail queries after asynchronous state persistence.
- Cancelled pending change notifications for removed repositories and updated shared watcher recipients when worktrees are removed.

## 0.1.0

### Added

- Added a dedicated `Rebasing` status row with `Continue`, `Skip`, and `Abort` actions. The status opens VS Code Source Control, `Continue` stays disabled until all conflicts are marked resolved, and destructive rebase actions require confirmation.

### Changed

- Text filtering now returns only commits that match the query instead of inserting unrelated merge commits as structural rows.

### Fixed

- Collapsed ancestry through hidden commits directly onto visible search matches, preserving continuous split-and-rejoin topology while eliminating excessive and disconnected graph lanes ([#4](https://github.com/ascenx/vscode-git-log/issues/4)).

## 0.0.9

### Added

- Added an Explorer `Git Log` submenu. Files can open the existing dedicated File History tab, while folders open the bottom Git Log with a temporary recursive path filter.

### Changed

- Folder History restores the repository's previous filters, selection, and scroll position when returning to the normal log.
- Current-line history now shows configurable, visually subdued logical context lines around each tracked change without broadening the requested Git history range beyond the selected line.

### Fixed

- Suppressed the extension's current-line blame annotation while VS Code's built-in `git.blame.editorDecoration.enabled` decoration is active, preventing duplicate blame text.
- Refined current-line history across formatting and large replacement commits by tracking the matching logical line, pairing old and new context, honoring zero-context mode, and filtering commits that only changed another line in Git's expanded `-L` range.

## 0.0.8

### Added

- Added an `All Changes` action to commit comparisons that opens every non-binary file in a single VS Code multi-file diff while retaining per-file diff selection.
- Added a persisted Commit Details placement control for switching between the full-width bottom area and the bottom of Changed Files.

### Fixed

- Cleared the `All Changes` active state after its multi-file diff is closed.
- Kept Commit Details visible below Changed Files when no file preview is selected and when the persisted placement is restored at narrow panel widths.

## 0.0.7

### Added

- Added a confirmed `Force Delete…` action directly to non-current Local Branch context menus.

### Changed

- `Go to HEAD` now locates the checked-out HEAD inside the currently displayed branch or filtered commit list, aligns it as the first visible row, and does not switch the active commit list.
- Improved large-repository responsiveness with isolated virtual commit rendering, frame-coalesced scrolling, debounced scroll persistence, indexed ref attachment, cached date formatting, concurrent repository discovery, and incremental file-history paging.
- Minified production Extension Host, Webview, and syntax-worker bundles.

### Fixed

- Preserved HEAD positioning across asynchronous filter replacements without snapping back when later commit pages are appended.
- Kept automatic commit pagination working when the final commits are aligned at the top of the viewport.
- Bounded Git command output, terminated cancelled command process groups more reliably, limited expensive copy detection on large changes, and reported background Webview errors without leaving unhandled rejections.

### Safety

- Force Delete uses `git branch -D` only after a modal confirmation that names the repository and exact branch and warns that the branch may be unmerged.

## 0.0.6

### Added

- Added theme-aware current-line blame annotations with author, relative time, and commit subject, plus full author, timestamp, hash, and message details on hover.
- Added edit-age tracking for uncommitted lines, retained across editor tab switches and extension restarts.
- Added complete stash management with optional untracked files, stash listing, change previews, apply, pop, and confirmed drop.
- Added HEAD amend with commit-message editing and staged-change inclusion.

### Fixed

- Improved current-line blame for unsaved and unstaged changes, modified renames, case-only renames, large edits, and Git stdin failures.
- Prevented commit and reference context menus from extending beyond the visible viewport.

### Safety

- Dropping a stash and amending HEAD require explicit confirmation.

## 0.0.5

### Changed

- Lowered the minimum supported Git version from 2.30 to 2.27 while preserving exact hash search and force-push target resolution.
- Simplified the Branch pane by hiding upstream branch names while retaining ahead and behind indicators.

## 0.0.4

### Added

- Added Ctrl/Cmd+click for non-contiguous commit selection while keeping Shift+click and Shift+Arrow keys for contiguous ranges.
- Added `Checkout Revision` to the single-commit context menu for checking out a commit in detached HEAD state.

### Changed

- Changed Files now combines the changed files from every selected commit and opens each file against the commit and parent that produced it.
- `Drop commits…` and `Squash commits…` remain available only for contiguous multi-commit selections, while `Checkout Revision` remains a single-commit action.
- Removed the redundant `Show Details` commit-menu action because selecting a commit already loads its details.

### Fixed

- Preserved valid contiguous and non-contiguous commit selections across repository refreshes.

## 0.0.3

### Added

- Added a dedicated Branch pane search that filters Local, Remote, and Tag references without querying the commit log.
- Added recursive, collapsible folders for slash-delimited references, including remote names that contain `/`.

### Changed

- Moved commit-specific Text/Hash, Branch, User, Date, and Path filters into the Commit pane and placed global Git actions in the upper-right toolbar.
- Unified pane toolbar and heading backgrounds, reduced outer spacing, and refined pane dividers while preserving wider resize hit targets.
- Kept the Commit header aligned with its rows throughout horizontal scrolling.

### Fixed

- Hex-like text that does not resolve to a commit now falls back to full commit-message and author search instead of returning no results.
- Fixed Changed Files transparency and overlap issues, and kept Branch, Commit, and Changed Files panes in their correct grid columns when sibling panes are collapsed.

## 0.0.2

### Added

- Added contiguous multi-commit selection with Shift+click and Shift+Up/Down.
- Added confirmed `Drop commits…` and `Squash commits…` actions for the current branch's linear first-parent history.
- Added an editable squash message dialog prefilled with the selected commits' complete messages in visible top-to-bottom order.
- Added a warning-colored Force Delete recovery action when a local branch cannot be deleted because it is not fully merged.
- Added Tag-triggered GitHub Actions packaging and GitHub Release publishing for VSIX files.

### Changed

- Lowered the minimum supported VS Code version to 1.85.2 and aligned Extension Host bundles with its Node 18 runtime.
- Clicking or double-clicking a branch now selects and displays its commit history without checking it out; checkout is available explicitly from the Ref context menu.
- Commit Log text is no longer natively selectable, preventing browser text highlighting from overlapping multi-row commit selection.
- Error notices remain visible for five seconds before being dismissed automatically.

### Fixed

- Fixed line-history path parsing for quoted Unicode and emoji filenames emitted by Git on Linux.
- Editor-history commands now return their asynchronous work so callers and CI wait until the requested tab is open.

### Safety

- Drop and Squash require a clean worktree and destructive confirmation.
- History rewriting is limited to a contiguous range on the checked-out branch's first-parent chain and rejects root commits, merge commits, stale plans, and branch or HEAD changes during confirmation.
- Rebase execution disables automatic stashing and reference updates so unrelated local branches are not rewritten.

## 0.0.1

- Initial public release of the Git Log workbench, commit graph, changed-file browser, repository operations, and editor line/file history tools.
