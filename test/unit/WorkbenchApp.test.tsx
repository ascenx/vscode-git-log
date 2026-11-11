// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../webview/src/App';
import {
  parseWebviewMessage,
  type ExtensionToWebviewMessage,
  type WebviewToExtensionMessage,
} from '../../src/protocol/messages';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const postedMessages: WebviewToExtensionMessage[] = [];
let storedWebviewState: unknown;
const setWebviewState = vi.fn((state: unknown) => {
  storedWebviewState = state;
});
beforeEach(() => {
  postedMessages.length = 0;
  storedWebviewState = undefined;
  setWebviewState.mockClear();
  window.acquireVsCodeApi = () => ({
    postMessage(message) {
      postedMessages.push(message);
    },
    getState() {
      return storedWebviewState;
    },
    setState: setWebviewState,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: undefined,
  });
});

function completeLatestOperation(): void {
  const operation = postedMessages.filter((message) => message.type === 'runOperation').at(-1);
  expect(operation?.type).toBe('runOperation');
  if (!operation || operation.type !== 'runOperation') return;
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'operationCompleted',
          requestId: operation.requestId,
          repositoryId: operation.repositoryId,
          message: 'completed',
        },
      }),
    );
  });
}

function initializeCommitRangeFixture() {
  const newest = 'c'.repeat(40);
  const middle = 'b'.repeat(40);
  const oldest = 'a'.repeat(40);
  const commits = [
    {
      hash: newest,
      parents: [middle],
      subject: 'newest commit',
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      authorTime: 3,
      commitTime: 3,
      refs: [],
    },
    {
      hash: middle,
      parents: [oldest],
      subject: 'middle commit',
      authorName: 'Bob',
      authorEmail: 'bob@example.com',
      authorTime: 2,
      commitTime: 2,
      refs: [],
    },
    {
      hash: oldest,
      parents: ['d'.repeat(40)],
      subject: 'oldest commit',
      authorName: 'Carol',
      authorEmail: 'carol@example.com',
      authorTime: 1,
      commitTime: 1,
      refs: [],
    },
  ];
  render(<App />);
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'initialize',
          requestId: 'ready-commit-range',
          repositories: [
            {
              id: 'repo-commit-range',
              rootUri: 'file:///workspace/commit-range',
              gitDirUri: 'file:///workspace/commit-range/.git',
              displayName: 'commit-range',
              isBare: false,
              currentBranch: 'main',
              head: newest,
            },
          ],
          selectedRepositoryId: 'repo-commit-range',
          pageSize: 500,
          maxCachedCommits: 5000,
          layout: {
            refsWidth: 220,
            filesWidth: 320,
            detailsHeight: 156,
            filesViewMode: 'tree',
          },
        },
      }),
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'repositoryData',
          requestId: 'ready-commit-range',
          repositoryId: 'repo-commit-range',
          refs: [],
          commits,
          filters: { text: '', branches: [], authors: [], paths: [] },
          replace: true,
          hasMore: false,
        },
      }),
    );
  });
  postedMessages.length = 0;
  return { newest, middle, oldest, commits };
}

