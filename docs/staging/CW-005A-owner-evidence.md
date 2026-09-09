# CW-005A owner evidence boundary

The 2026-09-07 I3 owner collector, metadata delta and accompanying README are one-time evidence materials. They are not supported general-purpose staging tools: their host, UID, endpoint, input hashes, historical parent archive and six container IDs are fixed to that collection. The original collector also has the missing-Health projection failure recorded in the subsequent delta. Preserve those bytes as history; do not silently turn them into a reusable collector or rerun them as a pre-commit check.

The three former repository-root files were relocated byte for byte on 2026-09-09 to the local, ignored directory:

```text
out/cw005a-safe-precommit-20260909-n__b896l/owner-intake-20260907/
  I3_OWNER_RUN_README.md
  i3_owner_collect.py
  i3_owner_metadata_delta.py
  relocation-checksums.sha256
```

`owner-relocation.json` in the parent evidence directory records the original names, destination paths and hashes. Existing `out/` evidence and the owner custody directories were not changed. These local paths are not shipped with a source checkout.

## Path review

- The collector resolves `--source` and `--handoff` against the caller's working directory. Its original README describes a standalone owner handoff with all three inputs together. That historical instruction remains unchanged; it is no longer a command to run from the source root.
- Both scripts use absolute repository/quarantine/endpoint constants. The delta's parent evidence path and container IDs are fixed historical inputs, not values inferred from the script location.
- `Path(__file__).absolute()` reads the running script into the new evidence package. Relocation changes that pathname but not the recorded script bytes. Neither script imports sibling modules; child commands use an explicit working directory.
- Python syntax and collector `--help` may be checked offline. The delta has no help parser: invoking it with `--help` would still enter `main()`. Do not execute it during validation.

## Source and evidence separation

Maintain ordinary staging code under `scripts/staging/`, runtime packaging under `scripts/runtime/`, and maintained operating instructions under `docs/staging/`. A future reusable owner collector needs its own input contract and offline regression coverage; these historic scripts are not that implementation.

Keep `/out/`, `/r2b-i3-intake-evidence.tar.gz` and `/i3-handoff.sha256` outside the source index. The current owner checkout uses `.git/info/exclude` for local-only hygiene. That file is not a repository source contract and must not be added to Git.

The source gate does not require or inspect local ignore configuration. It independently uses `git ls-files --cached -z` to reject these evidence roots and their descendants in the index, including force-added files. Ignore rules cannot make indexed evidence acceptable. `.gitignore` and `.dockerignore` must remain byte-identical to the accepted baseline; changes to either file are rejected by the exact P6 changed-path allowlist.

A new clone may configure its own local exclude entries, but must not modify the accepted `.gitignore` or `.dockerignore` for CW-005A. Local Git excludes do not filter Docker build contexts; keep evidence out of build inputs separately without changing those accepted files.

Archive integrity and observed Docker metadata are not production trust decisions, fresh locked prestate, Partner acceptance or permission to execute. `R2C_AUTHORIZED=NO` remains the evidence boundary.
