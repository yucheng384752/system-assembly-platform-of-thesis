# Page operation tests of a deployed system (D219)

The other checks of a deployed system (`../vertical-slice/`, `../kit-matrix/`) speak HTTP to the backend. These
operate the pages in a browser, as a person does, for every combination of Kits in `configs.json`: a page of a
selected Kit must be there and work, and what the person sees after each step is what is checked.

Everything is synthetic. No secret is in this folder: accounts and passwords are made when a stack is brought up,
kept on the test machine (mode 0600) and fetched to a folder outside the repository for the length of one run.

## What is here

| File | Purpose |
|---|---|
| `configs.json` | The combinations and the pages each must show (written by hand, not taken from the assembler): `base` (the seven required Kits) and that plus `query`, `analytics`, `logs`, `a4`; `all` is every Kit with a page except analytical-four-kit, which `a4` has on its own: its stack takes about sixteen minutes to bring up (first completed test run on 2026-11-25, after a stack that took 941 seconds to bring up: 37 passed, 8 skipped, the pages it does not have) |
| `deploy.sh`, `accounts.py` | Bring one combination up on the test machine with two synthetic accounts, take it down (its header has the details) |
| `run.sh` | Run the tests against the combination that is up: opens an ssh port forward, fetches the accounts, removes both afterwards |
| `matrix.sh` | Every combination in turn: up, run, down; writes one line per combination to `matrix-summary.txt` |
| `summary.mjs` | Counts of one run, and the error that really happened behind each expected failure |
| `specs/` | The tests, one file per page; `lib/` holds what they share |
| `package.json` | Playwright, pinned, in a package of its own: it is not a dependency of the product or of `npm test` |

## Running

Needs: Node, the installed Chrome (no browser is downloaded), key-based ssh to the test machine, and for `deploy.sh`
a Python with `jsonschema` in `PREVIEW_PYTHON`. Install once with `npm.cmd ci` in this folder
(`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`).

```text
bash services/package/e2e/pages/deploy.sh up base        # about three minutes; a4 about sixteen
bash services/package/e2e/pages/run.sh base              # all tests; or: run.sh base specs/02-forms.spec.mjs
bash services/package/e2e/pages/deploy.sh down base
bash services/package/e2e/pages/matrix.sh                # all combinations, one after another
```

With `PT_DELIVERY` (an unzipped Composer configuration delivery package), `deploy.sh up <name>` under a name that is
not a combination of `configs.json` installs the package's own system, its recipe unchanged, as the stack
`pt-<name>`; `deploy.sh down <name>` removes it. `run.sh` does not apply to such a stack: the pages it must show are
not stated anywhere (see `docs/verification/composer-package-end-to-end`).

Results, traces and screenshots of failed tests go to `PT_OUT` (default: a `page-tests` folder under the temporary
directory), never into the repository. The tests can be repeated against the same stack: each run uses form codes
and lot numbers of its own (`PT_RUN`, or the time).

While `matrix.sh` runs, nothing else should build images on the test machine. `deploy.sh down` lists the untagged
images that appeared since its stack was shipped (about 500MB each, two or three a stack) and does not remove them,
because it cannot tell them from another job's; when nothing else was building they are that stack's and
`docker rmi <id>` removes them. A stack `matrix.sh` finds already there is left alone and reported. No trace is
saved: a trace keeps request bodies, the sign-in among them.

These tests are not part of `npm test`: they need a deployed system and take minutes.

## What the tests cover

| File | Page | What is operated |
|---|---|---|
| `01-shell` | every combination | a wrong password; the tabs being exactly the pages of the selected Kits, in the order the Recipe gives (D224; `logs` sets one); every page opening without a refused or failed request; the language switch; signing out |
| `02-forms` | 通用表格 | create, save a draft, publish; an upload and its records; a file refused whole; a correction with a reason; a draft changing nothing until it is published (D218) |
| `03-upload` | 檔案上傳 | which forms are offered; the check that writes nothing, the scope asked for, confirming; a file refused whole at the check (D220) |
| `04-dataflows` | 資料流管理 | add, change, remove a link; a refusal shown in words |
| `05-edit-reasons` | 編輯原因管理 | create, a refused duplicate, rename, switch off and no longer offered |
| `06-query` | 資料查詢 | a lot that was uploaded to a published form found with its values (D221), a lot that was not, the trace view |
| `07-analytics` | 資料分析 | counts, numeric summary and trend of a published form (D222), no request refused, the trend by day, week and month, the export |
| `08-logs` | 日誌 | an action being recorded, the keyword and level filters |
| `09-analytical-four` | 製造數據分析 | its four sections opening and loading; keyboard movement between them |
| `10-scope` | 通用表格, 編輯原因管理 | an account of one unit seeing and writing that unit only; an account without the right being told so |

A test for a page the combination does not have is skipped and counted as skipped.

Not covered: running an analysis in 製造數據分析 (it needs prepared data files and minutes of computing), record
items of the bundled P2 form on the screen, the English texts beyond the tab names, narrow screens, and browsers
other than Chrome. Authorization is checked only as far as the two synthetic accounts go.

## Findings recorded as expected failures

None at present: the three findings of 2026-11-24 were fixed by D220, D221 and D222.

A test that states what a page is for, and fails because the product does not do it yet, is marked `test.fail` with
the finding beside it, and only when the exact known symptom is seen (a named refusal, a named status): any
other failure fails the test. Such a test counts as an expected failure; the day the product is fixed it reports an
unexpected pass and the mark must be removed. The findings and what was decided about them are in the thread
`.codex-claude-mailbox/threads/20261124-page-operation-tests.md`.