describe('WorkbenchApp', () => {
  function startBranchSwitch(kind: 'checkout' | 'checkoutDetached' | 'checkoutRemote' | 'switchPrevious' | 'createAndCheckoutBranch') {
    const { newest, middle, commits } = initializeCommitRangeFixture();
    if (kind === 'switchPrevious' || kind === 'createAndCheckoutBranch') {
      updateHeadRepository(newest);
      fireEvent.contextMenu(screen.getByTitle(newest));
      if (kind === 'switchPrevious') {
        fireEvent.click(screen.getByRole('menuitem', { name: 'Switch Back' }));
      } else {
        fireEvent.click(screen.getByRole('menuitem', { name: 'Create Branch and Checkout…' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), { target: { value: 'feature/log' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create and Checkout' }));
      }
    } else {
      const remote = kind !== 'checkout';
      const fullName = remote ? 'refs/remotes/origin/feature' : 'refs/heads/feature';
      act(() => window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'repositoryData', requestId: 'switch-refs', repositoryId: 'repo-commit-range',
        refs: [{ fullName, shortName: remote ? 'origin/feature' : 'feature',
          kind: remote ? 'remote' : 'local', ...(remote ? { remote: 'origin' } : {}),
          target: middle, ahead: 0, behind: 0, isCurrent: false }],
        commits, filters: { text: '', branches: [], authors: [], paths: [] }, replace: true, hasMore: false,
      } })));
      fireEvent.contextMenu(screen.getByTitle(fullName));
      const label = kind === 'checkout' ? 'Checkout'
        : kind === 'checkoutDetached' ? 'Checkout (Detached HEAD)' : 'Checkout as New Local…';
      fireEvent.click(screen.getByRole('menuitem', { name: label }));
      if (kind === 'checkoutRemote') fireEvent.click(screen.getByRole('button', { name: 'Checkout' }));
    }
    const operation = postedMessages.find((message) => message.type === 'runOperation');
    if (!operation || operation.type !== 'runOperation') throw new Error('Missing branch switch');
    expect(operation.operation.kind).toBe(kind);
    return operation;
  }

  describe.each(['checkout', 'checkoutDetached', 'checkoutRemote', 'switchPrevious', 'createAndCheckoutBranch'] as const)(
    '%s command log', (kind) => {
      it.each(['operationCompleted', 'operationCancelled', 'error'] as const)(
        'only shows the captured log on failure, with outcome %s', (terminalType) => {
          const operation = startBranchSwitch(kind);
          act(() => window.dispatchEvent(new MessageEvent('message', { data: {
            type: 'operationLog', requestId: operation.requestId,
            repositoryId: operation.repositoryId, text: '$ git switch feature\ncheckout output\n',
          } })));
          expect(screen.queryByRole('region', { name: 'Git command log' })).not.toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeDisabled();
          act(() => window.dispatchEvent(new MessageEvent('message', { data: {
            type: terminalType, requestId: operation.requestId, repositoryId: operation.repositoryId,
            message: 'Checkout result.', ...(terminalType === 'error' ? { detail: 'error: local changes would be overwritten' } : {}),
          } })));
          expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeEnabled();
          if (terminalType === 'error') {
            expect(screen.getByRole('log')).toHaveTextContent('checkout output');
            expect(screen.getByRole('log')).toHaveTextContent('local changes would be overwritten');
            expect(screen.getByRole('status')).toHaveTextContent('Failed');
            fireEvent.click(screen.getByRole('button', { name: 'Close Git command log' }));
          }
          expect(screen.queryByRole('region', { name: 'Git command log' })).not.toBeInTheDocument();
        },
      );
    },
  );

  it.each(['operationCompleted', 'operationCancelled', 'error'] as const)(
    'retains streamed command logs after %s until manually closed', (terminalType) => {
      initializeCommitRangeFixture();
      fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
      const operation = postedMessages.find((message) => message.type === 'runOperation');
      if (!operation || operation.type !== 'runOperation') throw new Error('Missing operation');
      const sendLog = (text: string, requestId = operation.requestId): void => {
        act(() => window.dispatchEvent(new MessageEvent('message', { data: {
          type: 'operationLog', requestId, repositoryId: operation.repositoryId, text,
        } })));
      };
      sendLog('$ git fetch --all --prune\n');
      sendLog('Fetching origin\n');
      sendLog('stale output', 'previous-operation');
      expect(screen.getByRole('region', { name: 'Git command log' })).toHaveTextContent('Fetching origin');
      expect(screen.queryByText(/stale output/u)).not.toBeInTheDocument();
      act(() => window.dispatchEvent(new MessageEvent('message', { data: {
        type: terminalType, requestId: operation.requestId, repositoryId: operation.repositoryId,
        message: 'Fetch finished.', ...(terminalType === 'error' ? { detail: 'fatal: remote unavailable' } : {}),
      } })));
      expect(screen.getByRole('region', { name: 'Git command log' })).toHaveTextContent('$ git fetch');
      expect(screen.getByRole('status')).toHaveTextContent(
        terminalType === 'error' ? 'Failed' : terminalType === 'operationCancelled' ? 'Cancelled' : 'Completed',
      );
      if (terminalType === 'error') expect(screen.getByRole('log')).toHaveTextContent('fatal: remote unavailable');
      vi.useFakeTimers();
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByRole('region', { name: 'Git command log' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close Git command log' }));
      expect(screen.queryByRole('region', { name: 'Git command log' })).not.toBeInTheDocument();
    },
  );

  it('bounds retained output and leaves copy shortcuts available in the command log', () => {
    initializeCommitRangeFixture();
    fireEvent.click(screen.getByText('newest commit'));
    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    const operation = postedMessages.find((message) => message.type === 'runOperation');
    if (!operation || operation.type !== 'runOperation') throw new Error('Missing operation');
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'operationLog', requestId: operation.requestId, repositoryId: operation.repositoryId,
      text: `old output\n${'x'.repeat(300_000)}\nlatest output\n`,
    } })));
    const body = screen.getByRole('log');
    expect(body.textContent?.length).toBeLessThan(270_000);
    expect(body).toHaveTextContent('[Earlier output truncated]');
    expect(body).toHaveTextContent('latest output');
    expect(body).not.toHaveTextContent('old output');
    fireEvent.keyDown(body, { key: 'c', ctrlKey: true });
    expect(postedMessages.filter((message) => message.type === 'copyToClipboard')).toHaveLength(0);
  });

  it('keeps a dismissed running log closed without releasing the operation lock', () => {
    initializeCommitRangeFixture();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    const operation = postedMessages.find((message) => message.type === 'runOperation');
    if (!operation || operation.type !== 'runOperation') throw new Error('Missing operation');
    fireEvent.click(screen.getByRole('button', { name: 'Close Git command log' }));
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'operationLog', requestId: operation.requestId, repositoryId: operation.repositoryId, text: 'more output\n',
    } })));
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeDisabled();
    completeLatestOperation();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    expect(screen.getByRole('region', { name: 'Git command log' })).toBeInTheDocument();
    expect(screen.getByRole('log')).not.toHaveTextContent('more output');
  });

  it('exposes the actual changed-files width so filters can reserve global toolbar space', () => {
    initializeCommitRangeFixture();
    const shell = document.querySelector<HTMLElement>('.workbench-shell');
    expect(shell?.style.getPropertyValue('--files-pane-width')).toBe('320px');
    const divider = screen.getByRole('separator', { name: 'Resize changed files pane' });
    for (let index = 0; index < 10; index++) {
      fireEvent.keyDown(divider, { key: 'ArrowRight' });
    }
    expect(shell?.style.getPropertyValue('--files-pane-width')).toBe('220px');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse changed files pane' }));
    expect(shell?.style.getPropertyValue('--files-pane-width')).toBe('0px');
  });

  it('switches to branch statistics and restores the commit layout when closed', () => {
    initializeCommitRangeFixture();
    fireEvent.click(screen.getByText('newest commit'));
    const files = screen.getByRole('region', { name: 'Changed files' });
    fireEvent.click(screen.getByRole('button', { name: 'Statistics' }));
    expect(screen.getByRole('tab', { name: 'Last 7 Days' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Git references' })).toBeVisible();
    expect(files).not.toBeVisible();
    expect(screen.queryByRole('grid', { name: 'Commit log' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand changed files pane' })).toBeDisabled();
    postedMessages.length = 0;
    fireEvent.keyDown(screen.getByRole('region', { name: 'Branch statistics view' }), { key: 'c', ctrlKey: true });
    expect(postedMessages.some((message) => message.type === 'copyToClipboard')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back to commits' }));
    expect(screen.getByRole('grid', { name: 'Commit log' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Changed files' })).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Last 30 Days' })).not.toBeInTheDocument();
  });

  it('marks structural graph context rows separately from filter matches', () => {
    const { commits, middle } = initializeCommitRangeFixture();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'graph-context-row',
            repositoryId: 'repo-commit-range',
            refs: [],
            commits: commits.map((commit) =>
              commit.hash === middle ? { ...commit, filterMatch: false } : commit,
            ),
            filters: { text: 'commit', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByText('middle commit').closest('[role="row"]')).toHaveClass(
      'filter-context',
    );
    expect(screen.getByText('newest commit').closest('[role="row"]')).not.toHaveClass(
      'filter-context',
    );
  });

  function updateHeadRepository(head: string, overrides: Record<string, unknown> = {}): void {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'repositoriesUpdated', requestId: 'head-updated',
        selectedRepositoryId: 'repo-commit-range',
        repositories: [{
          id: 'repo-commit-range', rootUri: 'file:///workspace/commit-range',
          gitDirUri: 'file:///workspace/commit-range/.git', displayName: 'commit-range',
          isBare: false, head, ...overrides,
        }],
      } }));
    });
  }

  function openPullFromDialog() {
    const { newest } = initializeCommitRangeFixture();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pull (Rebase) from…' }));
    const request = postedMessages.filter((message) => message.type === 'requestPullTargets').at(-1);
    if (request?.type !== 'requestPullTargets') throw new Error('Expected pull targets request');
    return { request, newest };
  }

  function loadPullRemotes(requestId: string, remotes: string[]): void {
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'pullTargetsLoaded', requestId, repositoryId: 'repo-commit-range', remotes,
    } })));
  }

  it('pulls with rebase from a selected remote and branch', () => {
    const { request } = openPullFromDialog();
    const dialog = screen.getByRole('dialog', { name: 'Pull (Rebase) from…' });
    const submit = within(dialog).getByRole('button', { name: 'Pull (Rebase)' });
    expect(submit).toBeDisabled();
    loadPullRemotes(request.requestId, ['origin', 'team/origin']);
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Remote' }), { target: { value: 'team/origin' } });
    const branch = within(dialog).getByRole('combobox', { name: 'Target branch' });
    fireEvent.change(branch, { target: { value: 'main:other' } });
    expect(submit).toBeDisabled();
    fireEvent.change(branch, { target: { value: ' feature/work ' } });
    expect(submit).toBeEnabled();
    expect(within(dialog).getByText('git pull --rebase team/origin feature/work')).toBeInTheDocument();
    fireEvent.click(submit);
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-commit-range',
      operation: { kind: 'pull', rebase: true, remote: 'team/origin', branch: 'feature/work' },
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists and filters pull branches for the selected remote and submits the chosen branch', () => {
    const { request, newest } = openPullFromDialog();
    loadPullRemotes(request.requestId, ['origin', 'team/origin']);
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'repositoryData', requestId: 'pull-branch-refs', repositoryId: 'repo-commit-range',
      refs: ['origin/main', 'origin/feature/Log', 'team/origin/release'].map((name) => ({
        fullName: `refs/remotes/${name}`, shortName: name, kind: 'remote',
        remote: name.startsWith('team/') ? 'team/origin' : 'origin',
        target: newest, ahead: 0, behind: 0, isCurrent: false,
      })),
      commits: [], filters: { text: '', branches: [], authors: [], paths: [] },
      replace: false, hasMore: false,
    } })));
    const dialog = screen.getByRole('dialog', { name: 'Pull (Rebase) from…' });
    const branch = within(dialog).getByRole('combobox', { name: 'Target branch' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show target branches' }));
    const list = within(dialog).getByRole('listbox');
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual(['main', 'feature/Log']);
    expect(within(list).getByRole('option', { name: 'main' })).toBeInTheDocument();
    expect(within(list).queryByRole('option', { name: 'release' })).not.toBeInTheDocument();
    fireEvent.change(branch, { target: { value: 'LOG' } });
    expect(within(list).queryByRole('option', { name: 'main' })).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole('option', { name: 'feature/Log' }));
    expect(branch).toHaveValue('feature/Log');
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Remote' }), { target: { value: 'team/origin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show target branches' }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'release' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull (Rebase)' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', operation: { kind: 'pull', rebase: true, remote: 'team/origin', branch: 'release' },
    }));
  });

  it('opens branch suggestions while typing and closes them with Escape before closing the dialog', () => {
    const { request } = openPullFromDialog();
    loadPullRemotes(request.requestId, ['origin']);
    const branch = screen.getByRole('combobox', { name: 'Target branch' });
    fireEvent.change(branch, { target: { value: 'custom/branch' } });
    expect(screen.getByRole('listbox')).toHaveTextContent('No matching branches.');
    fireEvent.keyDown(branch, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(branch).toHaveValue('custom/branch');
    fireEvent.keyDown(branch, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(['empty', 'error'] as const)('disables targeted pull when remote loading returns %s', (result) => {
    const { request } = openPullFromDialog();
    if (result === 'empty') {
      loadPullRemotes(request.requestId, []);
      expect(screen.getByText('No remotes configured.')).toBeInTheDocument();
    } else {
      act(() => window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'error', requestId: request.requestId, repositoryId: request.repositoryId,
        message: 'Unable to read remotes',
      } })));
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to read remotes');
    }
    fireEvent.change(screen.getByRole('combobox', { name: 'Target branch' }), { target: { value: 'main' } });
    expect(screen.getByRole('button', { name: 'Pull (Rebase)' })).toBeDisabled();
  });

  it('ignores stale pull target replies and cancels with Escape', () => {
    const { request } = openPullFromDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pull (Rebase) from…' }));
    loadPullRemotes(request.requestId, ['stale']);
    expect(screen.queryByRole('option', { name: 'stale' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pull (Rebase)' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Target branch' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  it('closes the pull target dialog when repository state changes to detached HEAD', () => {
    const { request, newest } = openPullFromDialog();
    updateHeadRepository(newest);
    loadPullRemotes(request.requestId, ['origin']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  it('closes the pull target dialog when selecting another repository and ignores its late reply', () => {
    const { request, newest } = openPullFromDialog();
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'repositoriesUpdated', requestId: 'add-pull-repository',
      selectedRepositoryId: 'repo-commit-range',
      repositories: ['repo-commit-range', 'repo-other'].map((id) => ({
        id, rootUri: `file:///workspace/${id}`, gitDirUri: `file:///workspace/${id}/.git`,
        displayName: id, isBare: false, head: newest, currentBranch: 'main',
      })),
    } })));
    expect(screen.getByRole('dialog', { name: 'Pull (Rebase) from…' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), { target: { value: 'repo-other' } });
    loadPullRemotes(request.requestId, ['origin']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  function openPushHeadDialog(entry: 'head' | 'toolbar' = 'head') {
    const { newest } = initializeCommitRangeFixture();
    updateHeadRepository(newest);
    if (entry === 'head') fireEvent.contextMenu(screen.getByTitle(newest));
    else fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Push HEAD…' }));
    const request = postedMessages.filter((message) => message.type === 'requestPushHeadTargets').at(-1);
    if (request?.type !== 'requestPushHeadTargets') throw new Error('Expected push targets request');
    return { request, newest };
  }

  function loadPushRemotes(requestId: string, remotes: string[]): void {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'pushHeadTargetsLoaded', requestId, repositoryId: 'repo-commit-range', remotes,
      } }));
    });
  }

  it.each(['head', 'toolbar'] as const)('pushes detached HEAD to the selected destination from the %s menu', (entry) => {
    const { request, newest } = openPushHeadDialog(entry);
    const dialog = screen.getByRole('dialog', { name: 'Push HEAD' });
    expect(within(dialog).getByRole('button', { name: 'Push' })).toBeDisabled();
    loadPushRemotes(request.requestId, ['upstream', 'origin']);
    expect(within(dialog).getByRole('combobox', { name: 'Remote' })).toHaveValue('origin');
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Remote' }), { target: { value: 'upstream' } });
    const branch = within(dialog).getByRole('textbox', { name: 'Target branch' });
    fireEvent.change(branch, { target: { value: 'main:other' } });
    expect(within(dialog).getByRole('button', { name: 'Push' })).toBeDisabled();
    fireEvent.change(branch, { target: { value: 'feature/work' } });
    expect(within(dialog).getByText('HEAD → upstream/feature/work')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Push' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-commit-range',
      operation: { kind: 'pushHead', remote: 'upstream', branch: 'feature/work' },
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByTitle(newest));
    expect(screen.getByRole('menuitem', { name: 'Push HEAD…' })).toBeDisabled();
  });

  it('does not push when no remotes are configured', () => {
    const { request } = openPushHeadDialog();
    loadPushRemotes(request.requestId, []);
    expect(screen.getByText('No remotes configured.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Target branch' }), { target: { value: 'feature' } });
    expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  it('ignores stale push target responses after cancelling and reopening the dialog', () => {
    const { request, newest } = openPushHeadDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.contextMenu(screen.getByTitle(newest));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Push HEAD…' }));
    const next = postedMessages.filter((message) => message.type === 'requestPushHeadTargets').at(-1);
    if (next?.type !== 'requestPushHeadTargets') throw new Error('Expected push targets request');
    loadPushRemotes(request.requestId, ['stale']);
    expect(screen.queryByRole('option', { name: 'stale' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled();
    loadPushRemotes(next.requestId, ['upstream']);
    expect(screen.getByRole('combobox', { name: 'Remote' })).toHaveValue('upstream');
  });

  it('shows push target loading errors without enabling a push', () => {
    const { request } = openPushHeadDialog();
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'error', requestId: request.requestId, repositoryId: request.repositoryId,
      message: 'Unable to read remotes',
    } })));
    const dialog = screen.getByRole('dialog', { name: 'Push HEAD' });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Unable to read remotes');
    expect(within(dialog).getByRole('button', { name: 'Push' })).toBeDisabled();
  });

  it('cancels the HEAD push dialog with Escape without starting an operation', () => {
    openPushHeadDialog();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Target branch' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Push HEAD' })).not.toBeInTheDocument();
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  it('closes a pending HEAD push dialog when selecting another repository', () => {
    const { request, newest } = openPushHeadDialog();
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'repositoriesUpdated', requestId: 'add-repository',
      selectedRepositoryId: 'repo-commit-range',
      repositories: ['repo-commit-range', 'repo-other'].map((id) => ({
        id, rootUri: `file:///workspace/${id}`, gitDirUri: `file:///workspace/${id}/.git`,
        displayName: id, isBare: false, head: newest,
      })),
    } })));
    fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), { target: { value: 'repo-other' } });
    loadPushRemotes(request.requestId, ['origin']);
    expect(screen.queryByRole('dialog', { name: 'Push HEAD' })).not.toBeInTheDocument();
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toEqual([]);
  });

  it('switches back from the detached HEAD menu and disables repeated operations', () => {
    const { newest } = initializeCommitRangeFixture();
    updateHeadRepository(newest);
    fireEvent.contextMenu(screen.getByTitle(newest));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Switch Back' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-commit-range',
      operation: { kind: 'switchPrevious' },
    }));
    fireEvent.contextMenu(screen.getByTitle(newest));
    expect(screen.getByRole('menuitem', { name: 'Switch Back' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Create Branch and Checkout…' })).toBeDisabled();
  });

  it('creates and checks out a named branch from the detached HEAD menu', () => {
    const { newest } = initializeCommitRangeFixture();
    updateHeadRepository(newest);
    fireEvent.contextMenu(screen.getByTitle(newest));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Create Branch and Checkout…' }));
    const dialog = screen.getByRole('dialog', { name: 'Create Branch and Checkout' });
    expect(within(dialog).getByRole('button', { name: 'Create and Checkout' })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Branch name' }), {
      target: { value: 'feature/saved' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create and Checkout' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-commit-range',
      operation: { kind: 'createAndCheckoutBranch', name: 'feature/saved' },
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    { currentBranch: 'main' },
    { isBare: true },
    { operationState: 'rebase' },
  ])('hides detached HEAD exit operations when unavailable: %j', (overrides) => {
    const { newest } = initializeCommitRangeFixture();
    updateHeadRepository(newest, overrides);
    fireEvent.contextMenu(screen.getByTitle(newest));
    expect(screen.queryByRole('menuitem', { name: 'Switch Back' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Create Branch and Checkout…' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Push HEAD…' })).not.toBeInTheDocument();
  });

  it('renders the four-region Git log workspace', () => {
    render(<App />);

    const commitLog = screen.getByRole('grid', { name: 'Commit log' });
    const commitFilters = screen.getByRole('toolbar', { name: 'Git log filters' });
    const globalActions = screen.getByRole('toolbar', { name: 'Global Git actions' });
    const references = screen.getByRole('navigation', { name: 'Git references' });

    expect(commitLog).toContainElement(commitFilters);
    expect(commitLog).not.toContainElement(globalActions);
    for (const name of [
      'Refresh log',
      'Go to HEAD',
      'Fetch remotes',
      'Manage stashes',
      'Collapse references pane',
      'Collapse changed files pane',
      'More actions',
    ]) {
      expect(globalActions).toContainElement(screen.getByRole('button', { name }));
    }
    expect(screen.getByRole('searchbox', { name: 'Text or hash' })).toBeInTheDocument();
    const branchSearch = screen.getByRole('searchbox', { name: 'Filter branches' });
    expect(references).toContainElement(branchSearch);
    expect(branchSearch.closest('.refs-toolbar')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Changed files' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Commit details' })).toBeInTheDocument();
    expect(screen.getByText('HEAD')).toBeInTheDocument();
    expect(screen.getByText('Local')).toBeInTheDocument();
    expect(screen.getByText('Remote')).toBeInTheDocument();
    expect(screen.getByText('Tags')).toBeInTheDocument();
  });

  it('moves commit details below changed files and persists the selected placement', () => {
    render(<App />);

    const changedFiles = screen.getByRole('region', { name: 'Changed files' });
    const commitDetails = screen.getByRole('region', { name: 'Commit details' });
    expect(changedFiles).not.toContainElement(commitDetails);

    postedMessages.length = 0;
    fireEvent.click(
      screen.getByRole('button', { name: 'Move commit details below changed files' }),
    );

    expect(screen.getByRole('region', { name: 'Changed files' })).toContainElement(
      screen.getByRole('region', { name: 'Commit details' }),
    );
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ detailsPlacement: 'changes' }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Move commit details to bottom' }));

    expect(screen.getByRole('region', { name: 'Changed files' })).not.toContainElement(
      screen.getByRole('region', { name: 'Commit details' }),
    );
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ detailsPlacement: 'bottom' }),
    });
  });

  it('keeps commit details in the reserved rows when no changed file is selected', () => {
    render(<App />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Move commit details below changed files' }),
    );

    expect(screen.queryByRole('status', { name: 'Changed file preview' })).not.toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize commit details pane' })).toHaveStyle({
      gridRow: '5',
    });
    expect(screen.getByRole('region', { name: 'Commit details' })).toHaveStyle({
      gridRow: '6',
    });
  });

  it('uses matching arrow-to-bar icons for both commit details placements', () => {
    render(<App />);

    const moveToChanges = screen.getByRole('button', {
      name: 'Move commit details below changed files',
    });
    expect(moveToChanges).toHaveTextContent('⇥');
    expect(moveToChanges.querySelector('.details-placement-icon')).not.toHaveClass('to-bottom');

    fireEvent.click(moveToChanges);

    const moveToBottom = screen.getByRole('button', { name: 'Move commit details to bottom' });
    expect(moveToBottom).toHaveTextContent('⇥');
    expect(moveToBottom.querySelector('.details-placement-icon')).toHaveClass('to-bottom');
  });

  it('restores commit details below changed files from the persisted layout', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-details-placement',
            repositories: [],
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              detailsPlacement: 'changes',
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    expect(screen.getByRole('region', { name: 'Changed files' })).toContainElement(
      screen.getByRole('region', { name: 'Commit details' }),
    );
    expect(
      screen.getByRole('button', { name: 'Move commit details to bottom' }),
    ).toBeInTheDocument();
  });

  it('reveals persisted commit details below changed files at narrow widths', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(max-width: 900px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    render(<App />);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-narrow-details-placement',
            repositories: [],
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              detailsPlacement: 'changes',
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const changedFiles = screen.getByRole('region', { name: 'Changed files' });
    expect(changedFiles).toContainElement(screen.getByRole('region', { name: 'Commit details' }));
    expect(document.querySelector('.workbench-shell')).not.toHaveClass('files-collapsed');
  });

  it('creates and inspects stashes from the global toolbar', () => {
    render(<App />);
    const stashHash = 'a'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-stashes',
            repositories: [
              {
                id: 'repo-stashes',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
              },
            ],
            selectedRepositoryId: 'repo-stashes',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Manage stashes' }));
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'requestStashState', repositoryId: 'repo-stashes' }),
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'stashStateLoaded',
            requestId: 'stash-state-response',
            repositoryId: 'repo-stashes',
            stashes: [
              {
                ref: 'stash@{0}',
                hash: stashHash,
                timestamp: 1700000000,
                subject: 'saved work',
              },
            ],
          },
        }),
      );
    });

    expect(screen.getByText('saved work')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show changes for stash@{0}' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Stash message' }), {
      target: { value: 'work in progress' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include untracked files' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stash' }));

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'openStashComparison', hash: stashHash }),
        expect.objectContaining({
          type: 'runOperation',
          operation: {
            kind: 'createStash',
            message: 'work in progress',
            includeUntracked: true,
          },
        }),
      ]),
    );
    completeLatestOperation();
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'requestStashState', repositoryId: 'repo-stashes' }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close stash manager' }));
    expect(screen.queryByRole('dialog', { name: 'Stash management' })).not.toBeInTheDocument();
  });

  it('offers Amend HEAD only for the current branch tip', () => {
    const { newest, middle } = initializeCommitRangeFixture();
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    fireEvent.click(newestRow);
    fireEvent.contextMenu(newestRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Amend HEAD…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Amend commit message' }), {
      target: { value: 'newest amended' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Amend Commit' }));
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'runOperation',
      operation: { kind: 'amendCommit', message: 'newest amended' },
    });
    completeLatestOperation();

    const middleRow = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;
    fireEvent.click(middleRow);
    fireEvent.contextMenu(middleRow);
    expect(screen.queryByRole('menuitem', { name: 'Amend HEAD…' })).not.toBeInTheDocument();
    expect(newest).not.toBe(middle);
  });

  it('prevents native text selection inside the commit log', () => {
    render(<App />);

    expect(screen.getByRole('grid', { name: 'Commit log' })).toHaveStyle({
      userSelect: 'none',
    });
  });

  it('extends commit selection with Shift and offers a drop action for the range', () => {
    const { newest, middle, oldest } = initializeCommitRangeFixture();
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    const middleRow = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;
    const oldestRow = screen.getByText('oldest commit').closest('[role="row"]') as HTMLElement;

    fireEvent.click(newestRow);
    fireEvent.click(oldestRow, { shiftKey: true });

    for (const row of [newestRow, middleRow, oldestRow]) {
      expect(row).toHaveAttribute('aria-selected', 'true');
    }
    const selectionRequest = postedMessages.at(-1);
    expect(selectionRequest).toMatchObject({
      type: 'selectCommit',
      repositoryId: 'repo-commit-range',
      hash: oldest,
      hashes: [newest, middle, oldest],
    });
    if (!selectionRequest || selectionRequest.type !== 'selectCommit') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: selectionRequest.requestId,
            repositoryId: 'repo-commit-range',
            details: {
              hash: oldest,
              parents: ['d'.repeat(40)],
              subject: 'oldest commit',
              body: 'oldest commit\n',
              authorName: 'Carol',
              authorEmail: 'carol@example.com',
              authorTime: 1,
              commitTime: 1,
              committerName: 'Carol',
              committerEmail: 'carol@example.com',
              refs: [],
              signature: 'none',
            },
            files: [
              {
                status: 'A',
                path: 'newer.txt',
                additions: 1,
                deletions: 0,
                binary: false,
                commitHash: newest,
                parentHash: middle,
              },
            ],
          },
        }),
      );
    });
    fireEvent.doubleClick(screen.getByText('newer.txt'));
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'openDiff',
      hash: newest,
      parent: middle,
      path: 'newer.txt',
    });
    fireEvent.contextMenu(middleRow);
    const menu = screen.getByRole('menu', { name: 'commit actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Checkout Revision' })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Drop commits…' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Squash commits…' })).toBeEnabled();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Drop commits…' }));

    expect(postedMessages.at(-1)).toMatchObject({
      type: 'runOperation',
      repositoryId: 'repo-commit-range',
      operation: { kind: 'dropCommits', hashes: [newest, middle, oldest] },
    });
  });

  it('restores every selected commit supplied by repository data', () => {
    const { newest, oldest, commits } = initializeCommitRangeFixture();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'restore-commit-selection',
            repositoryId: 'repo-commit-range',
            refs: [],
            commits,
            filters: { text: '', branches: [], authors: [], paths: [] },
            selectedHash: newest,
            selectedHashes: [newest, oldest],
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByText('newest commit').closest('[role="row"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByText('middle commit').closest('[role="row"]')).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(screen.getByText('oldest commit').closest('[role="row"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('prefills the squash dialog with complete commit messages from top to bottom', () => {
    const { newest, middle, oldest } = initializeCommitRangeFixture();
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    const oldestRow = screen.getByText('oldest commit').closest('[role="row"]') as HTMLElement;
    fireEvent.click(newestRow);
    fireEvent.click(oldestRow, { shiftKey: true });
    fireEvent.contextMenu(oldestRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Squash commits…' }));

    const messageRequest = postedMessages.at(-1);
    expect(messageRequest).toMatchObject({
      type: 'requestCommitMessages',
      repositoryId: 'repo-commit-range',
      hashes: [newest, middle, oldest],
    });
    if (!messageRequest || messageRequest.type !== 'requestCommitMessages') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'commitMessagesLoaded',
            requestId: messageRequest.requestId,
            repositoryId: 'repo-commit-range',
            messages: [
              { hash: newest, message: 'newest subject\n\nnewest body\n' },
              { hash: middle, message: 'middle subject\n\nmiddle body\n' },
              { hash: oldest, message: 'oldest subject\n\noldest body\n' },
            ],
          },
        }),
      );
    });

    const input = screen.getByRole('textbox', { name: 'Squash commit message' });
    expect(input).toHaveValue(
      'newest subject\n\nnewest body\n\nmiddle subject\n\nmiddle body\n\noldest subject\n\noldest body',
    );
    fireEvent.change(input, { target: { value: 'combined commit message' } });
    fireEvent.click(screen.getByRole('button', { name: 'Squash Commits' }));

    expect(postedMessages.at(-1)).toMatchObject({
      type: 'runOperation',
      repositoryId: 'repo-commit-range',
      operation: {
        kind: 'squashCommits',
        hashes: [newest, middle, oldest],
        message: 'combined commit message',
      },
    });
  });

  it('extends the contiguous commit selection with Shift+Arrow keys', () => {
    initializeCommitRangeFixture();
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    const middleRow = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;
    const oldestRow = screen.getByText('oldest commit').closest('[role="row"]') as HTMLElement;

    fireEvent.click(newestRow);
    fireEvent.keyDown(newestRow, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(middleRow, { key: 'ArrowDown', shiftKey: true });

    for (const row of [newestRow, middleRow, oldestRow]) {
      expect(row).toHaveAttribute('aria-selected', 'true');
    }
  });

  it('toggles non-contiguous commits with Ctrl or Cmd and hides range rewrite actions', () => {
    const { newest, oldest, commits } = initializeCommitRangeFixture();
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    const middleRow = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;
    const oldestRow = screen.getByText('oldest commit').closest('[role="row"]') as HTMLElement;

    fireEvent.click(newestRow);
    fireEvent.click(oldestRow, { ctrlKey: true });

    expect(newestRow).toHaveAttribute('aria-selected', 'true');
    expect(middleRow).toHaveAttribute('aria-selected', 'false');
    expect(oldestRow).toHaveAttribute('aria-selected', 'true');
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'selectCommit',
      hash: oldest,
      hashes: [newest, oldest],
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'refresh-non-contiguous-selection',
            repositoryId: 'repo-commit-range',
            refs: [],
            commits,
            filters: { text: '', branches: [], authors: [], paths: [] },
            selectedHash: oldest,
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    expect(newestRow).toHaveAttribute('aria-selected', 'true');
    expect(middleRow).toHaveAttribute('aria-selected', 'false');
    expect(oldestRow).toHaveAttribute('aria-selected', 'true');

    fireEvent.contextMenu(newestRow);
    const menu = screen.getByRole('menu', { name: 'commit actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Drop commits…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Squash commits…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Checkout Revision' })).not.toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('grid', { name: 'Commit log' }));
    fireEvent.click(oldestRow, { metaKey: true });
    expect(newestRow).toHaveAttribute('aria-selected', 'true');
    expect(oldestRow).toHaveAttribute('aria-selected', 'false');
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'selectCommit',
      hash: newest,
      hashes: [newest],
    });
  });

  it('preserves a valid commit range selection across repository refreshes', () => {
    const { newest, middle, oldest } = initializeCommitRangeFixture();
    fireEvent.click(screen.getByText('newest commit').closest('[role="row"]') as HTMLElement);
    fireEvent.click(screen.getByText('oldest commit').closest('[role="row"]') as HTMLElement, {
      shiftKey: true,
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'refresh-commit-range',
            repositoryId: 'repo-commit-range',
            refs: [],
            commits: [
              {
                hash: newest,
                parents: [middle],
                subject: 'newest commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 3,
                commitTime: 3,
                refs: [],
              },
              {
                hash: middle,
                parents: [oldest],
                subject: 'middle commit',
                authorName: 'Bob',
                authorEmail: 'bob@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [],
              },
              {
                hash: oldest,
                parents: ['d'.repeat(40)],
                subject: 'oldest commit',
                authorName: 'Carol',
                authorEmail: 'carol@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            selectedHash: newest,
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    for (const subject of ['newest commit', 'middle commit', 'oldest commit']) {
      expect(screen.getByText(subject).closest('[role="row"]')).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
  });

  it('shows the repository selector only when multiple repositories are available', () => {
    render(<App />);
    const firstRepository = {
      id: 'repo-one',
      rootUri: 'file:///workspace/one',
      gitDirUri: 'file:///workspace/one/.git',
      displayName: 'one',
      isBare: false,
    };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-repository-selector',
            repositories: [firstRepository],
            selectedRepositoryId: firstRepository.id,
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    expect(screen.queryByRole('combobox', { name: 'Repository' })).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoriesUpdated',
            requestId: 'repositories-expanded',
            repositories: [
              firstRepository,
              {
                id: 'repo-two',
                rootUri: 'file:///workspace/two',
                gitDirUri: 'file:///workspace/two/.git',
                displayName: 'two',
                isBare: false,
              },
            ],
            selectedRepositoryId: firstRepository.id,
          },
        }),
      );
    });

    expect(screen.getByRole('combobox', { name: 'Repository' })).toBeInTheDocument();
  });

  it('renders file history mode with statistics and opens or closes history actions', () => {
    render(<App />);
    const hash = 'a'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'file-history-opened',
            repositoryId: 'repo-history',
            kind: 'file',
            path: 'src/app.ts',
            entries: [
              {
                hash,
                parents: ['b'.repeat(40)],
                subject: 'update app',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
                path: 'src/app.ts',
                oldPath: 'src/old.ts',
                additions: 4,
                deletions: 2,
                binary: false,
              },
            ],
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByText('File History · src/app.ts')).toBeInTheDocument();
    expect(screen.getByText('+4')).toBeInTheDocument();
    expect(screen.getByText('−2')).toBeInTheDocument();
    expect(screen.getByText('src/old.ts → src/app.ts')).toBeInTheDocument();
    expect(
      screen.getByTestId(`commit-graph-${hash}`).querySelectorAll('path'),
    ).toHaveLength(0);
    fireEvent.click(screen.getByText('update app'));
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'openHistoryDiff', repositoryId: 'repo-history', hash }),
    );
    const backButton = screen.getByRole('button', { name: 'Back to log' });
    expect(backButton).toHaveAttribute('title', 'Return to the Git log');
    fireEvent.click(backButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'closeHistory', repositoryId: 'repo-history' }),
    );
    const closeButton = screen.getByRole('button', { name: 'Close history' });
    expect(closeButton).toHaveAttribute('title', 'Close history and return to the Git log');
    fireEvent.click(closeButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'closeHistory', repositoryId: 'repo-history' }),
    );
  });

  it('renders folder history as a normal log path filter and can return to prior state', () => {
    render(<App />);
    const repository = {
      id: 'repo-folder-history',
      rootUri: 'file:///workspace/project',
      gitDirUri: 'file:///workspace/project/.git',
      displayName: 'project',
      isBare: false,
      currentBranch: 'main',
    };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'folderHistoryOpened',
            requestId: 'folder-history-opened',
            repository,
            repositoryId: repository.id,
            path: 'src/components',
          },
        }),
      );
    });

    expect(screen.getByText('Folder History · src/components')).toBeInTheDocument();
    const closeButton = screen.getByRole('button', { name: 'Close folder history' });
    expect(closeButton).toHaveTextContent('×');
    fireEvent.click(closeButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'closeFolderHistory',
        repositoryId: repository.id,
      }),
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'folderHistoryClosed',
            requestId: 'folder-history-closed',
            repositoryId: repository.id,
          },
        }),
      );
    });
    expect(screen.queryByText('Folder History · src/components')).not.toBeInTheDocument();
  });

  it('clears a transient folder-history selection when the prior log had no selection', () => {
    const { newest, commits } = initializeCommitRangeFixture();
    const repository = {
      id: 'repo-commit-range',
      rootUri: 'file:///workspace/commit-range',
      gitDirUri: 'file:///workspace/commit-range/.git',
      displayName: 'commit-range',
      isBare: false,
      currentBranch: 'main',
      head: newest,
    };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'folderHistoryOpened',
            requestId: 'folder-history-selection-opened',
            repository,
            repositoryId: repository.id,
            path: 'src',
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'folder-history-selection-opened',
            repositoryId: repository.id,
            refs: [],
            commits,
            filters: { text: '', branches: [], authors: [], paths: ['src'] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    const newestRow = screen.getByText('newest commit').closest('[role="row"]') as HTMLElement;
    fireEvent.click(newestRow);
    expect(newestRow).toHaveAttribute('aria-selected', 'true');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'folderHistoryClosed',
            requestId: 'folder-history-selection-closed',
            repositoryId: repository.id,
            selectedRepositoryId: repository.id,
          },
        }),
      );
    });

    expect(newestRow).toHaveAttribute('aria-selected', 'false');
  });

  it('renders an empty line-history notice for a purely uncommitted line', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'line-history-uncommitted',
            repositoryId: 'repo-history',
            kind: 'line',
            path: 'src/app.ts',
            startLine: 12,
            endLine: 12,
            entries: [],
            notice: 'This line has no committed history yet.',
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByText('Line History · src/app.ts : 12–12')).toBeInTheDocument();
    expect(screen.getByText('This line has no committed history yet.')).toBeInTheDocument();
    expect(screen.queryByText('No commits found')).not.toBeInTheDocument();
    const fileHistoryButton = screen.getByRole('button', { name: 'Show file history' });
    expect(fileHistoryButton).toHaveAttribute('title', 'Show complete file history');
    fireEvent.click(fileHistoryButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'switchHistoryToFile',
        repositoryId: 'repo-history',
      }),
    );
  });

  it('closes history with a visible reason when its repository disappears', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'history-before-removal',
            repositoryId: 'repo-removed',
            kind: 'file',
            path: 'src/app.ts',
            entries: [],
            replace: true,
            hasMore: false,
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyClosed',
            requestId: 'history-repository-removed',
            repositoryId: 'repo-removed',
            reason: 'The repository for this editor history is no longer available.',
          },
        }),
      );
    });

    expect(screen.queryByText('File History · src/app.ts')).not.toBeInTheDocument();
    expect(
      screen.getByText('The repository for this editor history is no longer available.'),
    ).toBeInTheDocument();
  });

  it('shows errors for an active history repository that is not the normal-log repository', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-cross-repository-history',
            repositories: [
              {
                id: 'repo-log',
                rootUri: 'file:///workspace/log',
                gitDirUri: 'file:///workspace/log/.git',
                displayName: 'log',
                isBare: false,
              },
              {
                id: 'repo-history',
                rootUri: 'file:///workspace/history',
                gitDirUri: 'file:///workspace/history/.git',
                displayName: 'history',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-log',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'cross-repository-history-opened',
            repositoryId: 'repo-history',
            kind: 'line',
            path: 'src/app.ts',
            startLine: 5,
            endLine: 5,
            entries: [],
            replace: true,
            hasMore: false,
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: 'cross-repository-history-error',
            repositoryId: 'repo-history',
            message: 'Line history could not be loaded.',
          },
        }),
      );
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Line history could not be loaded.');
  });

  it('asks which parent to use before opening a merge history diff', () => {
    render(<App />);
    const hash = 'a'.repeat(40);
    const firstParent = 'b'.repeat(40);
    const secondParent = 'c'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'merge-history-opened',
            repositoryId: 'repo-history',
            kind: 'file',
            path: 'src/app.ts',
            entries: [
              {
                hash,
                parents: [firstParent, secondParent],
                subject: 'merge change',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
                path: 'src/app.ts',
                additions: 1,
                deletions: 0,
                binary: false,
              },
            ],
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    fireEvent.click(screen.getByText('merge change'));

    expect(screen.getByRole('dialog', { name: 'Select history parent' })).toBeInTheDocument();
    expect(postedMessages).not.toContainEqual(expect.objectContaining({ type: 'openHistoryDiff' }));
    fireEvent.click(
      screen.getByRole('button', { name: `Compare with parent ${secondParent.slice(0, 8)}` }),
    );
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'openHistoryDiff',
        repositoryId: 'repo-history',
        hash,
        parent: secondParent,
      }),
    );
  });

  it('shows rebase controls in a dedicated row only while rebasing', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-operation-badge',
            repositories: [
              {
                id: 'repo-operation-badge',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                operationState: 'rebase',
                hasUnresolvedConflicts: false,
              },
            ],
            selectedRepositoryId: 'repo-operation-badge',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const rebaseRow = screen.getByRole('toolbar', { name: 'Rebase in progress' });
    const badge = within(rebaseRow).getByRole('button', { name: 'Open Source Control' });
    const actions = within(rebaseRow).getByRole('group', { name: 'Rebase actions' });
    const continueButton = within(actions).getByRole('button', { name: 'Continue' });
    const skipButton = within(actions).getByRole('button', { name: 'Skip' });
    const abortButton = within(actions).getByRole('button', { name: 'Abort' });
    expect(badge).toHaveTextContent('Rebasing');
    expect(continueButton).toHaveClass('rebase-continue-button');
    expect(skipButton).toHaveClass('rebase-action-button');
    expect(abortButton).toHaveClass('rebase-action-button');
    expect(abortButton).not.toHaveClass('rebase-abort-button');
    expect(continueButton).toBeEnabled();
    expect(skipButton).toBeEnabled();
    expect(abortButton).toBeEnabled();

    fireEvent.click(badge);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'openSourceControl' }),
    );

    fireEvent.click(continueButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'runOperation',
        operation: { kind: 'rebaseContinue' },
      }),
    );
    completeLatestOperation();

    fireEvent.click(skipButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'runOperation', operation: { kind: 'rebaseSkip' } }),
    );
    completeLatestOperation();

    fireEvent.click(abortButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'runOperation', operation: { kind: 'rebaseAbort' } }),
    );
  });

  it('enables rebase continue only after all conflicts are resolved', () => {
    const repository = {
      id: 'repo-rebase-conflicts',
      rootUri: 'file:///workspace/project',
      gitDirUri: 'file:///workspace/project/.git',
      displayName: 'project',
      isBare: false,
      operationState: 'rebase' as const,
      hasUnresolvedConflicts: true,
    };
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-rebase-conflicts',
            repositories: [repository],
            selectedRepositoryId: repository.id,
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Abort' })).toBeEnabled();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoriesUpdated',
            requestId: 'rebase-conflicts-resolved',
            repositories: [{ ...repository, hasUnresolvedConflicts: false }],
            selectedRepositoryId: repository.id,
          },
        }),
      );
    });

    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('shows merge controls and disables continue while conflicts remain', () => {
    const repository = {
      id: 'repo-merge-conflicts',
      rootUri: 'file:///workspace/project',
      gitDirUri: 'file:///workspace/project/.git',
      displayName: 'project',
      isBare: false,
      operationState: 'merge' as const,
      hasUnresolvedConflicts: true,
    };
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-merge-conflicts',
            repositories: [repository],
            selectedRepositoryId: repository.id,
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const mergeRow = screen.getByRole('toolbar', { name: 'Merge in progress' });
    expect(within(mergeRow).getByRole('button', { name: 'Open Source Control' })).toHaveTextContent(
      'Merging',
    );
    const actions = within(mergeRow).getByRole('group', { name: 'Merge actions' });
    const continueButton = within(actions).getByRole('button', { name: 'Continue' });
    const abortButton = within(actions).getByRole('button', { name: 'Abort' });
    expect(continueButton).toBeDisabled();
    expect(abortButton).toBeEnabled();

    fireEvent.click(abortButton);
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'runOperation',
        operation: { kind: 'mergeAbort' },
      }),
    );
  });

  it('dispatches merge continue after conflicts are resolved', () => {
    const repository = {
      id: 'repo-merge-continue',
      rootUri: 'file:///workspace/project',
      gitDirUri: 'file:///workspace/project/.git',
      displayName: 'project',
      isBare: false,
      operationState: 'merge' as const,
      hasUnresolvedConflicts: false,
    };
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-merge-continue',
            repositories: [repository],
            selectedRepositoryId: repository.id,
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'runOperation',
        operation: { kind: 'mergeContinue' },
      }),
    );
  });

  it('keeps write actions blocked throughout an operation refresh and rejects rapid duplicates', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-operation-order',
            repositories: [
              {
                id: 'repo-operation-order',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-operation-order',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    postedMessages.length = 0;

    const fetchButton = screen.getByRole('button', { name: 'Fetch remotes' });
    fireEvent.click(fetchButton);
    const first = postedMessages.find((message) => message.type === 'runOperation');
    expect(first?.type).toBe('runOperation');
    fireEvent.click(fetchButton);
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(1);
    if (!first || first.type !== 'runOperation') return;

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'loading',
            requestId: first.requestId,
            repositoryId: first.repositoryId,
            scope: 'operation',
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'loading',
            requestId: `${first.requestId}-refresh`,
            repositoryId: first.repositoryId,
            scope: 'log',
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: `${first.requestId}-refresh`,
            repositoryId: first.repositoryId,
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByRole('region', { name: 'Git command log' })).toHaveTextContent('Running');
    expect(fetchButton).toBeDisabled();
    fireEvent.click(fetchButton);
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(1);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'operationCompleted',
            requestId: first.requestId,
            repositoryId: first.repositoryId,
            message: 'first completed',
          },
        }),
      );
    });
    expect(fetchButton).toBeEnabled();
  });

  it.each(['operationCompleted', 'operationCancelled', 'error'] as const)(
    'allows branch deletion from an open menu after %s',
    (terminalType) => {
      const { commits, middle } = initializeCommitRangeFixture();
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: 'repositoryData',
              requestId: 'ready-commit-range',
              repositoryId: 'repo-commit-range',
              refs: [
                {
                  fullName: 'refs/heads/feature',
                  shortName: 'feature',
                  kind: 'local',
                  target: middle,
                  ahead: 0,
                  behind: 0,
                  isCurrent: false,
                },
              ],
              commits,
              filters: { text: '', branches: [], authors: [], paths: [] },
              replace: true,
              hasMore: false,
            },
          }),
        );
      });
      fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
      const operation = postedMessages.find((message) => message.type === 'runOperation');
      expect(operation?.type).toBe('runOperation');
      if (!operation || operation.type !== 'runOperation') return;

      fireEvent.contextMenu(screen.getByTitle('refs/heads/feature'));
      const menu = screen.getByRole('menu', { name: 'ref actions' });
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: terminalType,
              requestId: operation.requestId,
              repositoryId: operation.repositoryId,
              message: terminalType === 'error' ? 'Fetch failed.' : 'Fetch completed.',
            },
          }),
        );
      });
      expect(screen.queryByText('Running Git operation…')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeEnabled();
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));
      expect(postedMessages.at(-1)).toMatchObject({
        type: 'runOperation',
        repositoryId: operation.repositoryId,
        operation: { kind: 'deleteBranch', name: 'feature', force: false },
      });
    },
  );

  it.each(['operationCompleted', 'operationCancelled', 'error'] as const)(
    'preserves an operation across workspace reinitialization until %s',
    (terminalType) => {
      const { newest } = initializeCommitRangeFixture();
      const fetchButton = screen.getByRole('button', { name: 'Fetch remotes' });
      fireEvent.click(fetchButton);
      const operation = postedMessages.find((message) => message.type === 'runOperation');
      expect(operation?.type).toBe('runOperation');
      if (!operation || operation.type !== 'runOperation') return;

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: 'initialize',
              requestId: 'workspace-refresh',
              repositories: [
                {
                  id: operation.repositoryId,
                  rootUri: 'file:///workspace/commit-range',
                  gitDirUri: 'file:///workspace/commit-range/.git',
                  displayName: 'commit-range',
                  isBare: false,
                  currentBranch: 'main',
                  head: newest,
                },
              ],
              selectedRepositoryId: operation.repositoryId,
              pageSize: 500,
              layout: { refsWidth: 220, filesWidth: 320, detailsHeight: 156, filesViewMode: 'tree' },
            },
          }),
        );
      });
      expect(fetchButton).toBeDisabled();
      fireEvent.click(fetchButton);
      expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(1);

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: terminalType,
              requestId: operation.requestId,
              repositoryId: operation.repositoryId,
              message: 'Operation ended.',
            },
          }),
        );
      });
      expect(fetchButton).toBeEnabled();
      fireEvent.click(fetchButton);
      expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(2);
    },
  );

  it('rejects an invalid named operation before acquiring the repository operation lock', () => {
    render(<App />);
    const hash = 'a'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-invalid-operation',
            repositories: [
              {
                id: 'repo-invalid-operation',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-invalid-operation',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-invalid-operation',
            repositoryId: 'repo-invalid-operation',
            refs: [],
            commits: [
              {
                hash,
                parents: [],
                subject: 'operation target',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    const row = screen.getByText('operation target').closest('[role="row"]');
    expect(row).not.toBeNull();
    if (!row) return;
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'New Branch…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), {
      target: { value: 'feature..bad' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Branch' }));

    expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(0);
    expect(screen.getByText('Invalid Git operation parameters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    expect(postedMessages.filter((message) => message.type === 'runOperation')).toHaveLength(1);
  });

  it('cancels stale deep-window anchors when a filter resets the log window', async () => {
    vi.useFakeTimers();
    render(<App />);
    const commit = {
      hash: 'a'.repeat(40),
      parents: [],
      subject: 'deep commit',
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      authorTime: 1,
      commitTime: 1,
      refs: [],
    };
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-filter-anchor',
            repositories: [
              {
                id: 'repo-filter-anchor',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-filter-anchor',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-filter-anchor',
            repositoryId: 'repo-filter-anchor',
            refs: [],
            commits: [commit],
            filters: { text: '', branches: [], authors: [], paths: [] },
            startLogOffset: 5000,
            graphContinuation: { lanes: [], nextLaneId: 1, nextColorIndex: 1 },
            replace: true,
            hasMore: true,
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.change(screen.getByRole('searchbox', { name: 'Text or hash' }), {
      target: { value: 'new filter' },
    });
    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    viewport.scrollTop = 28;
    fireEvent.scroll(viewport);
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(postedMessages).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'updateFilters' })]));
    expect(postedMessages.filter((message) => message.type === 'updateScrollAnchor')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ logOffset: 5000 })]),
    );
  });

  it('does not overwrite a persisted deep anchor between initialize and repository data', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-delayed-deep-window',
            repositories: [
              {
                id: 'repo-delayed-deep-window',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-delayed-deep-window',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    expect(postedMessages.filter((message) => message.type === 'updateScrollAnchor')).toHaveLength(0);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-delayed-deep-window',
            repositoryId: 'repo-delayed-deep-window',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            startLogOffset: 5000,
            graphContinuation: { lanes: [], nextLaneId: 2, nextColorIndex: 2 },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'updateScrollAnchor',
          repositoryId: 'repo-delayed-deep-window',
          logOffset: 5000,
        }),
      ]),
    );
  });

  it('caps appended commit pages while preserving the global next-page offset', () => {
    render(<App />);
    const commit = (index: number) => ({
      hash: index.toString(16).padStart(40, '0'),
      parents: [],
      subject: `commit ${String(index)}`,
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      authorTime: 10 - index,
      commitTime: 10 - index,
      refs: [],
    });
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-bounded-pages',
            repositories: [
              {
                id: 'repo-bounded-pages',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-bounded-pages',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-bounded-pages',
            repositoryId: 'repo-bounded-pages',
            refs: [],
            commits: [commit(1), commit(2)],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: true,
          },
        }),
      );
    });

    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    viewport.scrollTop = 28;
    fireEvent.scroll(viewport);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'page-bounded-pages',
            repositoryId: 'repo-bounded-pages',
            refs: [],
            commits: [commit(3), commit(4), commit(5), commit(6)],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: false,
            hasMore: true,
          },
        }),
      );
    });

    expect(screen.queryByText('commit 1')).not.toBeInTheDocument();
    expect(screen.getByText('commit 3')).toBeInTheDocument();
    expect(screen.getByText('commit 4')).toBeInTheDocument();
    expect(screen.getByText('commit 5')).toBeInTheDocument();
    expect(screen.queryByText('commit 6')).not.toBeInTheDocument();
    expect(viewport.scrollTop).toBe(0);
    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'updateScrollAnchor',
          repositoryId: 'repo-bounded-pages',
          logOffset: 2,
        }),
      ]),
    );
    postedMessages.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Load more commits' }));
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'requestLogPage',
      repositoryId: 'repo-bounded-pages',
      skip: 5,
    });
  });

  it('compensates scrolling when an evicted graph context row does not advance the Git offset', () => {
    render(<App />);
    const commit = (index: number, filterMatch?: false) => ({
      hash: index.toString(16).padStart(40, '0'),
      parents: [],
      subject: filterMatch === false ? 'graph context' : `match ${String(index)}`,
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      authorTime: 10 - index,
      commitTime: 10 - index,
      refs: [],
      ...(filterMatch === false ? { filterMatch } : {}),
    });
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-context-scroll',
            repositories: [
              {
                id: 'repo-context-scroll',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-context-scroll',
            pageSize: 1,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-context-scroll',
            repositoryId: 'repo-context-scroll',
            refs: [],
            commits: [commit(1), commit(99, false), commit(2)],
            filters: { text: 'match', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: true,
          },
        }),
      );
    });

    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    viewport.scrollTop = 56;
    fireEvent.scroll(viewport);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'page-context-scroll-1',
            repositoryId: 'repo-context-scroll',
            refs: [],
            commits: [commit(3)],
            filters: { text: 'match', branches: [], authors: [], paths: [] },
            replace: false,
            hasMore: true,
          },
        }),
      );
    });
    expect(viewport.scrollTop).toBe(28);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'page-context-scroll-2',
            repositoryId: 'repo-context-scroll',
            refs: [],
            commits: [commit(4)],
            filters: { text: 'match', branches: [], authors: [], paths: [] },
            replace: false,
            hasMore: false,
          },
        }),
      );
    });
    expect(viewport.scrollTop).toBe(0);
  });

  it('loads the next page when the final commits enter view above the reveal spacer', () => {
    render(<App />);
    const commits = Array.from({ length: 30 }, (_, index) => ({
      hash: index.toString(16).padStart(40, '0'),
      parents: [],
      subject: `commit ${String(index)}`,
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      authorTime: 30 - index,
      commitTime: 30 - index,
      refs: [],
    }));
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-reveal-spacer-pagination',
            repositories: [
              {
                id: 'repo-reveal-spacer-pagination',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-reveal-spacer-pagination',
            pageSize: 30,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-reveal-spacer-pagination',
            repositoryId: 'repo-reveal-spacer-pagination',
            refs: [],
            commits,
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: true,
          },
        }),
      );
    });
    postedMessages.length = 0;
    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 560 });
    Object.defineProperty(viewport, 'scrollHeight', {
      configurable: true,
      value: commits.length * 28 + (560 - 28) + 32,
    });

    viewport.scrollTop = commits.length * 28 - 560;
    fireEvent.scroll(viewport);

    expect(postedMessages.at(-1)).toMatchObject({
      type: 'requestLogPage',
      repositoryId: 'repo-reveal-spacer-pagination',
      skip: commits.length,
    });
  });

  it('hides destructive remote actions when tracking-ref ownership is ambiguous', () => {
    render(<App />);
    const hash = 'a'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-ambiguous-remote',
            repositories: [
              {
                id: 'repo-ambiguous-remote',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-ambiguous-remote',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-ambiguous-remote',
            repositoryId: 'repo-ambiguous-remote',
            refs: [
              {
                fullName: 'refs/remotes/team/origin/feature',
                shortName: 'team/origin/feature',
                kind: 'remote',
                target: hash,
                ahead: 0,
                behind: 0,
                isCurrent: false,
              },
            ],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    fireEvent.contextMenu(screen.getByTitle('refs/remotes/team/origin/feature'));
    const menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Delete Remote Branch…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Fetch' })).not.toBeInTheDocument();
  });

  it('locates the checked-out HEAD inside the currently filtered branch list', () => {
    render(<App />);
    const checkedOutHead = 'a'.repeat(40);
    const sharedAncestor = '9'.repeat(40);
    const commitRows = [
      { hash: 'd'.repeat(40), subject: 'new branch tip' },
      { hash: 'c'.repeat(40), subject: 'new branch middle' },
      { hash: checkedOutHead, subject: 'old branch HEAD' },
      { hash: sharedAncestor, subject: 'shared ancestor' },
    ];
    const commits = commitRows.map((commit, index) => {
      const parent = commitRows[index + 1];
      return {
        ...commit,
        parents: parent ? [parent.hash] : [],
        authorName: 'Alice',
        authorEmail: 'alice@example.com',
        authorTime: 4 - index,
        commitTime: 4 - index,
        refs: [],
      };
    });
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-locate-filtered-head',
            repositories: [
              {
                id: 'repo-locate-filtered-head',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'old',
                head: checkedOutHead,
              },
            ],
            selectedRepositoryId: 'repo-locate-filtered-head',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-locate-filtered-head',
            repositoryId: 'repo-locate-filtered-head',
            refs: [
              {
                fullName: 'refs/heads/old',
                shortName: 'old',
                kind: 'local',
                target: checkedOutHead,
                ahead: 0,
                behind: 0,
                isCurrent: true,
              },
              {
                fullName: 'refs/heads/new',
                shortName: 'new',
                kind: 'local',
                target: commitRows[0]?.hash,
                ahead: 2,
                behind: 0,
                isCurrent: false,
              },
            ],
            commits: [commits[2], commits[3]],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;
    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    const goToHead = screen.getByRole('button', { name: 'Go to HEAD' });

    fireEvent.click(screen.getByTitle('refs/heads/new'));
    fireEvent.click(goToHead);
    const filterRequest = postedMessages.find((message) => message.type === 'updateFilters');
    expect(filterRequest?.type).toBe('updateFilters');
    if (!filterRequest || filterRequest.type !== 'updateFilters') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: filterRequest.requestId,
            repositoryId: 'repo-locate-filtered-head',
            refs: [],
            commits,
            filters: {
              text: '',
              branches: ['refs/heads/new'],
              authors: [],
              paths: [],
            },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(viewport.scrollTop).toBe(56);
    expect(Number.parseFloat(screen.getByRole('rowgroup').style.height)).toBeGreaterThanOrEqual(
      commits.length * 28 + 560 - 28,
    );
    expect(document.querySelector(`[data-commit-hash="${checkedOutHead}"]`)).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'selectCommit',
      repositoryId: 'repo-locate-filtered-head',
      hash: checkedOutHead,
    });
    expect(postedMessages.filter((message) => message.type === 'updateFilters')).toHaveLength(1);

    viewport.scrollTop = 0;
    fireEvent.scroll(viewport);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'page-after-head-location',
            repositoryId: 'repo-locate-filtered-head',
            refs: [],
            commits: [
              {
                hash: '8'.repeat(40),
                parents: [],
                subject: 'older new branch commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 0,
                commitTime: 0,
                refs: [],
              },
            ],
            filters: {
              text: '',
              branches: ['refs/heads/new'],
              authors: [],
              paths: [],
            },
            replace: false,
            hasMore: false,
          },
        }),
      );
    });

    expect(viewport.scrollTop).toBe(0);
    fireEvent.click(goToHead);

    expect(viewport.scrollTop).toBe(56);
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'selectCommit',
      repositoryId: 'repo-locate-filtered-head',
      hash: checkedOutHead,
    });
  });

  it('loads details when Go to HEAD targets a commit outside the retained page', () => {
    render(<App />);
    const head = 'f'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-unloaded-head',
            repositories: [
              {
                id: 'repo-unloaded-head',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                head,
              },
            ],
            selectedRepositoryId: 'repo-unloaded-head',
            pageSize: 2,
            maxCachedCommits: 3,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-unloaded-head',
            repositoryId: 'repo-unloaded-head',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Go to HEAD' }));
    const selection = postedMessages.at(-1);
    expect(selection).toMatchObject({
      type: 'selectCommit',
      repositoryId: 'repo-unloaded-head',
      hash: head,
    });
    if (!selection || selection.type !== 'selectCommit') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: selection.requestId,
            repositoryId: selection.repositoryId,
            details: {
              hash: head,
              parents: [],
              subject: 'unloaded HEAD',
              body: 'unloaded HEAD\n\nHEAD details loaded\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1,
              commitTime: 1,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [],
          },
        }),
      );
    });

    expect(screen.getByText('HEAD details loaded')).toBeInTheDocument();
  });

  it('uses branch clicks to filter the commit log instead of checking out', () => {
    render(<App />);
    const mainHash = 'a'.repeat(40);
    const featureHash = 'b'.repeat(40);
    const refs = [
      {
        fullName: 'refs/heads/main',
        shortName: 'main',
        kind: 'local' as const,
        target: mainHash,
        ahead: 0,
        behind: 0,
        isCurrent: true,
      },
      {
        fullName: 'refs/heads/feature/assets-fix',
        shortName: 'feature/assets-fix',
        kind: 'local' as const,
        target: featureHash,
        ahead: 1,
        behind: 0,
        isCurrent: false,
        upstream: 'origin/feature/assets-fix',
      },
    ];
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-branch-view',
            repositories: [
              {
                id: 'repo-branch-view',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: mainHash,
              },
            ],
            selectedRepositoryId: 'repo-branch-view',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-branch-view',
            repositoryId: 'repo-branch-view',
            refs,
            commits: [
              {
                hash: mainHash,
                parents: [],
                subject: 'main commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [refs[0]],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    const featureBranch = screen.getByTitle('refs/heads/feature/assets-fix');
    expect(screen.queryByText('origin/feature/assets-fix')).not.toBeInTheDocument();
    expect(featureBranch).toHaveTextContent('↑1');
    fireEvent.click(featureBranch);
    const filterRequest = postedMessages.find((message) => message.type === 'updateFilters');
    expect(filterRequest).toMatchObject({
      type: 'updateFilters',
      repositoryId: 'repo-branch-view',
      filters: expect.objectContaining({ branches: ['refs/heads/feature/assets-fix'] }),
    });
    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'selectCommit',
          repositoryId: 'repo-branch-view',
          hash: featureHash,
        }),
      ]),
    );
    expect(
      postedMessages.some(
        (message) => message.type === 'runOperation' && message.operation.kind === 'checkout',
      ),
    ).toBe(false);
    if (!filterRequest || filterRequest.type !== 'updateFilters') return;

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: filterRequest.requestId,
            repositoryId: 'repo-branch-view',
            refs,
            commits: [
              {
                hash: featureHash,
                parents: [mainHash],
                subject: 'feature branch commit',
                authorName: 'Bob',
                authorEmail: 'bob@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [refs[1]],
              },
              {
                hash: mainHash,
                parents: [],
                subject: 'main commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [refs[0]],
              },
            ],
            filters: {
              text: '',
              branches: ['refs/heads/feature/assets-fix'],
              authors: [],
              paths: [],
            },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    expect(screen.getByText('feature branch commit').closest('[role="row"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );

    postedMessages.length = 0;
    fireEvent.click(featureBranch);
    fireEvent.doubleClick(featureBranch);
    expect(
      postedMessages.some(
        (message) => message.type === 'runOperation' && message.operation.kind === 'checkout',
      ),
    ).toBe(false);
  });

  it('filters the references pane locally without querying the commit log', () => {
    render(<App />);
    const mainHash = 'a'.repeat(40);
    const featureHash = 'b'.repeat(40);
    const refs = [
      {
        fullName: 'refs/heads/main',
        shortName: 'main',
        kind: 'local' as const,
        target: mainHash,
        ahead: 0,
        behind: 0,
        isCurrent: true,
      },
      {
        fullName: 'refs/heads/feature/network-switch',
        shortName: 'feature/network-switch',
        kind: 'local' as const,
        target: featureHash,
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
    ];
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-reference-search',
            repositories: [
              {
                id: 'repo-reference-search',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: mainHash,
              },
            ],
            selectedRepositoryId: 'repo-reference-search',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-reference-search',
            repositoryId: 'repo-reference-search',
            refs,
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    const search = screen.getByRole('searchbox', { name: 'Filter branches' });
    const localHeading = screen.getByText('Local').closest('button');
    expect(localHeading).not.toBeNull();
    fireEvent.click(localHeading as HTMLButtonElement);
    expect(screen.queryByTitle('refs/heads/feature/network-switch')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'network' } });

    expect(screen.queryByTitle('refs/heads/main')).not.toBeInTheDocument();
    expect(screen.getByTitle('refs/heads/feature/network-switch')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Local folder feature (expanded while filtering)' }),
    ).toBeDisabled();
    expect(postedMessages).toEqual([]);

    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(screen.queryByTitle('refs/heads/main')).not.toBeInTheDocument();
    fireEvent.click(localHeading as HTMLButtonElement);
    expect(screen.getByTitle('refs/heads/main')).toBeInTheDocument();
  });

  it('groups slash-delimited references into collapsible folder nodes', () => {
    render(<App />);
    const head = 'a'.repeat(40);
    const refs = [
      {
        fullName: 'refs/heads/feature/network-switch',
        shortName: 'feature/network-switch',
        kind: 'local' as const,
        target: 'b'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
      {
        fullName: 'refs/heads/feature/third-login',
        shortName: 'feature/third-login',
        kind: 'local' as const,
        target: 'c'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
      {
        fullName: 'refs/remotes/origin/feature/perp/kline',
        shortName: 'origin/feature/perp/kline',
        kind: 'remote' as const,
        remote: 'origin',
        target: 'd'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
      {
        fullName: 'refs/remotes/origin/feature/v3.4.5/jony',
        shortName: 'origin/feature/v3.4.5/jony',
        kind: 'remote' as const,
        remote: 'origin',
        target: 'e'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
      {
        fullName: 'refs/remotes/team/origin/feature',
        shortName: 'team/origin/feature',
        kind: 'remote' as const,
        remote: 'team/origin',
        target: 'f'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
      {
        fullName: 'refs/remotes/team/origin/other',
        shortName: 'team/origin/other',
        kind: 'remote' as const,
        remote: 'team',
        target: '1'.repeat(40),
        ahead: 0,
        behind: 0,
        isCurrent: false,
      },
    ];
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-ref-folders',
            repositories: [
              {
                id: 'repo-ref-folders',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head,
              },
            ],
            selectedRepositoryId: 'repo-ref-folders',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-ref-folders',
            repositoryId: 'repo-ref-folders',
            refs,
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    const localFeature = screen.getByRole('button', {
      name: 'Collapse Local folder feature',
    });
    expect(localFeature).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTitle('refs/heads/feature/network-switch')).toHaveTextContent(
      'network-switch',
    );
    expect(screen.getByRole('button', { name: 'Collapse Remote folder origin' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Collapse Remote folder origin/feature/perp' }),
    ).toBeInTheDocument();
    expect(screen.getByTitle('refs/remotes/origin/feature/perp/kline')).toHaveTextContent('kline');
    const slashRemote = screen.getByRole('group', { name: 'Remote team/origin' });
    expect(within(slashRemote).getByTitle('refs/remotes/team/origin/feature')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Collapse Remote folder team/origin/team' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Collapse Remote folder team/origin' }),
    ).toHaveLength(2);

    fireEvent.click(localFeature);
    expect(screen.queryByTitle('refs/heads/feature/network-switch')).not.toBeInTheDocument();
    expect(screen.queryByTitle('refs/heads/feature/third-login')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Local folder feature' }));
    expect(screen.getByTitle('refs/heads/feature/network-switch')).toBeInTheDocument();
  });

  it('does not offer current-branch reset actions while HEAD is detached', () => {
    render(<App />);
    const head = 'f'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-detached-head-menu',
            repositories: [
              {
                id: 'repo-detached-head-menu',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                head,
              },
            ],
            selectedRepositoryId: 'repo-detached-head-menu',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-detached-head-menu',
            repositoryId: 'repo-detached-head-menu',
            refs: [],
            commits: [
              {
                hash: head,
                parents: [],
                subject: 'Detached commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    fireEvent.contextMenu(screen.getByTitle(head));
    const menu = screen.getByRole('menu', { name: 'head actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Create Branch…' })).toBeEnabled();
    expect(within(menu).queryByRole('menuitem', { name: /Reset Current Branch/u })).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByText('Detached commit').closest('[role="row"]') as Element);
    const commitMenu = screen.getByRole('menu', { name: 'commit actions' });
    expect(within(commitMenu).queryByRole('menuitem', { name: /Reset/u })).not.toBeInTheDocument();
  });

  it('renders repository data and commit details received from the extension host', () => {
    render(<App />);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-1',
            repositories: [
              {
                id: 'repo-1',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: 'abcdef1234567890',
              },
            ],
            selectedRepositoryId: 'repo-1',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
              commitColumnWidth: 360,
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-1',
            repositoryId: 'repo-1',
            refs: [
              {
                fullName: 'refs/heads/main',
                shortName: 'main',
                kind: 'local',
                target: 'abcdef1234567890',
                ahead: 0,
                behind: 0,
                isCurrent: true,
              },
            ],
            commits: [
              {
                hash: 'abcdef1234567890',
                parents: [],
                subject: 'Initial commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1700000000,
                commitTime: 1700000000,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.queryByRole('combobox', { name: 'Repository' })).not.toBeInTheDocument();
    expect(screen.getAllByText('main')).toHaveLength(2);
    expect(screen.getByText('Initial commit')).toBeInTheDocument();
    expect(screen.getByTestId('commit-graph-abcdef1234567890')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Initial commit'));
    const selectionRequest = postedMessages.filter((message) => message.type === 'selectCommit').at(-1);
    expect(selectionRequest?.type).toBe('selectCommit');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: 'stale-selection-request',
            repositoryId: 'repo-1',
            details: {
              hash: 'abcdef1234567890',
              parents: [],
              subject: 'Initial commit',
              body: 'Initial commit\n\nA detailed description.\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1700000000,
              commitTime: 1700000000,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [
              {
                status: 'M',
                path: 'src/app.ts',
                additions: 3,
                deletions: 1,
                binary: false,
              },
            ],
          },
        }),
      );
    });

    expect(screen.queryByText('A detailed description.')).not.toBeInTheDocument();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: selectionRequest?.requestId,
            repositoryId: 'repo-1',
            details: {
              hash: 'abcdef1234567890',
              parents: [],
              subject: 'Initial commit',
              body: 'Initial commit\n\nA detailed description.\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1700000000,
              commitTime: 1700000000,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [
              {
                status: 'M',
                path: 'src/app.ts',
                additions: 3,
                deletions: 1,
                binary: false,
              },
            ],
          },
        }),
      );
    });

    expect(screen.getByText('A detailed description.')).toBeInTheDocument();
    expect(screen.getByText('abcdef1234567890')).toBeInTheDocument();
    fireEvent.doubleClick(screen.getByText('app.ts'));
    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'openDiff',
          repositoryId: 'repo-1',
          hash: 'abcdef1234567890',
          path: 'src/app.ts',
          status: 'M',
        }),
      ]),
    );
  });

  it('selects and clears all branch filter refs while preserving other filters', () => {
    const { commits, newest } = initializeCommitRangeFixture();
    const refs = [
      { fullName: 'refs/heads/main', shortName: 'main', kind: 'local', isCurrent: true },
      { fullName: 'refs/heads/feature', shortName: 'feature', kind: 'local', isCurrent: false },
      { fullName: 'refs/remotes/origin/main', shortName: 'origin/main', kind: 'remote', isCurrent: false },
    ].map((ref) => ({ ...ref, target: newest, ahead: 0, behind: 0 }));
    const filters = {
      text: 'commit', branches: ['refs/heads/main'], authors: ['Alice'], paths: ['src'],
      dateFrom: 1, dateTo: 10,
    };
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: 'repositoryData', requestId: 'branch-filter', repositoryId: 'repo-commit-range',
          refs, commits, filters, replace: true, hasMore: false,
        },
      }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Branch (1)' }));
    const popup = screen.getByRole('dialog', { name: 'branch filter' });
    const selectAll = within(popup).getByRole('checkbox', { name: 'All' });
    expect(selectAll).not.toBeChecked();

    fireEvent.click(selectAll);
    expect(selectAll).toBeChecked();
    for (const ref of refs) {
      expect(within(popup).getByRole('checkbox', { name: ref.shortName })).toBeChecked();
    }
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateFilters', filters: { ...filters, allBranches: true, branches: [] },
    });

    fireEvent.click(within(popup).getByRole('checkbox', { name: 'feature' }));
    expect(selectAll).not.toBeChecked();
    fireEvent.click(selectAll);
    expect(selectAll).toBeChecked();
    fireEvent.click(selectAll);
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateFilters', filters: { ...filters, branches: [] },
    });
    expect(selectAll).not.toBeChecked();
  });

  it.each([100, 101, 200])('sends valid All filters for %s refs, including after deselecting one', (count) => {
    const { commits, newest } = initializeCommitRangeFixture();
    const refs = Array.from({ length: count }, (_, index) => ({
      fullName: `refs/heads/branch-${index}`, shortName: `branch-${index}`, kind: 'local',
      target: newest, ahead: 0, behind: 0, isCurrent: false,
    }));
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'repositoryData', requestId: 'many-refs', repositoryId: 'repo-commit-range',
        refs, commits, filters: { text: '', branches: [], authors: [], paths: [] },
        replace: true, hasMore: false,
      } }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    const popup = screen.getByRole('dialog', { name: 'branch filter' });
    // Resolve labels once instead of repeatedly scanning hundreds of accessible names.
    const all = within(popup).getByLabelText('All');
    const head = within(popup).getByLabelText('HEAD (local)');
    const firstBranch = within(popup).getByLabelText('branch-0');
    const secondBranch = within(popup).getByLabelText('branch-1');
    fireEvent.click(all);
    expect(parseWebviewMessage(postedMessages.at(-1))).toBeDefined();
    expect(postedMessages.at(-1)).toMatchObject({ filters: { allBranches: true, branches: [] } });
    expect(head).not.toBeChecked();

    fireEvent.click(firstBranch);
    expect(parseWebviewMessage(postedMessages.at(-1))).toBeDefined();
    expect(postedMessages.at(-1)).toMatchObject({
      filters: { allBranches: true, branches: ['refs/heads/branch-0'] },
    });
    expect(firstBranch).not.toBeChecked();
    expect(secondBranch).toBeChecked();

    fireEvent.click(head);
    expect(postedMessages.at(-1)).toMatchObject({ filters: { allBranches: false, branches: [] } });
    expect(head).toBeChecked();
    expect(secondBranch).not.toBeChecked();

    fireEvent.click(all);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Git references' }))
      .getByRole('button', { name: 'branch-0' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'updateFilters', filters: expect.objectContaining({ allBranches: false, branches: ['refs/heads/branch-0'] }),
    }));
  });

  it.each([false, true])('offers a local HEAD branch shortcut with detached=%s and no loaded refs', (detached) => {
    const { newest } = initializeCommitRangeFixture();
    if (detached) {
      act(() => {
        window.dispatchEvent(new MessageEvent<ExtensionToWebviewMessage>('message', {
          data: {
            type: 'repositoriesUpdated', requestId: 'detached-head',
            repositories: [{
              id: 'repo-commit-range', rootUri: 'file:///workspace/commit-range',
              gitDirUri: 'file:///workspace/commit-range/.git', displayName: 'commit-range',
              isBare: false, head: newest,
            }],
            selectedRepositoryId: 'repo-commit-range',
          },
        }));
      });
    }
    expect(within(screen.getByRole('navigation', { name: 'Git references' })).getByRole('button', {
      name: detached ? newest.slice(0, 8) : 'main',
    })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Branch' }));
    const popup = screen.getByRole('dialog', { name: 'branch filter' });
    const head = within(popup).getByRole('checkbox', { name: 'HEAD (local)' });
    expect(head).toBeChecked();
    expect(within(popup).getByRole('checkbox', { name: 'All' })).toBeDisabled();

    // A saved branch selection can arrive before refs have loaded.
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: 'repositoryData', requestId: 'saved-branch-filter', repositoryId: 'repo-commit-range',
          refs: [], commits: [],
          filters: { text: 'needle', branches: ['refs/heads/feature'], authors: ['Alice'], paths: ['src'] },
          replace: true, hasMore: false,
        },
      }));
    });
    expect(head).not.toBeChecked();
    fireEvent.click(head);
    expect(head).toBeChecked();
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateFilters',
      filters: { text: 'needle', branches: [], authors: ['Alice'], paths: ['src'] },
    });
  });

  it('debounces text filters before querying the selected repository', async () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-filter',
            repositories: [
              {
                id: 'repo-filter',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-filter',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-filter',
            repositoryId: 'repo-filter',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.change(screen.getByRole('searchbox', { name: 'Text or hash' }), {
      target: { value: 'Alice' },
    });
    expect(postedMessages).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(postedMessages).toEqual([
      expect.objectContaining({
        type: 'updateFilters',
        repositoryId: 'repo-filter',
        filters: expect.objectContaining({ text: 'Alice' }),
      }),
    ]);
    const search = screen.getByRole('searchbox', { name: 'Text or hash' });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.getByRole('grid', { name: 'Commit log' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yesterday' })).toBeInTheDocument();
    expect(screen.getByLabelText('Custom date from')).toBeInTheDocument();
    expect(screen.getByLabelText('Custom date to')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('positions commit filter popovers from the visible commit pane bounds', () => {
    const innerWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000);
    try {
      render(<App />);
      const commitLog = screen.getByRole('grid', { name: 'Commit log' });
      commitLog.getBoundingClientRect = () =>
        ({
          x: 220,
          y: 100,
          top: 100,
          right: 564,
          bottom: 600,
          left: 220,
          width: 344,
          height: 500,
          toJSON: () => ({}),
        }) as DOMRect;

      fireEvent.click(screen.getByRole('button', { name: 'Paths' }));

      expect(screen.getByRole('dialog', { name: 'paths filter' })).toHaveStyle({
        top: '138px',
        right: '444px',
      });
    } finally {
      innerWidth.mockRestore();
    }
  });

  it.each([true, false])('offers Pull (Rebase) with an attached branch=%s', (attached) => {
    const { newest } = initializeCommitRangeFixture();
    if (!attached) {
      act(() => {
        window.dispatchEvent(new MessageEvent<ExtensionToWebviewMessage>('message', { data: {
          type: 'repositoriesUpdated', requestId: 'detached-pull', selectedRepositoryId: 'repo-commit-range',
          repositories: [{ id: 'repo-commit-range', rootUri: 'file:///workspace/commit-range',
            gitDirUri: 'file:///workspace/commit-range/.git', displayName: 'commit-range', isBare: false, head: newest }],
        } }));
      });
    }
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const pull = screen.getByRole('menuitem', { name: 'Pull' });
    const pullRebase = screen.getByRole('menuitem', { name: 'Pull (Rebase)' });
    const pullFrom = screen.getByRole('menuitem', { name: 'Pull (Rebase) from…' });
    if (attached) {
      expect(pull).toBeEnabled();
      expect(pullRebase).toBeEnabled();
      expect(pullFrom).toBeEnabled();
      fireEvent.click(pullRebase);
      expect(postedMessages.at(-1)).toMatchObject({
        type: 'runOperation', repositoryId: 'repo-commit-range', operation: { kind: 'pull', rebase: true },
      });
    } else {
      expect(pull).toBeDisabled();
      expect(pullRebase).toBeDisabled();
      expect(pullFrom).toBeDisabled();
    }
  });

  it('sends typed Git operations from toolbar, refs, and commit details', () => {
    render(<App />);
    const hash = 'abcdef1234567890abcdef1234567890abcdef12';
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-operations',
            repositories: [
              {
                id: 'repo-operations',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: hash,
              },
            ],
            selectedRepositoryId: 'repo-operations',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-operations',
            repositoryId: 'repo-operations',
            refs: [
              {
                fullName: 'refs/heads/main',
                shortName: 'main',
                kind: 'local',
                target: hash,
                ahead: 0,
                behind: 0,
                isCurrent: true,
              },
            ],
            commits: [
              {
                hash,
                parents: [],
                subject: 'Operation target',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1700000000,
                commitTime: 1700000000,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    completeLatestOperation();
    fireEvent.click(screen.getByRole('button', { name: 'Go to HEAD' }));
    fireEvent.doubleClick(screen.getByTitle('refs/heads/main'));
    fireEvent.click(screen.getByText('Operation target'));
    const operationSelection = postedMessages.filter((message) => message.type === 'selectCommit').at(-1);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: operationSelection?.requestId,
            repositoryId: 'repo-operations',
            details: {
              hash,
              parents: [],
              subject: 'Operation target',
              body: 'Operation target\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1700000000,
              commitTime: 1700000000,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [],
          },
        }),
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cherry-pick selected commit' }));
    completeLatestOperation();
    fireEvent.click(screen.getByRole('button', { name: 'Revert selected commit' }));
    completeLatestOperation();
    const operationTarget = screen.getAllByText('Operation target')[0];
    expect(operationTarget).toBeDefined();
    if (!operationTarget) return;
    fireEvent.contextMenu(operationTarget.closest('[role="row"]') as Element);
    fireEvent.click(screen.getByRole('menuitem', { name: 'New Branch…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Branch name' }), {
      target: { value: 'feature/context-menu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Branch' }));
    completeLatestOperation();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pull' }));

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'runOperation',
          operation: { kind: 'fetch' },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: { kind: 'cherryPick', hash },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: { kind: 'revert', hash },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: {
            kind: 'createBranch',
            name: 'feature/context-menu',
            startPoint: hash,
          },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: { kind: 'pull' },
        }),
      ]),
    );
    expect(
      postedMessages.some(
        (message) => message.type === 'runOperation' && message.operation.kind === 'checkout',
      ),
    ).toBe(false);
  });

  it('rejects stale selection details and closes a commit menu when switching repositories', () => {
    render(<App />);
    const firstHash = 'a'.repeat(40);
    const secondHash = 'b'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-stale-ui',
            repositories: [
              {
                id: 'repo-a',
                rootUri: 'file:///workspace/a',
                gitDirUri: 'file:///workspace/a/.git',
                displayName: 'repo-a',
                isBare: false,
              },
              {
                id: 'repo-b',
                rootUri: 'file:///workspace/b',
                gitDirUri: 'file:///workspace/b/.git',
                displayName: 'repo-b',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-a',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-stale-ui',
            repositoryId: 'repo-a',
            refs: [],
            commits: [
              {
                hash: firstHash,
                parents: [],
                subject: 'repo A commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    const row = screen.getByText('repo A commit').closest('[role="row"]');
    expect(row).not.toBeNull();
    if (!row) return;
    fireEvent.click(row);
    fireEvent.contextMenu(row);
    expect(screen.getByRole('menu', { name: 'commit actions' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), {
      target: { value: 'repo-b' },
    });
    expect(screen.queryByRole('menu', { name: 'commit actions' })).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'switch-b',
            repositoryId: 'repo-b',
            refs: [],
            commits: [
              {
                hash: secondHash,
                parents: [],
                subject: 'repo B commit',
                authorName: 'Bob',
                authorEmail: 'bob@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            selectedHash: secondHash,
            replace: true,
            hasMore: false,
          },
        }),
      );
      setWebviewState.mockClear();
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'stale-a-page',
            repositoryId: 'repo-a',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            selectedHash: firstHash,
            scrollTop: 999,
            replace: true,
            hasMore: false,
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: 'stale-a-selection',
            repositoryId: 'repo-a',
            details: {
              hash: firstHash,
              parents: [],
              subject: 'repo A commit',
              body: 'STALE DETAILS FROM A\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1,
              commitTime: 1,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [],
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: 'switch-b',
            repositoryId: 'repo-b',
            details: {
              hash: secondHash,
              parents: [],
              subject: 'repo B commit',
              body: 'repo B commit\n\nFRESH DETAILS FROM B\n',
              authorName: 'Bob',
              authorEmail: 'bob@example.com',
              authorTime: 2,
              commitTime: 2,
              committerName: 'Bob',
              committerEmail: 'bob@example.com',
              refs: [],
              signature: 'none',
            },
            files: [],
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: 'stale-a-error',
            repositoryId: 'repo-a',
            message: 'STALE ERROR FROM A',
          },
        }),
      );
    });

    expect(screen.getAllByText('repo B commit')).toHaveLength(2);
    expect(screen.queryByText('STALE DETAILS FROM A')).not.toBeInTheDocument();
    expect(screen.queryByText('STALE ERROR FROM A')).not.toBeInTheDocument();
    expect(screen.getByText('FRESH DETAILS FROM B')).toBeInTheDocument();
    expect(setWebviewState).not.toHaveBeenCalledWith({
      scrollTopByRepository: expect.objectContaining({ 'repo-a': 999 }),
    });
  });

  it('keeps the header aligned when its native scroll range is shorter than the commit list', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-horizontal-columns',
            repositories: [
              {
                id: 'repo-horizontal-columns',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-horizontal-columns',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
              commitColumnWidth: 1200,
              refsColumnWidth: 220,
              authorColumnWidth: 180,
              dateColumnWidth: 140,
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-horizontal-columns',
            repositoryId: 'repo-horizontal-columns',
            refs: [],
            commits: [
              {
                hash: 'a'.repeat(40),
                parents: [],
                subject: 'wide commit row',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    const log = screen.getByRole('grid', { name: 'Commit log' });
    expect(log.style.getPropertyValue('--log-content-width')).toBe('1740px');
    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    const headerViewport = document.querySelector<HTMLElement>('.log-header-viewport');
    const header = document.querySelector<HTMLElement>('.log-header');
    expect(viewport).not.toBeNull();
    expect(headerViewport).not.toBeNull();
    expect(header).not.toBeNull();
    if (!viewport || !headerViewport || !header) return;

    let headerScrollLeft = 0;
    Object.defineProperty(headerViewport, 'scrollLeft', {
      configurable: true,
      get: () => headerScrollLeft,
      set: (value: number) => {
        headerScrollLeft = Math.min(value, 400);
      },
    });

    viewport.scrollLeft = 420;
    fireEvent.scroll(viewport);

    expect(headerScrollLeft).toBe(0);
    expect(header).toHaveStyle({ transform: 'translateX(-420px)' });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'empty-horizontal-columns',
            repositoryId: 'repo-horizontal-columns',
            refs: [],
            commits: [],
            filters: { text: 'missing', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(header).toHaveStyle({ transform: 'translateX(0px)' });
  });

  it('always shows Commit, Author, Date, and Refs without column settings', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-column-order',
            repositories: [
              {
                id: 'repo-column-order',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-column-order',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
              commitColumnWidth: 500,
              refsColumnWidth: 220,
              authorColumnWidth: 180,
              dateColumnWidth: 140,
              hiddenColumns: ['refs', 'author', 'date'],
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-column-order',
            repositoryId: 'repo-column-order',
            refs: [],
            commits: [
              {
                hash: 'a'.repeat(40),
                parents: [],
                subject: 'ordered commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [
                  {
                    fullName: 'refs/heads/main',
                    shortName: 'main',
                    kind: 'local',
                    target: 'a'.repeat(40),
                    ahead: 0,
                    behind: 0,
                    isCurrent: true,
                  },
                ],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    const log = screen.getByRole('grid', { name: 'Commit log' });
    expect(screen.queryByRole('button', { name: 'Column settings' })).not.toBeInTheDocument();
    expect(within(log).getAllByRole('columnheader').map((header) => header.textContent?.trim())).toEqual([
      'Commit',
      'Author',
      'Date',
      'Refs',
    ]);
    expect(log.style.getPropertyValue('--log-grid-columns')).toBe('500px 180px 140px 220px');
    const row = screen.getByText('ordered commit').closest('[role="row"]');
    expect(
      row ? within(row as HTMLElement).getAllByRole('gridcell').map((cell) => cell.className) : [],
    ).toEqual(['commit-subject-cell', 'commit-author', 'commit-date', 'commit-refs']);
  });

  it('resizes workbench panes with an accessible separator and persists the layout', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-layout',
            repositories: [],
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize references pane' }), {
      key: 'ArrowRight',
    });

    expect(postedMessages).toEqual([
      expect.objectContaining({
        type: 'updateLayout',
        layout: expect.objectContaining({ refsWidth: 230 }),
      }),
    ]);
    postedMessages.length = 0;
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize refs column' }), {
      key: 'ArrowRight',
    });
    expect(postedMessages).toEqual([
      expect.objectContaining({
        type: 'updateLayout',
        layout: expect.objectContaining({ refsColumnWidth: 160 }),
      }),
    ]);

    postedMessages.length = 0;
    const commitColumnResizer = screen.getByRole('separator', {
      name: 'Resize commit column',
    });
    const commitHeader = commitColumnResizer.parentElement;
    expect(commitHeader).not.toBeNull();
    if (!commitHeader) return;
    commitHeader.getBoundingClientRect = () =>
      ({
        width: 500,
        height: 30,
        x: 0,
        y: 0,
        top: 0,
        right: 500,
        bottom: 30,
        left: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent.pointerDown(commitColumnResizer, { clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 350 });
    fireEvent.pointerUp(window);
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ commitColumnWidth: 550 }),
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-layout-keyboard',
            repositories: [],
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 230,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
              refsColumnWidth: 160,
            },
          },
        }),
      );
    });
    postedMessages.length = 0;
    const keyboardCommitResizer = screen.getByRole('separator', {
      name: 'Resize commit column',
    });
    const keyboardCommitHeader = keyboardCommitResizer.parentElement;
    expect(keyboardCommitHeader).not.toBeNull();
    if (!keyboardCommitHeader) return;
    keyboardCommitHeader.getBoundingClientRect = commitHeader.getBoundingClientRect;
    fireEvent.keyDown(keyboardCommitResizer, { key: 'ArrowRight' });
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ commitColumnWidth: 510 }),
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-layout-wide-column',
            repositories: [],
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 230,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
              refsColumnWidth: 160,
            },
          },
        }),
      );
    });
    postedMessages.length = 0;
    const wideCommitResizer = screen.getByRole('separator', {
      name: 'Resize commit column',
    });
    const wideCommitHeader = wideCommitResizer.parentElement;
    expect(wideCommitHeader).not.toBeNull();
    if (!wideCommitHeader) return;
    wideCommitHeader.getBoundingClientRect = () =>
      ({
        width: 1800,
        height: 30,
        x: 0,
        y: 0,
        top: 0,
        right: 1800,
        bottom: 30,
        left: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent.pointerDown(wideCommitResizer, { clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 310 });
    fireEvent.pointerUp(window);
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ commitColumnWidth: 1810 }),
    });

    postedMessages.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Collapse references pane' }));
    expect(screen.queryByRole('navigation', { name: 'Git references' })).not.toBeInTheDocument();
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ refsCollapsed: true }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse changed files pane' }));
    expect(screen.queryByRole('region', { name: 'Changed files' })).not.toBeInTheDocument();
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateLayout',
      layout: expect.objectContaining({ filesCollapsed: true }),
    });
  });

  it('collapses the files track and resizer at narrow widths while keeping a restore control', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(max-width: 900px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    render(<App />);

    expect(document.querySelector('.workbench-shell')).toHaveClass('files-collapsed');
    expect(screen.queryByRole('region', { name: 'Changed files' })).not.toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: 'Resize changed files pane' })).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Git references' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Global Git actions' })).toBeInTheDocument();
    expect(document.querySelector<HTMLElement>('.workspace-grid')?.style.gridTemplateColumns).toBe(
      '220px 1px minmax(340px, 1fr) 0px 0px',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expand changed files pane' }));

    expect(screen.getByRole('region', { name: 'Changed files' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize changed files pane' })).toBeInTheDocument();
    expect(document.querySelector('.workbench-shell')).not.toHaveClass('files-collapsed');
  });

  it('offers retry, Git output, and diagnostic actions for errors', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: 'error-1',
            message: 'Git authentication failed.',
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Retry Git query' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show Git output' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostic' }));

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'refresh' }),
        expect.objectContaining({ type: 'showOutput' }),
        expect.objectContaining({
          type: 'copyToClipboard',
          text: 'Git authentication failed.',
        }),
      ]),
    );
  });

  it('dismisses an error banner after five seconds', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: 'temporary-error',
            message: 'Temporary Git error.',
          },
        }),
      );
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Temporary Git error.');
    act(() => vi.advanceTimersByTime(4_999));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers a warning-styled force delete after an unmerged branch deletion fails', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-force-delete',
            repositories: [
              {
                id: 'repo-force-delete',
                rootUri: 'file:///workspace/force-delete',
                gitDirUri: 'file:///workspace/force-delete/.git',
                displayName: 'force-delete',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-force-delete',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fetch remotes' }));
    const operation = postedMessages.find((message) => message.type === 'runOperation');
    expect(operation?.type).toBe('runOperation');
    if (!operation || operation.type !== 'runOperation') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: operation.requestId,
            repositoryId: 'repo-force-delete',
            message: "error: the branch 'feature/assets-fix' is not fully merged",
            recovery: { kind: 'forceDeleteBranch', branch: 'feature/assets-fix' },
          },
        }),
      );
    });
    postedMessages.length = 0;

    const forceDelete = screen.getByRole('button', {
      name: 'Force delete branch feature/assets-fix',
    });
    expect(forceDelete).toHaveClass('warning-action');
    fireEvent.click(forceDelete);

    expect(postedMessages.at(-1)).toMatchObject({
      type: 'runOperation',
      repositoryId: 'repo-force-delete',
      operation: { kind: 'deleteBranch', name: 'feature/assets-fix', force: true },
    });
  });

  it('ignores an older same-repository error after a newer filter request starts', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-request-order',
            repositories: [
              {
                id: 'repo-order',
                rootUri: 'file:///workspace/order',
                gitDirUri: 'file:///workspace/order/.git',
                displayName: 'order',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-order',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });
    const search = screen.getByRole('searchbox', { name: 'Text or hash' });
    fireEvent.change(search, { target: { value: 'older' } });
    act(() => vi.advanceTimersByTime(200));
    const older = postedMessages.filter((message) => message.type === 'updateFilters').at(-1);
    fireEvent.change(search, { target: { value: 'newer' } });
    act(() => vi.advanceTimersByTime(200));
    const newer = postedMessages.filter((message) => message.type === 'updateFilters').at(-1);
    expect(older?.type).toBe('updateFilters');
    expect(newer?.type).toBe('updateFilters');
    if (!older || older.type !== 'updateFilters' || !newer || newer.type !== 'updateFilters') return;

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'loading',
            requestId: newer.requestId,
            repositoryId: 'repo-order',
            scope: 'log',
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'error',
            requestId: older.requestId,
            repositoryId: 'repo-order',
            message: 'STALE SAME REPOSITORY ERROR',
          },
        }),
      );
    });

    expect(screen.queryByText('STALE SAME REPOSITORY ERROR')).not.toBeInTheDocument();
  });

  it('keeps the active search draft when a repository refresh returns older filters', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-search-draft',
            repositories: [
              {
                id: 'repo-search-draft',
                rootUri: 'file:///workspace/search-draft',
                gitDirUri: 'file:///workspace/search-draft/.git',
                displayName: 'search-draft',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-search-draft',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const search = screen.getByRole('searchbox', { name: 'Text or hash' });
    search.focus();
    fireEvent.change(search, { target: { value: 'firebase notification' } });
    expect(search).toHaveValue('firebase notification');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'watch-refresh-with-old-filters',
            repositoryId: 'repo-search-draft',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
              },
        }),
      );
    });

    expect(search).toHaveValue('firebase notification');
    expect(search).toHaveFocus();

    act(() => vi.advanceTimersByTime(200));
    const filterRequest = postedMessages.at(-1);
    expect(filterRequest).toMatchObject({
      type: 'updateFilters',
      filters: expect.objectContaining({ text: 'firebase notification' }),
    });
    expect(filterRequest?.type).toBe('updateFilters');
    if (!filterRequest || filterRequest.type !== 'updateFilters') return;

    search.blur();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'watch-refresh-after-filter-request',
            repositoryId: 'repo-search-draft',
            refs: [],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    expect(search).toHaveValue('firebase notification');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: filterRequest.requestId,
            repositoryId: 'repo-search-draft',
            refs: [],
            commits: [],
            filters: filterRequest.filters,
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    expect(search).toHaveValue('firebase notification');
  });

  it('clears a pending search draft when switching repositories', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-search-repository-switch',
            repositories: [
              {
                id: 'repo-search-a',
                rootUri: 'file:///workspace/search-a',
                gitDirUri: 'file:///workspace/search-a/.git',
                displayName: 'search-a',
                isBare: false,
              },
              {
                id: 'repo-search-b',
                rootUri: 'file:///workspace/search-b',
                gitDirUri: 'file:///workspace/search-b/.git',
                displayName: 'search-b',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-search-a',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const search = screen.getByRole('searchbox', { name: 'Text or hash' });
    fireEvent.change(search, { target: { value: 'repository a draft' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), {
      target: { value: 'repo-search-b' },
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'repository-b-data',
            repositoryId: 'repo-search-b',
            refs: [],
            commits: [],
            filters: {
              text: 'repository b filter',
              branches: [],
              authors: [],
              paths: [],
            },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(search).toHaveValue('repository b filter');
    act(() => vi.advanceTimersByTime(200));
    expect(postedMessages.filter((message) => message.type === 'updateFilters')).toHaveLength(0);
  });

  it('resolves a pending search when a newer refresh returns the same filters', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-search-refresh',
            repositories: [
              {
                id: 'repo-search-refresh',
                rootUri: 'file:///workspace/search-refresh',
                gitDirUri: 'file:///workspace/search-refresh/.git',
                displayName: 'search-refresh',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-search-refresh',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    const search = screen.getByRole('searchbox', { name: 'Text or hash' });
    fireEvent.change(search, { target: { value: 'stable filter' } });
    act(() => vi.advanceTimersByTime(200));
    const filterRequest = postedMessages.filter((message) => message.type === 'updateFilters').at(-1);
    expect(filterRequest?.type).toBe('updateFilters');
    if (!filterRequest || filterRequest.type !== 'updateFilters') return;

    fireEvent.click(screen.getByRole('button', { name: 'Refresh log' }));
    const refreshRequest = postedMessages.filter((message) => message.type === 'refresh').at(-1);
    expect(refreshRequest?.type).toBe('refresh');
    if (!refreshRequest || refreshRequest.type !== 'refresh') return;

    const repositoryData = (requestId: string, text: string): void => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId,
            repositoryId: 'repo-search-refresh',
            refs: [],
            commits: [],
            filters: { text, branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    };

    act(() => {
      repositoryData(filterRequest.requestId, 'stable filter');
      repositoryData(refreshRequest.requestId, 'stable filter');
    });
    expect(search).toHaveValue('stable filter');

    act(() => repositoryData('watch-after-confirmed-refresh', ''));
    expect(search).toHaveValue('');
  });

  it('shows a structured skeleton while the first log page loads', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'loading', requestId: 'loading-1', scope: 'log' },
        }),
      );
    });

    expect(screen.getByRole('status', { name: 'Loading Git history' })).toBeInTheDocument();
    expect(screen.getAllByTestId('commit-skeleton-row')).toHaveLength(10);
  });

  it('does not offer Git write actions for a bare repository', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-bare',
            repositories: [
              {
                id: 'bare',
                rootUri: 'file:///workspace/project.git',
                gitDirUri: 'file:///workspace/project.git',
                displayName: 'project.git',
                isBare: true,
              },
            ],
            selectedRepositoryId: 'bare',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
    });

    expect(screen.getByRole('button', { name: 'Fetch remotes' })).toBeDisabled();
  });

  it('coalesces rapid commit scrolling before persisting the latest anchor', () => {
    vi.useFakeTimers();
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-scroll',
            repositories: [
              {
                id: 'repo-scroll',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-scroll',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-scroll',
            repositoryId: 'repo-scroll',
            refs: [],
            commits: [
              {
                hash: 'a'.repeat(40),
                parents: [],
                subject: 'scroll commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    const viewport = document.querySelector('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    Object.defineProperty(viewport, 'scrollTop', {
      configurable: true,
      value: 28,
      writable: true,
    });
    fireEvent.scroll(viewport);
    viewport.scrollTop = 56;
    fireEvent.scroll(viewport);
    viewport.scrollTop = 84;
    fireEvent.scroll(viewport);

    expect(setWebviewState).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(199));
    expect(setWebviewState).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(setWebviewState).toHaveBeenCalledTimes(1);
    expect(setWebviewState).toHaveBeenLastCalledWith({
      scrollTopByRepository: { 'repo-scroll': 84 },
    });
    expect(
      postedMessages.filter(
        (message) =>
          message.type === 'updateScrollAnchor' &&
          message.repositoryId === 'repo-scroll' &&
          message.scrollTop === 84,
      ),
    ).toHaveLength(1);
  });

  it('keeps history scrolling isolated and restores the normal log scroll position on close', () => {
    vi.useFakeTimers();
    render(<App />);
    const normalHash = 'a'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-history-scroll',
            repositories: [
              {
                id: 'repo-history-scroll',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-history-scroll',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-history-scroll',
            repositoryId: 'repo-history-scroll',
            refs: [],
            commits: [
              {
                hash: normalHash,
                parents: [],
                subject: 'normal commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    const viewport = document.querySelector<HTMLElement>('.commit-viewport');
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    Object.defineProperty(viewport, 'scrollTop', { configurable: true, value: 84, writable: true });
    fireEvent.scroll(viewport);
    act(() => vi.advanceTimersByTime(250));

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyOpened',
            requestId: 'history-scroll-opened',
            repositoryId: 'repo-history-scroll',
            kind: 'file',
            path: 'src/app.ts',
            entries: [
              {
                hash: 'b'.repeat(40),
                parents: [normalHash],
                subject: 'history commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [],
                path: 'src/app.ts',
                additions: 1,
                deletions: 0,
                binary: false,
              },
            ],
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    expect(viewport.scrollTop).toBe(0);
    postedMessages.splice(0);
    setWebviewState.mockClear();
    viewport.scrollTop = 36;
    fireEvent.scroll(viewport);
    act(() => vi.advanceTimersByTime(250));
    expect(setWebviewState).not.toHaveBeenCalled();
    expect(postedMessages).not.toContainEqual(expect.objectContaining({ type: 'updateScrollAnchor' }));

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'historyClosed',
            requestId: 'history-scroll-closed',
            repositoryId: 'repo-history-scroll',
          },
        }),
      );
    });
    expect(viewport.scrollTop).toBe(84);
  });

  it.each([
    ['merge', 'Merge into Current'],
    ['rebase', 'Rebase Current onto'],
  ] as const)('targets the selected branch for %s when a tag has the same name', (kind, label) => {
    const { middle, oldest, commits } = initializeCommitRangeFixture();
    act(() => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'repositoryData', requestId: 'same-name-refs', repositoryId: 'repo-commit-range',
      refs: [
        { fullName: 'refs/heads/feature', shortName: 'feature', kind: 'local',
          target: middle, ahead: 0, behind: 0, isCurrent: false },
        { fullName: 'refs/tags/feature', shortName: 'feature', kind: 'tag',
          target: oldest, ahead: 0, behind: 0, isCurrent: false },
      ],
      commits, filters: { text: '', branches: [], authors: [], paths: [] }, replace: true, hasMore: false,
    } })));

    fireEvent.contextMenu(screen.getByTitle('refs/heads/feature'));
    fireEvent.click(screen.getByRole('menuitem', { name: label }));

    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-commit-range',
      operation: { kind, ref: 'refs/heads/feature' },
    }));
  });

  it('groups remote refs, collapses ref groups, and locates a ref tip with keyboard navigation', () => {
    render(<App />);
    const mainHash = 'a'.repeat(40);
    const remoteHash = 'b'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-refs-ui',
            repositories: [
              {
                id: 'repo-refs',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: mainHash,
              },
            ],
            selectedRepositoryId: 'repo-refs',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-refs-ui',
            repositoryId: 'repo-refs',
            refs: [
              {
                fullName: 'refs/heads/main',
                shortName: 'main',
                kind: 'local',
                target: mainHash,
                ahead: 0,
                behind: 0,
                isCurrent: true,
              },
              {
                fullName: 'refs/remotes/origin/feature',
                shortName: 'origin/feature',
                kind: 'remote',
                remote: 'origin',
                target: remoteHash,
                ahead: 0,
                behind: 0,
                isCurrent: false,
              },
              {
                fullName: 'refs/remotes/origin/HEAD',
                shortName: 'origin/HEAD',
                kind: 'remote',
                remote: 'origin',
                target: mainHash,
                ahead: 0,
                behind: 0,
                isCurrent: false,
              },
              {
                fullName: 'refs/remotes/upstream/main',
                shortName: 'upstream/main',
                kind: 'remote',
                remote: 'upstream',
                target: mainHash,
                ahead: 0,
                behind: 0,
                isCurrent: false,
              },
              {
                fullName: 'refs/tags/v1',
                shortName: 'v1',
                kind: 'tag',
                target: remoteHash,
                ahead: 0,
                behind: 0,
                isCurrent: false,
              },
            ],
            commits: [
              {
                hash: mainHash,
                parents: [remoteHash],
                subject: 'main commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [],
              },
              {
                hash: remoteHash,
                parents: [],
                subject: 'remote commit',
                authorName: 'Bob',
                authorEmail: 'bob@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    expect(screen.getByRole('group', { name: 'Remote origin' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Remote upstream' })).toBeInTheDocument();
    const localHeading = screen.getByRole('button', { name: /Local/u });
    fireEvent.click(localHeading);
    expect(screen.queryByTitle('refs/heads/main')).not.toBeInTheDocument();
    fireEvent.click(localHeading);
    const local = screen.getByTitle('refs/heads/main');
    const remote = screen.getByTitle('refs/remotes/origin/feature');
    local.focus();
    fireEvent.keyDown(local, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(remote);
    fireEvent.keyDown(remote, { key: 'Enter' });
    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'selectCommit',
          repositoryId: 'repo-refs',
          hash: remoteHash,
        }),
      ]),
    );

    fireEvent.contextMenu(local);
    let menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Checkout' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: 'Merge into Current' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: 'Rebase Current onto' })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: 'Push' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Delete…' })).toBeDisabled();

    fireEvent.contextMenu(remote);
    menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Checkout' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Rename…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Delete…' })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Checkout as New Local…' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Checkout (Detached HEAD)' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Fetch' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Delete Remote Branch…' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'New Branch from…' })).toBeEnabled();

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Checkout (Detached HEAD)' }));
    expect(postedMessages).toContainEqual(expect.objectContaining({
      type: 'runOperation', repositoryId: 'repo-refs',
      operation: { kind: 'checkoutDetached', ref: 'refs/remotes/origin/feature' },
    }));
    fireEvent.contextMenu(remote);
    expect(screen.getByRole('menuitem', { name: 'Checkout (Detached HEAD)' })).toBeDisabled();
    completeLatestOperation();
    fireEvent.contextMenu(remote);
    menu = screen.getByRole('menu', { name: 'ref actions' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Checkout as New Local…' }));
    expect(screen.getByRole('textbox', { name: 'Local branch name' })).toHaveValue('feature');
    fireEvent.click(screen.getByRole('button', { name: 'Checkout' }));
    completeLatestOperation();
    fireEvent.contextMenu(remote);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fetch' }));
    completeLatestOperation();
    fireEvent.contextMenu(remote);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Remote Branch…' }));

    fireEvent.contextMenu(screen.getByTitle('refs/remotes/origin/HEAD'));
    menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).queryByRole('menuitem', { name: 'Checkout as New Local…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Checkout (Detached HEAD)' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Delete Remote Branch…' })).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTitle('refs/tags/v1'));
    menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Checkout' })).toBeEnabled();
    expect(within(menu).getByRole('menuitem', { name: 'Delete Local Tag…' })).toBeEnabled();
    expect(within(menu).queryByRole('menuitem', { name: 'Merge into Current' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Rebase Current onto' })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'New Branch from…' })).toBeEnabled();

    fireEvent.contextMenu(screen.getByTitle(mainHash));
    const headMenu = screen.getByRole('menu', { name: 'head actions' });
    expect(within(headMenu).getByRole('menuitem', { name: 'Copy Revision' })).toBeEnabled();
    expect(within(headMenu).getByRole('menuitem', { name: 'Create Branch…' })).toBeEnabled();
    expect(within(headMenu).getByRole('menuitem', { name: 'Create Tag…' })).toBeEnabled();

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'runOperation',
          operation: {
            kind: 'checkoutRemote',
            name: 'feature',
            startPoint: 'origin/feature',
          },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: { kind: 'fetch', remote: 'origin' },
        }),
        expect.objectContaining({
          type: 'runOperation',
          operation: {
            kind: 'deleteRemoteBranch',
            remote: 'origin',
            branch: 'feature',
          },
        }),
      ]),
    );
  });

  it('offers force deletion for non-current local branches', () => {
    render(<App />);
    const mainHash = 'a'.repeat(40);
    const featureHash = 'b'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-force-delete-menu',
            repositories: [
              {
                id: 'repo-force-delete-menu',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: mainHash,
              },
            ],
            selectedRepositoryId: 'repo-force-delete-menu',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-force-delete-menu',
            repositoryId: 'repo-force-delete-menu',
            refs: [
              {
                fullName: 'refs/heads/main',
                shortName: 'main',
                kind: 'local',
                target: mainHash,
                ahead: 0,
                behind: 0,
                isCurrent: true,
              },
              {
                fullName: 'refs/heads/feature/unmerged',
                shortName: 'feature/unmerged',
                kind: 'local',
                target: featureHash,
                ahead: 1,
                behind: 0,
                isCurrent: false,
              },
            ],
            commits: [],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    postedMessages.length = 0;

    fireEvent.contextMenu(screen.getByTitle('refs/heads/main'));
    let menu = screen.getByRole('menu', { name: 'ref actions' });
    expect(within(menu).getByRole('menuitem', { name: 'Force Delete…' })).toBeDisabled();

    fireEvent.contextMenu(screen.getByTitle('refs/heads/feature/unmerged'));
    menu = screen.getByRole('menu', { name: 'ref actions' });
    const forceDelete = within(menu).getByRole('menuitem', { name: 'Force Delete…' });
    expect(forceDelete).toBeEnabled();
    fireEvent.click(forceDelete);

    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'runOperation',
        repositoryId: 'repo-force-delete-menu',
        operation: {
          kind: 'deleteBranch',
          name: 'feature/unmerged',
          force: true,
        },
      }),
    );
  });

  it('moves commit focus with arrow keys and exposes complete details and compare/copy actions', () => {
    render(<App />);
    const childHash = 'c'.repeat(40);
    const parentHash = 'd'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-details-ui',
            repositories: [
              {
                id: 'repo-details',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                currentBranch: 'main',
                head: childHash,
              },
            ],
            selectedRepositoryId: 'repo-details',
            pageSize: 500,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-details-ui',
            repositoryId: 'repo-details',
            refs: [],
            commits: [
              {
                hash: childHash,
                parents: [parentHash],
                subject: 'child commit',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 2,
                commitTime: 3,
                refs: [],
              },
              {
                hash: parentHash,
                parents: [],
                subject: 'parent commit',
                authorName: 'Bob',
                authorEmail: 'bob@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    const childRow = screen.getByText('child commit').closest('[role="row"]') as HTMLElement;
    const parentRow = screen.getByText('parent commit').closest('[role="row"]') as HTMLElement;
    childRow.focus();
    fireEvent.keyDown(childRow, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(parentRow);

    fireEvent.click(childRow);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: postedMessages.filter((message) => message.type === 'selectCommit').at(-1)?.requestId,
            repositoryId: 'repo-details',
            selectedParent: parentHash,
            details: {
              hash: childHash,
              parents: [parentHash],
              subject: 'child commit',
              body: 'child commit\n\nfull message\n',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 2,
              commitTime: 3,
              committerName: 'Build Bot',
              committerEmail: 'bot@example.com',
              refs: [
                {
                  fullName: 'refs/tags/v1',
                  shortName: 'v1',
                  kind: 'tag',
                  target: childHash,
                  ahead: 0,
                  behind: 0,
                  isCurrent: false,
                },
              ],
              signature: 'good',
            },
            files: [
              {
                status: 'M',
                path: 'src/app.ts',
                additions: 1,
                deletions: 1,
                binary: false,
              },
            ],
          },
        }),
      );
    });

    expect(screen.getByText(/Build Bot/u)).toBeInTheDocument();
    expect(screen.getByText(/bot@example.com/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Parent ${parentHash}` })).toBeInTheDocument();
    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.getByText(/Signature: good/u)).toBeInTheDocument();
    postedMessages.length = 0;
    const copyHashButton = screen.getByRole('button', { name: 'Copy full commit hash' });
    fireEvent.click(copyHashButton);
    const copyHashMessage = postedMessages.at(-1);
    expect(copyHashMessage).toMatchObject({ type: 'copyToClipboard', text: childHash });
    expect(copyHashButton).toHaveTextContent('Copying…');
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'clipboardCopied',
            requestId: copyHashMessage?.requestId,
          },
        }),
      );
    });
    expect(copyHashButton).toHaveTextContent('Copied');
    childRow.focus();
    fireEvent.keyDown(childRow, { key: 'c', ctrlKey: true });
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'copyToClipboard',
      text: childHash,
    });
    fireEvent.contextMenu(childRow);
    expect(screen.queryByRole('menuitem', { name: 'Show Details' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Checkout Revision' }));
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'runOperation',
      repositoryId: 'repo-details',
      operation: { kind: 'checkout', ref: childHash },
    });
    fireEvent.contextMenu(childRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compare with Parent' }));
    fireEvent.contextMenu(childRow);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Hash' }));
    fireEvent.click(screen.getByText('app.ts'));
    expect(screen.getByRole('status', { name: 'Changed file preview' })).toHaveTextContent(
      'src/app.ts · Modified · +1 −1',
    );
    fireEvent.contextMenu(screen.getByText('app.ts'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open File at Revision' }));
    fireEvent.contextMenu(screen.getByText('app.ts'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open Current File' }));
    fireEvent.contextMenu(screen.getByText('app.ts'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Path' }));

    expect(postedMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'openCommitComparison',
          repositoryId: 'repo-details',
          hash: childHash,
          mode: 'parent',
          parent: parentHash,
        }),
        expect.objectContaining({
          type: 'runOperation',
          repositoryId: 'repo-details',
          operation: { kind: 'checkout', ref: childHash },
        }),
        expect.objectContaining({ type: 'copyToClipboard', text: childHash }),
        expect.objectContaining({
          type: 'openFile',
          mode: 'revision',
          path: 'src/app.ts',
        }),
        expect.objectContaining({
          type: 'openFile',
          mode: 'current',
          path: 'src/app.ts',
        }),
        expect.objectContaining({
          type: 'copyToClipboard',
          text: 'src/app.ts',
        }),
      ]),
    );
  });

  it('dismisses popovers on outside pointer input and closes context menus after actions', () => {
    render(<App />);
    const hash = 'f'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-menu-dismissal',
            repositories: [
              {
                id: 'repo-menu-dismissal',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-menu-dismissal',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-menu-dismissal',
            repositoryId: 'repo-menu-dismissal',
            refs: [],
            commits: [
              {
                hash,
                parents: [],
                subject: 'menu target',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    const row = screen.getByText('menu target').closest('[role="row"]') as HTMLElement;
    fireEvent.contextMenu(row);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('grid', { name: 'Commit log' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Hash' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'User' }));
    expect(screen.getByRole('dialog', { name: 'user filter' })).toBeInTheDocument();
    const userButton = screen.getByRole('button', { name: 'User' });
    fireEvent.pointerDown(userButton);
    fireEvent.click(userButton);
    expect(screen.queryByRole('dialog', { name: 'user filter' })).not.toBeInTheDocument();

    fireEvent.click(userButton);
    expect(screen.getByRole('dialog', { name: 'user filter' })).toBeInTheDocument();
    const moreButton = screen.getByRole('button', { name: 'More actions' });
    moreButton.getBoundingClientRect = () =>
      ({
        x: 965,
        y: 5,
        top: 5,
        right: 992,
        bottom: 32,
        left: 965,
        width: 27,
        height: 27,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent.pointerDown(moreButton);
    fireEvent.click(moreButton);
    expect(screen.queryByRole('dialog', { name: 'user filter' })).not.toBeInTheDocument();
    expect(screen.getByRole('menu', { name: 'toolbar actions' })).toHaveStyle({ right: '32px' });

    fireEvent.pointerDown(moreButton);
    fireEvent.click(moreButton);
    expect(screen.queryByRole('menu', { name: 'toolbar actions' })).not.toBeInTheDocument();

    fireEvent.click(userButton);
    fireEvent.pointerDown(screen.getByRole('grid', { name: 'Commit log' }));
    expect(screen.queryByRole('dialog', { name: 'user filter' })).not.toBeInTheDocument();
  });

  it('opens context menus toward the available viewport space', () => {
    const innerWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000);
    const innerHeight = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(760);
    try {
      initializeCommitRangeFixture();
      const row = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;

      fireEvent.contextMenu(row, { clientX: 980, clientY: 740 });

      expect(screen.getByRole('menu', { name: 'commit actions' })).toHaveStyle({
        right: '20px',
        bottom: '20px',
      });
    } finally {
      innerWidth.mockRestore();
      innerHeight.mockRestore();
    }
  });

  it('clamps a measured context menu above the viewport bottom', () => {
    const innerWidth = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000);
    const innerHeight = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(760);
    const menuBounds = vi
      .spyOn(window.HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function getBoundingClientRect(this: HTMLElement) {
        if (this.classList.contains('context-menu')) {
          return {
            x: 100,
            y: 300,
            top: 300,
            right: 340,
            bottom: 800,
            left: 100,
            width: 240,
            height: 500,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0,
          y: 0,
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });
    try {
      initializeCommitRangeFixture();
      const row = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;

      fireEvent.contextMenu(row, { clientX: 100, clientY: 300 });

      expect(screen.getByRole('menu', { name: 'commit actions' })).toHaveStyle({
        left: '100px',
        top: '256px',
      });
    } finally {
      menuBounds.mockRestore();
      innerWidth.mockRestore();
      innerHeight.mockRestore();
    }
  });

  it('dismisses a context menu when the underlying list starts scrolling', () => {
    initializeCommitRangeFixture();
    const row = screen.getByText('middle commit').closest('[role="row"]') as HTMLElement;
    const viewport = row.closest('.commit-viewport') as HTMLElement;

    fireEvent.contextMenu(row);
    expect(screen.getByRole('menu', { name: 'commit actions' })).toBeInTheDocument();

    fireEvent.wheel(viewport, { deltaY: 80 });
    expect(screen.queryByRole('menu', { name: 'commit actions' })).not.toBeInTheDocument();

    fireEvent.contextMenu(row);
    const menu = screen.getByRole('menu', { name: 'commit actions' });
    fireEvent.wheel(menu, { deltaY: 80 });
    expect(menu).toBeInTheDocument();
  });

  it('offers the configured Git identity as a pinned Me filter even when it is not loaded', () => {
    render(<App />);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-current-user',
            repositories: [
              {
                id: 'repo-current-user',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
                userName: 'Current User',
                userEmail: 'Current@Example.com',
              },
            ],
            selectedRepositoryId: 'repo-current-user',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-current-user',
            repositoryId: 'repo-current-user',
            refs: [],
            commits: [
              {
                hash: '1'.repeat(40),
                parents: [],
                subject: 'other',
                authorName: 'Other User',
                authorEmail: 'other@example.com',
                authorTime: 3,
                commitTime: 3,
                refs: [],
              },
              {
                hash: '2'.repeat(40),
                parents: [],
                subject: 'self with differently cased email',
                authorName: 'Current User',
                authorEmail: 'current@example.com',
                authorTime: 2,
                commitTime: 2,
                refs: [],
              },
              {
                hash: '3'.repeat(40),
                parents: [],
                subject: 'another',
                authorName: 'Another User',
                authorEmail: 'another@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'User' }));
    const authorNames = [
      ...screen.getByRole('dialog', { name: 'user filter' }).querySelectorAll('.filter-option span'),
    ].map((element) => element.textContent);
    expect(authorNames).toEqual(['Me (Current User)', 'Other User', 'Another User']);

    postedMessages.length = 0;
    fireEvent.click(screen.getByRole('checkbox', { name: 'Me (Current User)' }));
    expect(postedMessages.at(-1)).toMatchObject({
      type: 'updateFilters',
      filters: expect.objectContaining({ authors: ['Current@Example.com'] }),
    });
  });

  it('renders scrollable changed files with separately colored addition and deletion counts', () => {
    render(<App />);
    const hash = 'b'.repeat(40);
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'initialize',
            requestId: 'ready-file-stats',
            repositories: [
              {
                id: 'repo-file-stats',
                rootUri: 'file:///workspace/project',
                gitDirUri: 'file:///workspace/project/.git',
                displayName: 'project',
                isBare: false,
              },
            ],
            selectedRepositoryId: 'repo-file-stats',
            pageSize: 500,
            maxCachedCommits: 5000,
            layout: {
              refsWidth: 220,
              filesWidth: 320,
              detailsHeight: 156,
              filesViewMode: 'tree',
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'repositoryData',
            requestId: 'ready-file-stats',
            repositoryId: 'repo-file-stats',
            refs: [],
            commits: [
              {
                hash,
                parents: [],
                subject: 'file stats target',
                authorName: 'Alice',
                authorEmail: 'alice@example.com',
                authorTime: 1,
                commitTime: 1,
                refs: [],
              },
            ],
            filters: { text: '', branches: [], authors: [], paths: [] },
            replace: true,
            hasMore: false,
          },
        }),
      );
    });
    fireEvent.click(screen.getByText('file stats target'));
    const selection = postedMessages.filter((message) => message.type === 'selectCommit').at(-1);
    expect(selection?.type).toBe('selectCommit');
    if (!selection || selection.type !== 'selectCommit') return;
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'selectionDetailsLoaded',
            requestId: selection.requestId,
            repositoryId: 'repo-file-stats',
            details: {
              hash,
              parents: [],
              subject: 'file stats target',
              body: 'file stats target',
              authorName: 'Alice',
              authorEmail: 'alice@example.com',
              authorTime: 1,
              commitTime: 1,
              committerName: 'Alice',
              committerEmail: 'alice@example.com',
              refs: [],
              signature: 'none',
            },
            files: [
              {
                status: 'M',
                path: 'lib/pages/a/very/deep/path/with/a/very_long_file_name.dart',
                additions: 12,
                deletions: 7,
                binary: false,
              },
            ],
          },
        }),
      );
    });

    expect(document.querySelector('.file-list-content')).not.toBeNull();
    expect(screen.getByText('+12')).toHaveClass('file-stat-additions');
    expect(screen.getByText('−7')).toHaveClass('file-stat-deletions');
  });

  it('provides hover titles for every top toolbar action', () => {
    render(<App />);

    const expectedTitles = new Map([
      ['Refresh log', 'Refresh local repository state'],
      ['Go to HEAD', 'Locate the current HEAD commit'],
      ['Fetch remotes', 'Fetch from remotes'],
      ['Collapse references pane', 'Collapse references pane'],
      ['Collapse changed files pane', 'Collapse changed files pane'],
      ['More actions', 'More Git actions'],
    ]);
    for (const [name, title] of expectedTitles) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('title', title);
    }
  });
});
