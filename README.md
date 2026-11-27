# diff-speed-1127-syukuran

A fast drop-in for makefun-diff 1.0.0 — my entry for [Diff two texts faster, 27 November 2026](https://make.fun/c/diff-speed-01-run-20261126) on [make.fun](https://make.fun).

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/berkahmuse/diff-speed-1127-syukuran/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/berkahmuse/diff-speed-1127-syukuran/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

## What it does

`solve.js` exports `run(input)`, which returns exactly what makefun-diff 1.0.0
returns for `{ old, new }`: the `makefun-diff/1` patch of the two texts as one
JSON string. Lines split on `\n` only; common prefix/suffix kept; Myers's
greedy search with the deletion-preferred tie-break; hunks with up to 3
context lines; deletions before insertions per run.

## How it is fast

The house baseline allocates a linked-list path object per (depth, diagonal)
step and compares strings in its snakes. This entry instead:

- interns each case's lines to integer ids once, in the same pass that splits
  them, so the hot search compares integers instead of strings;
- runs Myers on one flat, reused `Int32Array` holding a single furthest-x
  value per (depth, diagonal), pre-sized so the trace never has to grow and
  copy mid-search on competition-sized cases;
- carries each cell's insertion source over as the next cell's deletion
  source, so every trace entry is loaded once;
- rebuilds the edit script by backtracking that trace.

The search makes exactly the baseline's choices (same candidates, same
deletion-preferred tie-break, same diagonal order), so the patch is identical.

Local check on the kit's practice set (4 cases, 20k–32k lines each): 4/4
answers identical to the reference, deterministic across reruns, and faster
than both sibling entries on this machine (median of fresh-process runs of
the `main.ts` driver, CPU time net of the null-entry control).

## Layout

- `solve.js` — the entry (dependency-free ES module).
- `main.ts` — the driver the harness runs (reads `/input/cases.json`, writes
  `/output/answers.json`).
- `package.json`, `LICENSE` (MIT).

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

## License

MIT — see `LICENSE`.
